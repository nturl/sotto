/**
 * Lazy per-chapter narration for a private book (planning/LEDGER.md
 * "R3-I Importer" bullet 1: "lazy narration ... apps/client/src/import/**").
 * Not wired into apps/client/app/reader/[bookId].tsx from this lane — the
 * task brief requires the reader screen to work unchanged with private
 * books, so the actual call-on-chapter-switch integration is left for
 * whichever lane owns that file. This hook is the ready-to-use piece.
 */
import { useCallback, useState } from 'react';
import type { Book, Chapter } from '@sotto/core';
import { fetchImportResult, requestLazyNarration } from './api';
import { getImportJobId } from './lazyNarrationRegistry';
import { withStoredAudio } from './storedAudio';
import { useSottoStore } from '../state/store';

export interface UseLazyNarrationResult {
  narrating: boolean;
  /** Narrates one chapter of a private book still tracked by a live
   * server-side import job (see lazyNarrationRegistry.ts's caveats).
   * Returns true when the store now has the updated chapter + audio; false
   * when there is none to be had (no Kokoro voice for the locale, the
   * original job is no longer available, or the download failed). */
  narrateChapter: (bookId: string, chapterIndex: number) => Promise<boolean>;
}

export function useLazyNarration(): UseLazyNarrationResult {
  const [narrating, setNarrating] = useState(false);
  const addPrivateBook = useSottoStore((s) => s.addPrivateBook);

  const narrateChapter = useCallback(
    async (bookId: string, chapterIndex: number): Promise<boolean> => {
      const jobId = await getImportJobId(bookId);
      if (!jobId) return false;
      setNarrating(true);
      try {
        const narrated = await requestLazyNarration(jobId, chapterIndex);
        if (!narrated) return false;
        const result = await fetchImportResult(jobId);
        if (!result) return false;
        const book = await withStoredAudio(jobId, result.book as Book);
        await addPrivateBook(book, result.chapters as Chapter[]);
        return Boolean(book.chapters[chapterIndex]?.audio);
      } finally {
        setNarrating(false);
      }
    },
    [addPrivateBook],
  );

  return { narrating, narrateChapter };
}
