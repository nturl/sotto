/**
 * Zustand store factory (CONTRACTS.md §4): preferences / library / progress
 * / vocabulary / session / ui slices, plus a persistence layer built on a
 * `Persistence` adapter (`apps/client/src/platform/persistence.{web,native}`).
 *
 * Factory shape (rather than one module-level singleton) so tests can pass
 * an in-memory `Persistence` fake without needing Metro's platform-extension
 * resolution (`.web.ts`/`.native.ts`), which plain Node/vitest doesn't do —
 * `state/store.ts` is the thin singleton the app actually imports.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import {
  scheduleReview,
  type Book,
  type BookSummary,
  type Chapter,
  type Pack,
  type ReadingProgress,
  type ReviewRating,
  type SavedWord,
  type UserPreferences,
  type VoiceSessionRecord,
} from '@sotto/core';
import type { Persistence } from '../platform/persistence.types';
import type { OwnProviderStatus } from '../voice/ownProviderStatus';
import { hasByokKey } from '../voice/byokKey';
import { warmBookCache } from '../platform/swCache';
import { isSameToken } from './vocabulary';
import { assetUrl, fetchBook, fetchChapter, fetchPacks } from './contentApi';
import {
  PRIVATE_INDEX_KEY,
  privateBookKey,
  privateChapterKey,
  privateImportJobKey,
} from '../import/privateKeys';
import {
  type CaptionEntry,
  type LoadStatus,
  type ToastEntry,
  type ToolEventEntry,
  type VoiceState,
  genId,
} from './types';

export const DEFAULT_PREFERENCES: UserPreferences = {
  interfaceLocale: 'en',
  explanationLocale: 'en',
  learningLocale: 'fr-FR',
  level: 'A1',
  immersionMode: false,
  defaultTutorMode: 'read_to_me',
  captionsEnabled: true,
  turnDetection: 'auto',
  correctionFrequency: 'normal',
  speakingPace: 'normal',
  narrationSpeed: 1,
  onboarded: false,
  colorScheme: 'system',
  tutorModelTier: 'standard',
};

const MAX_CAPTIONS = 50;
const MAX_TOOL_EVENTS = 20;

const KEYS = {
  preferences: 'sotto.preferences',
  progress: 'sotto.progress',
  vocabulary: 'sotto.vocabulary',
  session: 'sotto.session',
  privateIndex: PRIVATE_INDEX_KEY,
} as const;

export interface SottoState {
  // ---- preferences ----
  preferences: UserPreferences;
  setPreference<K extends keyof UserPreferences>(key: K, value: UserPreferences[K]): void;
  setPreferences(partial: Partial<UserPreferences>): void;

  // ---- library ----
  packs: Pack[];
  packsStatus: LoadStatus;
  books: Record<string, Book>;
  chapters: Record<string, Chapter>;
  loadPacks(): Promise<void>;
  loadBook(bookId: string): Promise<Book | undefined>;
  loadChapter(bookId: string, chapterId: string, file: string): Promise<Chapter | undefined>;
  bookLocale(bookId: string): string | undefined;

  // ---- private (imported) books (R3-I) ----
  /** Index of every private book on this device (BookSummary, private:
   * true). Book/chapter JSON itself lives under `sotto.private.book.<id>`/
   * `sotto.private.chapter.<id>.<chapterId>` via the same Persistence
   * adapter — never fetched from a server, never in packages/content/packs. */
  privateBooks: BookSummary[];
  /** Persists a freshly-imported (or newly-narrated) book + its chapters
   * and adds/updates it in the private index. Audio bytes are stored
   * separately by the caller via import/privateAudio.{web,native}.ts —
   * this only handles the Persistence-adapter (string) side. */
  addPrivateBook(book: Book, chapters: Chapter[]): Promise<void>;
  /** Deletes every `sotto.private.*` key for one book (book, all chapters,
   * index entry). Does not touch audio — the caller deletes that first via
   * import/privateAudio.{web,native}.ts's `deleteAudioAssets`, which needs
   * the book's own chapter/audio file list before it's gone. */
  removePrivateBook(bookId: string): Promise<void>;

  // ---- progress ----
  progress: Record<string, ReadingProgress>;
  completedBooks: string[];
  setProgress(progress: ReadingProgress): void;
  markCompleted(bookId: string): void;

  // ---- vocabulary ----
  savedWords: SavedWord[];
  saveWord(word: SavedWord): void;
  removeWord(ref: {
    savedWordId?: string;
    tokenId?: string;
    bookId?: string;
    chapterId?: string;
  }): boolean;
  rateWord(savedWordId: string, rating: ReviewRating, now?: Date): void;

  // ---- session (voice) ----
  sessionRecord: VoiceSessionRecord | null;
  voiceState: VoiceState;
  captions: CaptionEntry[];
  lastToolEvents: ToolEventEntry[];
  /** Live UI state driven by tool calls / `reading` events — not part of
   * CONTRACTS §4's literal session-slice field list, but needed so the
   * voice screen can re-derive its display after a background session
   * resumes in a fresh component mount (see sessionManager.ts). Ephemeral,
   * never persisted. */
  readingTokenIds: string[];
  explanation: { tokenId?: string; title: string; body: string; kind: string } | null;
  voiceError: { code?: string; message: string; recoverable: boolean } | null;
  // 'cap' (R3-S): the cloud voice path's minute cap ran out mid-session
  // (CLOUD-API.md `{t:'limit', reason:'cap'}`).
  limitReason: 'max_duration' | 'idle' | 'cap' | null;
  /** R3-S: cloud-path minutes-remaining, from `{t:'usage'}` messages. Null
   * on every non-cloud path (nothing ever sets it). */
  remainingSeconds: number | null;
  setSessionRecord(record: VoiceSessionRecord | null): void;
  patchSessionRecord(patch: Partial<VoiceSessionRecord>): void;
  setVoiceState(state: VoiceState): void;
  pushCaption(entry: Omit<CaptionEntry, 'id' | 'createdAt'>): void;
  pushToolEvent(entry: Omit<ToolEventEntry, 'id' | 'createdAt'>): void;
  setReadingTokenIds(ids: string[]): void;
  setExplanation(payload: SottoState['explanation']): void;
  setVoiceError(err: SottoState['voiceError']): void;
  setLimitReason(reason: SottoState['limitReason']): void;
  setRemainingSeconds(seconds: number | null): void;
  clearSessionEphemeral(): void;

  // ---- own-provider mode (run 7, lane E: single source of truth for
  // "is the setting connected", read by the settings hub row,
  // TutorModelsPanel, and the voice screen; written only by the guided
  // flow in app/settings/openai-key.tsx — see src/voice/ownProviderStatus.ts) ----
  ownProviderStatus: OwnProviderStatus;
  setOwnProviderStatus(status: OwnProviderStatus): void;

  // ---- ui ----
  toasts: ToastEntry[];
  pushToast(message: string): string;
  dismissToast(id: string): void;

  // ---- bulk ----
  resetAll(): void;
  replaceUserData(data: {
    preferences: UserPreferences;
    progress: ReadingProgress[];
    savedWords: SavedWord[];
    completedBooks: string[];
  }): void;
}

