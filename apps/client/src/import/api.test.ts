import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestLazyNarration, subscribeImportEvents, type ImportJobEvent } from './api';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('requestLazyNarration', () => {
  it('counts a chapter the server had already narrated, so its audio is fetched', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ narrated: false, chapter: { audio: 'audio/01.wav' } }),
    );
    await expect(requestLazyNarration('job', 0)).resolves.toBe(true);
  });

  it('is false when there is no audio to fetch', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ narrated: false, chapter: {} }));
    await expect(requestLazyNarration('job', 0)).resolves.toBe(false);
  });
});

describe('subscribeImportEvents (polling)', () => {
  /** Polls against `answers` in turn, repeating the last, for `minutes`. */
  async function poll(answers: (number | 'offline')[], minutes: number) {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', undefined);
    let call = 0;
    vi.stubGlobal('fetch', async () => {
      const answer = answers[Math.min(call++, answers.length - 1)]!;
      if (answer === 'offline') throw new TypeError('Failed to fetch');
      return new Response('{}', { status: answer });
    });
    const events: ImportJobEvent[] = [];
    const stop = subscribeImportEvents('job', (event) => events.push(event));
    await vi.advanceTimersByTimeAsync(minutes * 60_000);
    stop();
    return events.map((event) => event.status);
  }

  it('rides out a deploy and a dropped connection', async () => {
    const outage = [202, 502, 503, 'offline', 'offline', 'offline', 'offline', 202, 200] as const;
    expect(await poll([...outage], 1)).toEqual(['done']);
  });

  it('reports a failed or missing import at once', async () => {
    expect(await poll([422], 0.01)).toEqual(['failed']);
    expect(await poll([404], 0.01)).toEqual(['failed']);
  });

  it('gives up on a server that stays away, without calling the import failed', async () => {
    expect(await poll(['offline'], 10)).toEqual(['unreachable']);
    expect(await poll([503], 10)).toEqual(['unreachable']);
  });
});
