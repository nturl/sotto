/**
 * Plays a saved word from its book's narration. Shared by Vocabulary and
 * Review: Review used to look only at chapters already in memory, so its
 * speaker button did nothing on a word whose chapter had not been opened
 * since the app started.
 */
import type { Chapter, SavedWord } from '@sotto/core';
import { playAudioSlice } from '../platform/audio';
import { useSottoStore } from '../state/store';
import { bookAssetUrl } from './data';

/** Slice length for a token the narration gives a start but no end. */
const FALLBACK_SLICE_MS = 700;

export function useSavedWordAudio(): {
  hasAudio: (word: SavedWord) => boolean;
  play: (word: SavedWord) => void;
} {
  const books = useSottoStore((s) => s.books);
  const chapters = useSottoStore((s) => s.chapters);
  const bookLocale = useSottoStore((s) => s.bookLocale);
  const loadChapter = useSottoStore((s) => s.loadChapter);

  const chapterOf = (word: SavedWord) =>
    books[word.bookId]?.chapters.find((c) => c.id === word.chapterId);

  // A word saved from the tutor's own reply has no place in the narration.
  const hasAudio = (word: SavedWord) =>
    !word.tokenId.startsWith('tutor:') && !!chapterOf(word)?.audio;

  const play = (word: SavedWord) => {
    const locale = bookLocale(word.bookId);
    const summary = chapterOf(word);
    if (!locale || !summary?.audio) return;
    const uri = bookAssetUrl(word.bookId, summary.audio, locale);
    const playFrom = (chapter: Chapter | null | undefined) => {
      const token = chapter?.blocks
        .flatMap((b) => b.sentences.flatMap((s) => s.tokens))
        .find((tk) => tk.id === word.tokenId);
      if (token?.startMs === undefined) return;
      playAudioSlice(uri, token.startMs, token.endMs ?? token.startMs + FALLBACK_SLICE_MS);
    };
    const loaded = chapters[`${word.bookId}:${word.chapterId}`];
    if (loaded) playFrom(loaded);
    else void loadChapter(word.bookId, word.chapterId, summary.file).then(playFrom);
  };

  return { hasAudio, play };
}
