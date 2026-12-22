import { describe, expect, it, vi } from 'vitest';
import { VoiceSession, type Logger } from './session.js';
import { EnergyVad, type Vad, type VadEvent } from './vad.js';
import type { ServerMessage, SessionOptions } from './types.js';

// ---- Test doubles ----

/** A Vad whose speech_start/speech_end events are scripted per call to
 * `process()`, so tests can drive the session state machine deterministically
 * without simulating real audio energy/timing. */
class ScriptedVad implements Vad {
  readonly backend = 'energy' as const;
  private readonly queue: VadEvent[][] = [];

  push(events: VadEvent[]): void {
    this.queue.push(events);
  }
  process(): VadEvent[] {
    return this.queue.shift() ?? [];
  }
  reset(): void {}
}

const silentLogger: Logger = { info: () => {}, warn: () => {}, error: () => {} };

function sseChunk(obj: unknown): string {
  return `data: ${JSON.stringify(obj)}\n\n`;
}

function sseStream(events: unknown[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const e of events) controller.enqueue(encoder.encode(sseChunk(e)));
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
}

function textDelta(content: string): unknown {
  return { choices: [{ delta: { content } }] };
}

function pcmStream(byteLength: number): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(byteLength).fill(7));
      controller.close();
    },
  });
}

/** A PCM stream whose controller stays open until the caller closes it, or
 * errors itself when the given AbortSignal fires — for barge-in tests that
 * need to catch TTS mid-flight. */
function controllablePcmStream(signal?: AbortSignal): {
  stream: ReadableStream<Uint8Array>;
  close: () => void;
} {
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      ctrl = c;
    },
  });
  signal?.addEventListener('abort', () => {
    try {
      ctrl.error(new DOMException('The operation was aborted', 'AbortError'));
    } catch {
      // already closed/errored
    }
  });
  return {
    stream,
    close: () => {
      try {
        ctrl.close();
      } catch {
        // already closed/errored (e.g. by the abort listener above)
      }
    },
  };
}

function makeFetch(handlers: {
  stt?: () => Response;
  llm?: () => Response;
  tts?: (init?: RequestInit) => Response;
}): typeof fetch {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('/audio/transcriptions')) return handlers.stt!();
    if (url.includes('/chat/completions')) return handlers.llm!();
    if (url.includes('/audio/speech')) return handlers.tts!(init);
    throw new Error(`unexpected fetch: ${url}`);
  }) as unknown as typeof fetch;
}

const SESSION_OPTIONS: SessionOptions = {
  bookId: 'fr-petit-chaperon-rouge',
  chapterId: 'ch1',
  mode: 'read_to_me',
  learner: { level: 'A1', learningLocale: 'fr-FR', explanationLocale: 'en' },
  passage: {
    chapterTitle: 'Chapitre 1',
    sentences: [
      {
        id: 'b1.s1',
        text: 'Bonjour.',
        tokenIds: ['b1.s1.t1'],
        words: [{ id: 'b1.s1.t1', text: 'Bonjour' }],
      },
    ],
    positionTokenId: 'b1.s1.t1',
  },
  savedWords: [],
};

function makeSession(vad: Vad, fetchImpl: typeof fetch) {
  const sent: ServerMessage[] = [];
  const audioChunks: Uint8Array[] = [];
  const endedReasons: string[] = [];

  const session = new VoiceSession(
    'sess-1',
    SESSION_OPTIONS,
    {
      stt: { url: 'http://stt/v1', fetchImpl },
      llm: { url: 'http://llm/v1', model: 'test-model', fetchImpl },
      tts: { url: 'http://tts/v1', fetchImpl },
      limits: { maxMs: 1_200_000, idleMs: 90_000 },
    },
    vad,
    (msg) => sent.push(msg),
    (chunk) => audioChunks.push(chunk),
    silentLogger,
    (reason) => endedReasons.push(reason),
  );

  return { session, sent, audioChunks, endedReasons };
}

async function flushMicrotasks(times = 20): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