export type SottoStore = UseBoundStore<StoreApi<SottoState>>;

function safeParse<T>(raw: string | null): T | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

/** Every URL a just-opened book needs for offline reading (F1.2): its
 * book.json, every chapter file, the cover, each chapter's narration audio
 * (absent for locales with no narration yet), and — R6-C2 — the word-audio
 * sprite + index (`book.wordAudio.file`/`.index`) when the book has one.
 * Without these last two, the reader's speaker button worked offline for
 * the narration-slice fallback but never for the sprite, since the sprite
 * was only ever fetched lazily by the reader itself, past the service
 * worker's eager per-book warm-up. Handed to the service worker's
 * `cache-book` message so a stranger's first opened book doesn't need a
 * second load before it's offline-ready. */
export function bookCacheUrls(locale: string, book: Book): string[] {
  const urls = [
    assetUrl(locale, book.bookId, 'book.json'),
    assetUrl(locale, book.bookId, book.cover),
  ];
  for (const chapter of book.chapters) {
    urls.push(assetUrl(locale, book.bookId, chapter.file));
    if (chapter.audio) urls.push(assetUrl(locale, book.bookId, chapter.audio));
  }
  if (book.wordAudio) {
    urls.push(assetUrl(locale, book.bookId, book.wordAudio.file));
    urls.push(assetUrl(locale, book.bookId, book.wordAudio.index));
  }
  return urls;
}

