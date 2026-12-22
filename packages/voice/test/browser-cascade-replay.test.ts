import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MainToWorker, WorkerToMain } from '../src/browser-cascade/protocol.ts';

// The worker's model libraries, reduced to what one spoken turn needs. The
// voice loads through kokoro-js here, and through onnxruntime-web on main.
vi.mock('@huggingface/transformers', () => ({
  env: { backends: { onnx: {} } },
  RawAudio: class {},
  pipeline: async () => async () => ({ text: '' }),
}));
vi.mock('kokoro-js', () => ({
  KokoroTTS: class KokoroTTS {
    static from_pretrained = async () => new KokoroTTS();
    generate = async () => ({ audio: new Float32Array(240).fill(0.5) });
  },
}));
vi.mock('onnxruntime-web', () => ({
  env: { wasm: {} },
  InferenceSession: { create: async () => ({}) },
}));
vi.mock('@mlc-ai/web-llm', () => ({
  CreateMLCEngine: async () => ({
    interruptGenerate: () => {},
    chat: {
      completions: {
        create: async () =>
          (async function* () {
            yield { choices: [{ delta: { content: 'The cat is asleep.' } }] };
            yield { choices: [{ delta: {}, finish_reason: 'stop' }] };
          })(),
      },
    },
  }),
}));

const received: WorkerToMain[] = [];
const scope = {
  onmessage: null as ((ev: { data: MainToWorker }) => void) | null,
  // A real postMessage: transferring a buffer empties the sender's copy.
  postMessage: (msg: WorkerToMain, transfer?: Transferable[]) => {
    received.push(structuredClone(msg, transfer ? { transfer } : undefined));
  },
};
const send = (data: MainToWorker) => scope.onmessage!({ data });
const audio = () =>
  received.flatMap((m) => (m.t === 'audio' ? [[...new Int16Array(m.pcm)].length] : []));
const seen = (t: WorkerToMain['t']) => received.filter((m) => m.t === t).length;

beforeEach(async () => {
  received.length = 0;
  vi.resetModules();
  vi.stubGlobal('self', scope);
  vi.stubGlobal('caches', {
    open: async () => ({ match: async () => new Response('weights') }),
    has: async () => false,
    delete: async () => false,
  });
  await import('../src/browser-cascade/worker.ts');
});
afterEach(() => {
  send({ t: 'end' });
  vi.unstubAllGlobals();
});

it('replays the last answer, as often as it is asked to', async () => {
  send({
    t: 'init',
    payload: {
      stt: { id: 'stt', dtype: {} },
      llm: { id: 'llm' },
      learner: { level: 'A1', learningLocale: 'en-US', explanationLocale: 'en' },
      mode: 'discuss',
      bookTitle: 'Book',
      passage: { chapterTitle: 'One', sentences: [], positionTokenId: null },
      savedWords: [],
      allowDownload: false,
    },
  });
  await vi.waitFor(() => expect(seen('ready')).toBe(1));
  send({ t: 'text', text: 'What is the cat doing?' });
  await vi.waitFor(() => expect(seen('audio_end')).toBe(1));
  expect(audio()).toEqual([240]);

  send({ t: 'replay' });
  await vi.waitFor(() => expect(seen('audio_end')).toBe(2));
  send({ t: 'replay' });
  await vi.waitFor(() => expect(seen('audio_end')).toBe(3));
  expect(audio()).toEqual([240, 240, 240]);
});
