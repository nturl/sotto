import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestLazyNarration } from './api';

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