export function createSottoStore(persistence: Persistence): {
  useStore: SottoStore;
  hydrate(): Promise<void>;
} {
  /** Saved content already compared with the published copy in this run. */
  const checkedContent = new Set<string>();

  /** A saved book opens at once and offline, but its text or timings may have
   * been corrected since. Compares it with the published copy in the
   * background, once per run, and replaces it when they differ. */
  async function refreshContent<T>(
    cacheKey: string,
    saved: T,
    fetchPublished: () => Promise<T>,
    show: (published: T) => void,
  ): Promise<void> {
    if (checkedContent.has(cacheKey)) return;
    checkedContent.add(cacheKey);
    try {
      const published = await fetchPublished();
      const json = JSON.stringify(published);
      if (json === JSON.stringify(saved)) return;
      show(published);
      await persistence.setItem(cacheKey, json);
    } catch {
      checkedContent.delete(cacheKey); // offline: the next open checks again
    }
  }

  function refreshBook(locale: string | undefined, bookId: string, saved: Book): void {
    if (!locale || bookId.startsWith('private-')) return;
    void refreshContent(
      `sotto.content.book.${bookId}`,
      saved,
      () => fetchBook(locale, bookId),
      (book) => {
        useStore.setState((s) => ({ books: { ...s.books, [bookId]: book } }));
        void warmBookCache(bookCacheUrls(locale, book));
      },
    );
  }

  function refreshChapter(
    locale: string | undefined,
    bookId: string,
    chapterId: string,
    file: string,
    saved: Chapter,
  ): void {
    if (!locale || bookId.startsWith('private-')) return;
    void refreshContent(
      `sotto.content.chapter.${bookId}.${chapterId}`,
      saved,
      () => fetchChapter(locale, bookId, file),
      (chapter) =>
        useStore.setState((s) => ({
          chapters: { ...s.chapters, [`${bookId}:${chapterId}`]: chapter },
        })),
    );
  }

  const useStore = create<SottoState>()((set, get) => ({
    preferences: { ...DEFAULT_PREFERENCES },
    setPreference: (key, value) =>
      set((s) => ({ preferences: { ...s.preferences, [key]: value } })),
    setPreferences: (partial) => set((s) => ({ preferences: { ...s.preferences, ...partial } })),

    packs: [],
    packsStatus: 'idle',
    books: {},
    chapters: {},
    privateBooks: [],
    bookLocale: (bookId) =>
      get().privateBooks.find((b) => b.bookId === bookId)?.contentLocale ??
      get().packs.find((p) => p.books.some((b) => b.bookId === bookId))?.locale,
    loadPacks: async () => {
      if (get().packsStatus === 'loading' || get().packsStatus === 'ready') return;
      set({ packsStatus: 'loading' });
      try {
        const packs = await fetchPacks();
        set({ packs, packsStatus: 'ready' });
      } catch {
        set({ packsStatus: 'error' });
      }
    },
    loadBook: async (bookId) => {
      const existing = get().books[bookId];
      if (existing) {
        // Also here: the first call can come before the packs (so before the
        // locale) are known.
        refreshBook(get().bookLocale(bookId), bookId, existing);
        return existing;
      }
      // Private books never live on a server — check on-device storage
      // first (and only), by convention (bookId prefix from pipeline.ts).
      if (bookId.startsWith('private-')) {
        const stored = safeParse<Book>(await persistence.getItem(privateBookKey(bookId)));
        if (stored) set((s) => ({ books: { ...s.books, [bookId]: stored } }));
        return stored;
      }
      const cacheKey = `sotto.content.book.${bookId}`;
      const cached = safeParse<Book>(await persistence.getItem(cacheKey));
      if (cached) {
        set((s) => ({ books: { ...s.books, [bookId]: cached } }));
        const cachedLocale = get().bookLocale(bookId);
        if (cachedLocale) void warmBookCache(bookCacheUrls(cachedLocale, cached));
        refreshBook(cachedLocale, bookId, cached);
        return cached;
      }
      const locale = get().bookLocale(bookId);
      if (!locale) return undefined;
      try {
        const book = await fetchBook(locale, bookId);
        checkedContent.add(cacheKey);
        set((s) => ({ books: { ...s.books, [bookId]: book } }));
        void persistence.setItem(cacheKey, JSON.stringify(book));
        void warmBookCache(bookCacheUrls(locale, book));
        return book;
      } catch {
        return undefined;
      }
    },
    loadChapter: async (bookId, chapterId, file) => {
      const cacheStateKey = `${bookId}:${chapterId}`;
      const existing = get().chapters[cacheStateKey];
      if (existing) {
        refreshChapter(get().bookLocale(bookId), bookId, chapterId, file, existing);
        return existing;
      }
      if (bookId.startsWith('private-')) {
        const stored = safeParse<Chapter>(
          await persistence.getItem(privateChapterKey(bookId, chapterId)),
        );
        if (stored) set((s) => ({ chapters: { ...s.chapters, [cacheStateKey]: stored } }));
        return stored;
      }
      const cacheKey = `sotto.content.chapter.${bookId}.${chapterId}`;
      const cached = safeParse<Chapter>(await persistence.getItem(cacheKey));
      if (cached) {
        set((s) => ({ chapters: { ...s.chapters, [cacheStateKey]: cached } }));
        refreshChapter(get().bookLocale(bookId), bookId, chapterId, file, cached);
        return cached;
      }
      const locale = get().bookLocale(bookId);
      if (!locale) return undefined;
      try {
        const chapter = await fetchChapter(locale, bookId, file);
        checkedContent.add(cacheKey);
        set((s) => ({ chapters: { ...s.chapters, [cacheStateKey]: chapter } }));
        void persistence.setItem(cacheKey, JSON.stringify(chapter));
        return chapter;
      } catch {
        return undefined;
      }
    },

    addPrivateBook: async (book, chapters) => {
      const summary: BookSummary = {
        bookId: book.bookId,
        contentLocale: book.contentLocale,
        edition: book.edition,
        title: book.title,
        author: book.author,
        level: book.level,
        categories: book.categories,
        estimatedMinutes: book.estimatedMinutes,
        localizedTitles: book.localizedTitles,
        premise: book.premise,
        reviewStatus: book.reviewStatus,
        cover: book.cover,
        chapterCount: book.chapters.length,
        private: true,
      };
      await persistence.setItem(privateBookKey(book.bookId), JSON.stringify(book));
      await Promise.all(
        chapters.map((chapter) =>
          persistence.setItem(privateChapterKey(book.bookId, chapter.id), JSON.stringify(chapter)),
        ),
      );
      set((s) => ({
        privateBooks: [...s.privateBooks.filter((b) => b.bookId !== summary.bookId), summary],
        books: { ...s.books, [book.bookId]: book },
        chapters: chapters.reduce(
          (acc, chapter) => ({ ...acc, [`${book.bookId}:${chapter.id}`]: chapter }),
          s.chapters,
        ),
      }));
    },
    removePrivateBook: async (bookId) => {
      const bookRaw = await persistence.getItem(privateBookKey(bookId));
      const book = safeParse<Book>(bookRaw);
      await persistence.removeItem(privateBookKey(bookId));
      await persistence.removeItem(privateImportJobKey(bookId));
      if (book) {
        await Promise.all(
          book.chapters.map((c) => persistence.removeItem(privateChapterKey(bookId, c.id))),
        );
      }
      set((s) => ({
        privateBooks: s.privateBooks.filter((b) => b.bookId !== bookId),
        books: Object.fromEntries(Object.entries(s.books).filter(([id]) => id !== bookId)),
        chapters: Object.fromEntries(
          Object.entries(s.chapters).filter(([key]) => !key.startsWith(`${bookId}:`)),
        ),
      }));
    },

    progress: {},
    completedBooks: [],
    setProgress: (progress) =>
      set((s) => ({ progress: { ...s.progress, [progress.bookId]: progress } })),
    markCompleted: (bookId) =>
      set((s) => ({
        completedBooks: s.completedBooks.includes(bookId)
          ? s.completedBooks
          : [...s.completedBooks, bookId],
      })),

    savedWords: [],
    saveWord: (word) =>
      set((s) => ({
        savedWords: s.savedWords.some((w) => isSameToken(w, word))
          ? s.savedWords
          : [...s.savedWords, word],
      })),
    removeWord: (ref) => {
      const before = get().savedWords;
      const after = before.filter((w) => {
        if (ref.savedWordId) return w.id !== ref.savedWordId;
        if (ref.tokenId)
          return !(
            w.tokenId === ref.tokenId &&
            (!ref.bookId || w.bookId === ref.bookId) &&
            (!ref.chapterId || w.chapterId === ref.chapterId)
          );
        return true;
      });
      if (after.length === before.length) return false;
      set({ savedWords: after });
      return true;
    },
    rateWord: (savedWordId, rating, now = new Date()) =>
      set((s) => ({
        savedWords: s.savedWords.map((w) =>
          w.id === savedWordId ? { ...w, review: scheduleReview(w.review, rating, now) } : w,
        ),
      })),

    sessionRecord: null,
    voiceState: 'idle',
    captions: [],
    lastToolEvents: [],
    readingTokenIds: [],
    explanation: null,
    voiceError: null,
    limitReason: null,
    remainingSeconds: null,
    setSessionRecord: (record) => set({ sessionRecord: record }),
    patchSessionRecord: (patch) =>
      set((s) => ({
        sessionRecord: s.sessionRecord ? { ...s.sessionRecord, ...patch } : s.sessionRecord,
      })),
    setVoiceState: (state) => set({ voiceState: state }),
    pushCaption: (entry) =>
      set((s) => {
        // ADVERSARIAL-REVIEW.md §1.9: the tutor (and the learner) streams an
        // utterance as several non-final fragments followed by one final
        // caption; appending unconditionally left both the fragments and
        // the final in the transcript (duplicated/triplicated captions).
        // The final one supersedes — by utterance, not by whole-list — so
        // only the trailing same-speaker, non-final run is dropped.
        let captions = s.captions;

        // R-adversarial finding 2 (regression of the same bug): a
        // non-final fragment can also arrive AFTER its own final — a
        // per-sentence caption the server (or a second tool-loop pass)
        // emits once more once the merged final has already landed. The
        // dedup above only looks backward from a final; it never catches
        // a stray fragment that shows up later. If the last caption is
        // already a final from this same speaker and this fragment is
        // just part of that sentence (a substring either way), it is that
        // same stale tail, not a new turn — drop it rather than start a
        // second, permanent bubble under the reply.
        if (!entry.final) {
          const last = captions[captions.length - 1];
          if (
            last &&
            last.final &&
            last.speaker === entry.speaker &&
            entry.text.length > 0 &&
            (last.text.includes(entry.text) || entry.text.includes(last.text))
          ) {
            return { captions };
          }
        }

        if (entry.final) {
          let cut = captions.length;
          while (
            cut > 0 &&
            !captions[cut - 1]!.final &&
            captions[cut - 1]!.speaker === entry.speaker
          ) {
            cut -= 1;
          }
          captions = captions.slice(0, cut);
        }
        return {
          captions: [...captions, { ...entry, id: genId('cap'), createdAt: Date.now() }].slice(
            -MAX_CAPTIONS,
          ),
        };
      }),
    pushToolEvent: (entry) =>
      set((s) => ({
        lastToolEvents: [
          ...s.lastToolEvents,
          { ...entry, id: genId('tool'), createdAt: Date.now() },
        ].slice(-MAX_TOOL_EVENTS),
      })),
    setReadingTokenIds: (ids) => set({ readingTokenIds: ids }),
    setExplanation: (payload) => set({ explanation: payload }),
    setVoiceError: (err) => set({ voiceError: err }),
    setLimitReason: (reason) => set({ limitReason: reason }),
    setRemainingSeconds: (seconds) => set({ remainingSeconds: seconds }),
    clearSessionEphemeral: () =>
      set({
        captions: [],
        lastToolEvents: [],
        voiceState: 'idle',
        readingTokenIds: [],
        explanation: null,
        voiceError: null,
        limitReason: null,
        remainingSeconds: null,
      }),

    ownProviderStatus: 'disconnected',
    setOwnProviderStatus: (status) => set({ ownProviderStatus: status }),

    toasts: [],
    pushToast: (message) => {
      const id = genId('toast');
      set((s) => ({ toasts: [...s.toasts, { id, message }] }));
      return id;
    },
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

    resetAll: () =>
      set({
        preferences: { ...DEFAULT_PREFERENCES },
        progress: {},
        completedBooks: [],
        savedWords: [],
        sessionRecord: null,
        captions: [],
        lastToolEvents: [],
        voiceState: 'idle',
        readingTokenIds: [],
        explanation: null,
        voiceError: null,
        limitReason: null,
        remainingSeconds: null,
      }),
    replaceUserData: (data) =>
      set({
        preferences: data.preferences,
        progress: Object.fromEntries(data.progress.map((p) => [p.bookId, p])),
        completedBooks: data.completedBooks,
        savedWords: data.savedWords,
      }),
  }));

  // ---- persistence: hydrate once, then auto-persist slices on change ----
  async function hydrate(): Promise<void> {
    const [prefsRaw, progressRaw, vocabRaw, sessionRaw, privateIndexRaw, ownProviderKeyStored] =
      await Promise.all([
        persistence.getItem(KEYS.preferences),
        persistence.getItem(KEYS.progress),
        persistence.getItem(KEYS.vocabulary),
        persistence.getItem(KEYS.session),
        persistence.getItem(KEYS.privateIndex),
        // ownProviderStatus itself is never persisted (run7 lane E keeps
        // this field in-memory-only, sourced only from the guided flow) —
        // but the setting it describes IS persisted, on-device, by
        // byokKey.ts. Without this, every reload/new-tab/relaunch starts
        // the field at its 'disconnected' default while the key is still
        // there, which is R-adversarial finding 1: the hub goes back to
        // "Not connected" for a setting that is, in fact, connected.
        hasByokKey(),
      ]);
    const preferences = safeParse<UserPreferences>(prefsRaw);
    // Settings used to store Chinese without a script, which matches no book.
    if (preferences?.learningLocale === 'zh') preferences.learningLocale = 'zh-CN';
    const progressData = safeParse<{ progress: ReadingProgress[]; completedBooks: string[] }>(
      progressRaw,
    );
    const savedWords = safeParse<SavedWord[]>(vocabRaw);
    const sessionRecord = safeParse<VoiceSessionRecord>(sessionRaw);
    const privateBooks = safeParse<BookSummary[]>(privateIndexRaw);

    useStore.setState({
      preferences: preferences
        ? { ...DEFAULT_PREFERENCES, ...preferences }
        : { ...DEFAULT_PREFERENCES },
      progress: progressData
        ? Object.fromEntries(progressData.progress.map((p) => [p.bookId, p]))
        : {},
      completedBooks: progressData?.completedBooks ?? [],
      savedWords: savedWords ?? [],
      sessionRecord: sessionRecord ?? null,
      privateBooks: privateBooks ?? [],
    });

    // Only override the untouched default. If the guided flow (or a 401
    // mid-session) already set a status — 'connecting', 'invalid',
    // 'active', etc. — before hydrate resolved, that is more specific than
    // "a key exists on disk" and must win.
    if (ownProviderKeyStored && useStore.getState().ownProviderStatus === 'disconnected') {
      useStore.setState({ ownProviderStatus: 'connected' });
    }

    let externalChange = false;
    let prev = useStore.getState();
    useStore.subscribe((state) => {
      if (externalChange) {
        prev = state;
        return;
      }
      if (state.preferences !== prev.preferences) {
        void persistence.setItem(KEYS.preferences, JSON.stringify(state.preferences));
      }
      if (state.progress !== prev.progress || state.completedBooks !== prev.completedBooks) {
        void persistence.setItem(
          KEYS.progress,
          JSON.stringify({
            progress: Object.values(state.progress),
            completedBooks: state.completedBooks,
          }),
        );
      }
      if (state.savedWords !== prev.savedWords) {
        void persistence.setItem(KEYS.vocabulary, JSON.stringify(state.savedWords));
      }
      if (state.sessionRecord !== prev.sessionRecord) {
        if (state.sessionRecord) {
          void persistence.setItem(KEYS.session, JSON.stringify(state.sessionRecord));
        } else {
          void persistence.removeItem(KEYS.session);
        }
      }
      if (state.privateBooks !== prev.privateBooks) {
        void persistence.setItem(KEYS.privateIndex, JSON.stringify(state.privateBooks));
      }
      prev = state;
    });
    persistence.subscribe?.((key) => {
      if (key !== KEYS.vocabulary) return;
      const before = useStore.getState().savedWords;
      void persistence.getItem(key).then((raw) => {
        if (useStore.getState().savedWords !== before) return;
        const words = safeParse<SavedWord[]>(raw);
        if (raw !== null && !Array.isArray(words)) return;
        externalChange = true;
        try {
          useStore.setState({ savedWords: words ?? [] });
        } finally {
          externalChange = false;
        }
      });
    });
  }

  return { useStore, hydrate };
}
