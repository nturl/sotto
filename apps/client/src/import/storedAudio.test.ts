import { beforeEach, expect, it, vi } from 'vitest';
import type { Book } from '@sotto/core';

const h = vi.hoisted(() => ({
  stored: new Map<string, Uint8Array>(),
  fetchImportAudio: vi.fn<(jobId: string, file: string) => Promise<Uint8Array | null>>(),
}));
vi.mock('./api', () => ({ fetchImportAudio: h.fetchImportAudio }));
vi.mock('./privateAudio', () => ({
  storeAudioAsset: async (_bookId: string, file: string, bytes: Uint8Array) => {
    h.stored.set(file, bytes);
  },
  getAudioAssetUrl: async (_bookId: string, file: string) =>
    h.stored.has(file) ? `blob:${file}` : undefined,
}));

import { findStoredAudio, withStoredAudio } from './storedAudio';

const book = {
  bookId: 'private-1',
  chapters: [
    { id: 'c1', audio: 'audio/01.wav', durationMs: 1000 },
    { id: 'c2', audio: 'audio/02.wav', durationMs: 2000 },
    { id: 'c3' },
  ],
} as unknown as Book;
const audioOf = (b: Book) => b.chapters.map((c) => c.audio);

beforeEach(() => {
  h.stored.clear();
  h.fetchImportAudio.mockReset();
});

it('keeps a chapter silent, not marked as narrated, when its audio did not download', async () => {
  h.fetchImportAudio.mockImplementation(async (_job, file) => {
    if (file === '01.wav') throw new TypeError('network');
    return new Uint8Array([1]);
  });
  const saved = await withStoredAudio('job', book);
  // The reader asks for narration again only for a chapter with no `audio`.
  expect(audioOf(saved)).toEqual([undefined, 'audio/02.wav', undefined]);

  h.fetchImportAudio.mockResolvedValue(null);
  h.stored.clear();
  expect(audioOf(await withStoredAudio('job', book))).toEqual([undefined, undefined, undefined]);
});

it('does not download audio this device already has', async () => {
  h.stored.set('01.wav', new Uint8Array([1]));
  h.fetchImportAudio.mockResolvedValue(new Uint8Array([2]));
  expect(audioOf(await withStoredAudio('job', book))).toEqual(audioOf(book));
  expect(h.fetchImportAudio.mock.calls).toEqual([['job', '02.wav']]);
});

it('fetches audio a saved book lists but this device never got', async () => {
  const repair = vi.fn(async () => {
    h.stored.set('01.wav', new Uint8Array([1]));
    return true;
  });
  expect(await findStoredAudio('private-1', 'audio/01.wav', repair)).toBe('blob:01.wav');
  expect(await findStoredAudio('private-1', 'audio/01.wav', repair)).toBe('blob:01.wav');
  expect(repair).toHaveBeenCalledTimes(1);

  h.stored.clear();
  expect(await findStoredAudio('private-1', 'audio/01.wav', async () => false)).toBeUndefined();
});