describe('VoiceSession', () => {
  it('starts in listening state on construction', () => {
    const vad = new ScriptedVad();
    const { session, sent } = makeSession(vad, makeFetch({}));
    expect(session.getState()).toBe('listening');
    expect(sent[0]).toEqual({ t: 'state', state: 'listening' });
  });

  // R-adversarial finding 9: nothing on the local path ever asked the LLM
  // for a turn before the learner spoke, even though prompt.ts's system
  // instruction has told it to "open the session with exactly one short
  // spoken sentence" since run7. Construction alone must stay silent
  // (`beginOpeningTurn` is a separate, explicit call — app.ts's websocket
  // handler makes it right after constructing the session) so this must
  // not fire on its own.
  it('does not speak on construction alone', () => {
    const vad = new ScriptedVad();
    const { sent } = makeSession(vad, makeFetch({}));
    expect(sent).toEqual([{ t: 'state', state: 'listening' }]);
  });

  it('beginOpeningTurn speaks the invitation and appears in the transcript', async () => {
    const vad = new ScriptedVad();
    const fetchImpl = makeFetch({
      llm: () => new Response(sseStream([textDelta('Bienvenue dans la forêt.')]), { status: 200 }),
      tts: () => new Response(pcmStream(4800), { status: 200 }),
    });
    const { session, sent, audioChunks } = makeSession(vad, fetchImpl);

    session.beginOpeningTurn();
    await flushMicrotasks();

    expect(sent).toContainEqual({
      t: 'caption',
      speaker: 'tutor',
      text: 'Bienvenue dans la forêt.',
      final: true,
    });
    expect(sent.some((m) => m.t === 'audio_start')).toBe(true);
    expect(audioChunks.length).toBeGreaterThan(0);
    // No learner turn was ever pushed for this — the opening call must
    // never invent a "learner" caption or a fake history entry.
    expect(sent.some((m) => m.t === 'caption' && m.speaker === 'learner')).toBe(false);
    expect(session.getState()).toBe('listening');
  });

  it('runs a full learner segment through STT -> LLM -> TTS and returns to listening', async () => {
    const vad = new ScriptedVad();
    vad.push([{ type: 'speech_start' }]);
    vad.push([{ type: 'speech_end' }]);

    const fetchImpl = makeFetch({
      stt: () => new Response(JSON.stringify({ text: 'Bonjour' }), { status: 200 }),
      llm: () => new Response(sseStream([textDelta('Salut'), textDelta(' !')]), { status: 200 }),
      tts: () => new Response(pcmStream(4800), { status: 200 }),
    });

    const { session, sent, audioChunks } = makeSession(vad, fetchImpl);

    await session.receiveAudioFrame(new Uint8Array(320));
    await session.receiveAudioFrame(new Uint8Array(320));
    await flushMicrotasks();

    expect(sent).toContainEqual({ t: 'caption', speaker: 'learner', text: 'Bonjour', final: true });
    expect(sent).toContainEqual({ t: 'caption', speaker: 'tutor', text: 'Salut !', final: true });
    expect(sent.some((m) => m.t === 'audio_start')).toBe(true);
    expect(sent.some((m) => m.t === 'audio_end' && !m.cancelled)).toBe(true);
    expect(audioChunks.length).toBeGreaterThan(0);
    expect(session.getState()).toBe('listening');
  });

  // R-adversarial finding 9: on the local path (the only path this Mac can
  // drive), the tutor was told the book's title was its id, e.g.
  // "fr-chevre-de-m-seguin" — `sessionOptionsSchema` (types.ts) never
  // declared `bookTitle`, so zod silently stripped it from every request
  // even though the client has sent the real title since run7/G.
  it("tells the LLM the book's real title, not its id, when the client sends one", async () => {
    const vad = new ScriptedVad();
    vad.push([{ type: 'speech_start' }]);
    vad.push([{ type: 'speech_end' }]);

    let llmRequestBody: string | undefined;
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/audio/transcriptions')) {
        return new Response(JSON.stringify({ text: 'Bonjour' }), { status: 200 });
      }
      if (url.includes('/chat/completions')) {
        llmRequestBody = init?.body as string;
        return new Response(sseStream([textDelta('Salut !')]), { status: 200 });
      }
      if (url.includes('/audio/speech')) return new Response(pcmStream(4800), { status: 200 });
      throw new Error(`unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    const sent: ServerMessage[] = [];
    const session = new VoiceSession(
      'sess-title',
      { ...SESSION_OPTIONS, bookId: 'fr-chevre-de-m-seguin', bookTitle: 'La Chèvre de M. Seguin' },
      {
        stt: { url: 'http://stt/v1', fetchImpl },
        llm: { url: 'http://llm/v1', model: 'test-model', fetchImpl },
        tts: { url: 'http://tts/v1', fetchImpl },
        limits: { maxMs: 1_200_000, idleMs: 90_000 },
      },
      vad,
      (msg) => sent.push(msg),
      () => {},
      silentLogger,
      () => {},
    );

    await session.receiveAudioFrame(new Uint8Array(320));
    await session.receiveAudioFrame(new Uint8Array(320));
    await flushMicrotasks();

    expect(llmRequestBody).toBeDefined();
    expect(llmRequestBody).toContain('La Chèvre de M. Seguin');
    expect(llmRequestBody).not.toContain('fr-chevre-de-m-seguin');
  });

  it('falls back to the book id when the client sends no bookTitle', async () => {
    const vad = new ScriptedVad();
    vad.push([{ type: 'speech_start' }]);
    vad.push([{ type: 'speech_end' }]);

    let llmRequestBody: string | undefined;
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/audio/transcriptions')) {
        return new Response(JSON.stringify({ text: 'Bonjour' }), { status: 200 });
      }
      if (url.includes('/chat/completions')) {
        llmRequestBody = init?.body as string;
        return new Response(sseStream([textDelta('Salut !')]), { status: 200 });
      }
      if (url.includes('/audio/speech')) return new Response(pcmStream(4800), { status: 200 });
      throw new Error(`unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    const session = new VoiceSession(
      'sess-no-title',
      { ...SESSION_OPTIONS, bookId: 'fr-chevre-de-m-seguin' },
      {
        stt: { url: 'http://stt/v1', fetchImpl },
        llm: { url: 'http://llm/v1', model: 'test-model', fetchImpl },
        tts: { url: 'http://tts/v1', fetchImpl },
        limits: { maxMs: 1_200_000, idleMs: 90_000 },
      },
      vad,
      () => {},
      () => {},
      silentLogger,
      () => {},
    );

    await session.receiveAudioFrame(new Uint8Array(320));
    await session.receiveAudioFrame(new Uint8Array(320));
    await flushMicrotasks();

    expect(llmRequestBody).toBeDefined();
    expect(llmRequestBody).toContain('fr-chevre-de-m-seguin');
  });

  it('barge-in: cancels in-flight TTS and sends audio_end cancelled:true, returning to listening', async () => {
    const vad = new ScriptedVad();
    vad.push([{ type: 'speech_start' }]); // learner's first utterance
    vad.push([{ type: 'speech_end' }]);
    vad.push([{ type: 'speech_start' }]); // the interrupting utterance

    const ttsCtrlBox: {
      current: { stream: ReadableStream<Uint8Array>; close: () => void } | null;
    } = { current: null };
    const fetchImpl = makeFetch({
      stt: () => new Response(JSON.stringify({ text: 'Lis-moi une phrase' }), { status: 200 }),
      llm: () =>
        new Response(sseStream([textDelta('Une longue phrase de lecture.')]), { status: 200 }),
      tts: (init) => {
        ttsCtrlBox.current = controllablePcmStream(init?.signal ?? undefined);
        return new Response(ttsCtrlBox.current.stream, { status: 200 });
      },
    });

    const { session, sent } = makeSession(vad, fetchImpl);

    await session.receiveAudioFrame(new Uint8Array(320));
    await session.receiveAudioFrame(new Uint8Array(320));

    // Wait until TTS has started streaming (audio_start sent) but is stalled
    // on the controllable stream, i.e. the tutor is genuinely "speaking".
    for (let i = 0; i < 50 && !sent.some((m) => m.t === 'audio_start'); i++) {
      await flushMicrotasks(1);
    }
    expect(sent.some((m) => m.t === 'audio_start')).toBe(true);
    expect(session.getState()).toBe('speaking');

    // Learner starts talking again mid-utterance -> barge-in.
    await session.receiveAudioFrame(new Uint8Array(320));

    const cancelledEnd = sent.find((m) => m.t === 'audio_end' && m.cancelled);
    expect(cancelledEnd).toBeDefined();
    expect(session.getState()).toBe('listening');

    ttsCtrlBox.current?.close();
    await flushMicrotasks();
  });

  it('relays a tool_call and blocks the next LLM call until tool_result arrives', async () => {
    const vad = new ScriptedVad();
    vad.push([{ type: 'speech_start' }]);
    vad.push([{ type: 'speech_end' }]);

    let llmCallCount = 0;
    const fetchImpl = makeFetch({
      stt: () => new Response(JSON.stringify({ text: 'Enregistre ce mot' }), { status: 200 }),
      llm: () => {
        llmCallCount++;
        if (llmCallCount === 1) {
          return new Response(
            sseStream([
              {
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: 'call_1',
                          function: { name: 'save_vocabulary', arguments: '' },
                        },
                      ],
                    },
                  },
                ],
              },
              {
                choices: [
                  {
                    delta: {
                      tool_calls: [{ index: 0, function: { arguments: '{"tokenId":"b1.s1.t1"}' } }],
                    },
                  },
                ],
              },
            ]),
            { status: 200 },
          );
        }
        return new Response(sseStream([textDelta("C'est fait !")]), { status: 200 });
      },
      tts: () => new Response(pcmStream(100), { status: 200 }),
    });

    const { session, sent } = makeSession(vad, fetchImpl);

    await session.receiveAudioFrame(new Uint8Array(320));
    await session.receiveAudioFrame(new Uint8Array(320));

    for (let i = 0; i < 50 && !sent.some((m) => m.t === 'tool_call'); i++) {
      await flushMicrotasks(1);
    }
    const toolCallMsg = sent.find(
      (m): m is Extract<ServerMessage, { t: 'tool_call' }> => m.t === 'tool_call',
    );
    expect(toolCallMsg).toBeDefined();
    expect(toolCallMsg!.name).toBe('save_vocabulary');
    expect(toolCallMsg!.args).toEqual({ tokenId: 'b1.s1.t1' });

    // The server never fabricates a result: the second LLM call must not
    // have happened yet — it is blocked waiting on tool_result.
    expect(llmCallCount).toBe(1);

    await session.receiveMessage({
      t: 'tool_result',
      callId: toolCallMsg!.callId,
      ok: true,
      result: { savedWordId: 'sw1' },
    });

    for (let i = 0; i < 50 && llmCallCount < 2; i++) {
      await flushMicrotasks(1);
    }
    expect(llmCallCount).toBe(2);

    for (
      let i = 0;
      i < 50 && !sent.some((m) => m.t === 'caption' && m.speaker === 'tutor' && m.final);
      i++
    ) {
      await flushMicrotasks(1);
    }
    expect(sent).toContainEqual({
      t: 'caption',
      speaker: 'tutor',
      text: "C'est fait !",
      final: true,
    });
    expect(session.getState()).toBe('listening');
  });

  it('mute suppresses audio frames from reaching the VAD', async () => {
    const vad = new ScriptedVad();
    vad.push([{ type: 'speech_start' }]);

    const { session, sent } = makeSession(vad, makeFetch({}));
    await session.receiveMessage({ t: 'mute', muted: true });
    expect(session.getState()).toBe('muted');

    await session.receiveAudioFrame(new Uint8Array(320));
    // Muted: the frame must not have reached the VAD, so no speech_start/caption fired.
    expect(sent.some((m) => m.t === 'caption')).toBe(false);

    await session.receiveMessage({ t: 'mute', muted: false });
    expect(session.getState()).toBe('listening');
  });

  it.each([
    ['muting', { t: 'mute', muted: true }, { t: 'mute', muted: false }],
    [
      'switching to hold-to-talk',
      { t: 'turn_detection', mode: 'push' },
      { t: 'turn_detection', mode: 'auto' },
    ],
  ] as const)('hears the first sentence after %s mid-sentence and back', async (_name, off, on) => {
    const stt = vi.fn(() => Response.json({ text: '' }));
    const { session } = makeSession(new EnergyVad(), makeFetch({ stt }));
    const say = async (ms: number, level: number) => {
      for (let at = 0; at < ms; at += 20)
        await session.receiveAudioFrame(new Uint8Array(new Int16Array(320).fill(level).buffer));
    };

    await say(400, 8000);
    await session.receiveMessage(off);
    await session.receiveMessage(on);
    await say(400, 8000);
    await say(1100, 0);
    await flushMicrotasks();
    expect(stt).toHaveBeenCalledTimes(1);
  });

  it('keeps an in-flight tutor turn active when turn detection changes', async () => {
    const vad = new ScriptedVad();
    let resolveLlm!: (response: Response) => void;
    const fetchImpl = vi.fn((url: string) => {
      if (url.includes('/chat/completions'))
        return new Promise<Response>((resolve) => {
          resolveLlm = resolve;
        });
      if (url.includes('/audio/speech')) return Promise.resolve(new Response(pcmStream(4800)));
      throw new Error(`unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;
    const { session, sent } = makeSession(vad, fetchImpl);

    void session.receiveMessage({ t: 'text', text: 'Explain this sentence.' });
    await flushMicrotasks();
    expect(session.getState()).toBe('thinking');

    await session.receiveMessage({ t: 'turn_detection', mode: 'push' });
    expect(session.getState()).toBe('thinking');

    resolveLlm(new Response(sseStream([textDelta('Voici une explication.')]), { status: 200 }));
    await flushMicrotasks();

    expect(sent).toContainEqual({
      t: 'caption',
      speaker: 'tutor',
      text: 'Voici une explication.',
      final: true,
    });
    expect(session.getState()).toBe('listening');
  });

  it('keeps a completed learner segment running through STT when turn detection changes', async () => {
    const vad = new ScriptedVad();
    vad.push([{ type: 'speech_start' }]);
    vad.push([{ type: 'speech_end' }]);
    let resolveStt!: (response: Response) => void;
    const fetchImpl = vi.fn((url: string) => {
      if (url.includes('/audio/transcriptions'))
        return new Promise<Response>((resolve) => {
          resolveStt = resolve;
        });
      if (url.includes('/chat/completions'))
        return Promise.resolve(
          new Response(sseStream([textDelta('Oui, exactement.')]), { status: 200 }),
        );
      if (url.includes('/audio/speech')) return Promise.resolve(new Response(pcmStream(4800)));
      throw new Error(`unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;
    const { session, sent } = makeSession(vad, fetchImpl);

    await session.receiveAudioFrame(new Uint8Array(320));
    await session.receiveAudioFrame(new Uint8Array(320));
    await flushMicrotasks();
    expect(session.getState()).toBe('thinking');

    await session.receiveMessage({ t: 'turn_detection', mode: 'push' });
    expect(session.getState()).toBe('thinking');

    resolveStt(new Response(JSON.stringify({ text: 'Explique cette phrase.' }), { status: 200 }));
    await flushMicrotasks();

    expect(sent).toContainEqual({
      t: 'caption',
      speaker: 'learner',
      text: 'Explique cette phrase.',
      final: true,
    });
    expect(sent).toContainEqual({
      t: 'caption',
      speaker: 'tutor',
      text: 'Oui, exactement.',
      final: true,
    });
    expect(session.getState()).toBe('listening');
  });

  it('discards an unfinished detector capture when turn detection changes', async () => {
    const vad = new ScriptedVad();
    vad.push([{ type: 'speech_start' }]);
    const fetchImpl = makeFetch({});
    const { session } = makeSession(vad, fetchImpl);

    await session.receiveAudioFrame(new Uint8Array(320));
    await session.receiveMessage({ t: 'turn_detection', mode: 'push' });
    await session.receiveMessage({ t: 'ptt', active: false });
    await flushMicrotasks();

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(session.getState()).toBe('listening');
  });

  it('emits a recoverable error and returns to listening when STT fails', async () => {
    const vad = new ScriptedVad();
    vad.push([{ type: 'speech_start' }]);
    vad.push([{ type: 'speech_end' }]);

    const fetchImpl = makeFetch({
      stt: () => new Response('boom', { status: 500 }),
    });
    const { session, sent } = makeSession(vad, fetchImpl);

    await session.receiveAudioFrame(new Uint8Array(320));
    await session.receiveAudioFrame(new Uint8Array(320));
    await flushMicrotasks();

    const errorMsg = sent.find((m) => m.t === 'error');
    expect(errorMsg).toBeDefined();
    expect((errorMsg as Extract<ServerMessage, { t: 'error' }>).recoverable).toBe(true);
    expect(session.getState()).toBe('listening');
  });

  it('a typed "text" message behaves like a final learner caption and drives a turn', async () => {
    const vad = new ScriptedVad();
    const fetchImpl = makeFetch({
      llm: () => new Response(sseStream([textDelta('Bien sûr.')]), { status: 200 }),
      tts: () => new Response(pcmStream(100), { status: 200 }),
    });
    const { session, sent } = makeSession(vad, fetchImpl);

    await session.receiveMessage({ t: 'text', text: 'Traduis cette phrase' });
    await flushMicrotasks();

    expect(sent).toContainEqual({
      t: 'caption',
      speaker: 'learner',
      text: 'Traduis cette phrase',
      final: true,
    });
    expect(sent).toContainEqual({ t: 'caption', speaker: 'tutor', text: 'Bien sûr.', final: true });
  });

  /** Answers the first LLM call with a tutor turn whose speech never finishes. */
  function stalledFirstTurn() {
    let llmCalls = 0;
    const bodies: string[] = [];
    let ttsCalls = 0;
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/chat/completions')) {
        bodies.push(String(init?.body));
        llmCalls += 1;
        return new Response(
          sseStream([textDelta(llmCalls === 1 ? 'Première réponse.' : 'Deuxième réponse.')]),
        );
      }
      ttsCalls += 1;
      return ttsCalls === 1
        ? new Response(controllablePcmStream(init?.signal ?? undefined).stream)
        : new Response(pcmStream(4800));
    }) as unknown as typeof fetch;
    return { fetchImpl, bodies };
  }

  it.each([
    ['typed message', { t: 'text', text: 'Attends.' } as const],
    ['mode change', { t: 'mode', mode: 'discuss' } as const],
  ])('a %s cuts off the tutor turn already speaking', async (_label, message) => {
    const { fetchImpl } = stalledFirstTurn();
    const { session, sent } = makeSession(new ScriptedVad(), fetchImpl);
    void session.receiveMessage({ t: 'text', text: 'Lis.' });
    await flushMicrotasks(50);
    expect(session.getState()).toBe('speaking');

    await session.receiveMessage(message);
    await flushMicrotasks(50);

    const audio = sent.filter((m) => m.t === 'audio_start' || m.t === 'audio_end');
    expect(audio.map((m) => [m.t, 'cancelled' in m && m.cancelled === true])).toEqual([
      ['audio_start', false],
      ['audio_end', true],
      ['audio_start', false],
      ['audio_end', false],
    ]);
    expect(session.getState()).toBe('listening');
  });

  it('asks for no more tools once the learner interrupts', async () => {
    const call = (index: number) => ({
      index,
      id: `call_${index}`,
      function: { name: 'mark_section_complete', arguments: '{}' },
    });
    let llmCalls = 0;
    const fetchImpl = makeFetch({
      llm: () =>
        new Response(
          sseStream(
            llmCalls++ === 0
              ? [{ choices: [{ delta: { tool_calls: [call(0), call(1)] } }] }]
              : [textDelta('Bien.')],
          ),
          { status: 200 },
        ),
      tts: () => new Response(pcmStream(100), { status: 200 }),
    });
    const { session, sent } = makeSession(new ScriptedVad(), fetchImpl);
    const asked = () => sent.filter((m) => m.t === 'tool_call').length;
    void session.receiveMessage({ t: 'text', text: 'Finish the chapter' });
    for (let i = 0; i < 50 && asked() === 0; i++) await flushMicrotasks(1);
    void session.receiveMessage({ t: 'text', text: 'Stop, not yet' });
    for (let i = 0; i < 50 && llmCalls < 2; i++) await flushMicrotasks(1);
    await flushMicrotasks(20);
    expect(asked()).toBe(1);
  });

  it('an interrupted turn does not mark the next one as finished', async () => {
    let resolveSecond!: (response: Response) => void;
    let llmCalls = 0;
    const fetchImpl = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes('/audio/speech'))
        return Promise.resolve(
          new Response(controllablePcmStream(init?.signal ?? undefined).stream),
        );
      llmCalls += 1;
      if (llmCalls === 1)
        return Promise.resolve(new Response(sseStream([textDelta('Première réponse.')])));
      return new Promise<Response>((resolve) => {
        resolveSecond = resolve;
      });
    }) as unknown as typeof fetch;
    const { session } = makeSession(new ScriptedVad(), fetchImpl);
    void session.receiveMessage({ t: 'text', text: 'Lis.' });
    await flushMicrotasks(50);
    void session.receiveMessage({ t: 'text', text: 'Attends.' });
    await flushMicrotasks(50);
    expect(session.getState()).toBe('thinking');

    // The second turn must still be the one that an interrupt cancels.
    await session.receiveMessage({ t: 'interrupt' });
    resolveSecond(new Response(sseStream([textDelta('Trop tard.')])));
    await flushMicrotasks(50);
    expect(session.getState()).toBe('listening');
  });

  it('does not time out as idle while the learner is still hearing the tutor', async () => {
    vi.useFakeTimers();
    try {
      const twoMinutes = 24_000 * 2 * 120;
      const { session, endedReasons } = makeSession(
        new ScriptedVad(),
        makeFetch({
          llm: () => new Response(sseStream([textDelta('Une longue lecture.')])),
          tts: () => new Response(pcmStream(twoMinutes)),
        }),
      );
      await session.receiveMessage({ t: 'text', text: 'Lis tout le chapitre.' });
      await vi.advanceTimersByTimeAsync(121_000);
      expect(endedReasons).toEqual([]);
      await vi.advanceTimersByTimeAsync(90_000);
      expect(endedReasons).toEqual(['idle']);
    } finally {
      vi.useRealTimers();
    }
  });
});
