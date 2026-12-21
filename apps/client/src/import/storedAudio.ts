/**
 * Brings an import's narration onto this device and returns the book as it
 * should be saved: a chapter keeps its `audio` only when the file is really
 * here. The reader asks for narration again for a chapter with no `audio`, so
 * one failed download is retried on opening instead of silencing it for good.
 */
import type { Book, ChapterSummary } from '@sotto/core';
import { fetchImportAudio } from './api';
import { getAudioAssetUrl, storeAudioAsset } from './privateAudio';

export async function withStoredAudio(jobId: string, book: Book): Promise<Book> {
  const chapters = await Promise.all(
    book.chapters.map(async (chapter): Promise<ChapterSummary> => {
      if (!chapter.audio) return chapter;
      const file = chapter.audio.replace('audio/', '');
      try {
        if (await getAudioAssetUrl(book.bookId, file)) return chapter;
        const bytes = await fetchImportAudio(jobId, file);
        if (bytes) {
          await storeAudioAsset(book.bookId, file, bytes);
          return chapter;
        }
      } catch {
        // Offline or out of storage: the same as no audio.
      }
      return { ...chapter, audio: undefined };
    }),
  );
  return { ...book, chapters };
}
