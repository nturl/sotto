/**
 * Vocabulary — DESIGN.md "Vocabulary". CONTRACTS §6 route: /(tabs)/vocabulary.
 */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { SavedWord } from '@sotto/core';
import { radius, space } from '@sotto/core/theme';
import { useT } from '../../src/i18n/useT';
import { Button } from '../../src/ui/Button';
import { Cover } from '../../src/ui/Cover';
import { EmptyState } from '../../src/ui/EmptyState';
import { useLibrary, usePreferences } from '../../src/ui/data';
import { ChevronRightGlyph, SpeakerGlyph, TrashGlyph } from '../../src/ui/Glyphs';
import { IconButton } from '../../src/ui/IconButton';
import { Sheet } from '../../src/ui/Sheet';
import { Shell, useLayoutMetrics } from '../../src/ui/Shell';
import { Text } from '../../src/ui/Text';
import { useTheme } from '../../src/ui/theme';
import { SectionEyebrow } from '../../src/ui/SectionEyebrow';
import { markerBand, webCursor } from '../../src/ui/tokens';
import { useSavedWordAudio } from '../../src/ui/useSavedWordAudio';
import { WordInContext } from '../../src/ui/WordInContext';
import {
  selectBooksWithVocabulary,
  selectDueWords,
  selectSavedWordsForLocale,
  selectVocabularyForBook,
} from '../../src/state/selectors';
import { useSottoStore } from '../../src/state/store';

/** Whole days until a word comes round again, never less than one: a word
 * due in six hours is not due now, and "in 0 days" would say it was. */
function daysUntil(dueAt: string, now: Date): number {
  return Math.max(1, Math.ceil((new Date(dueAt).getTime() - now.getTime()) / 86_400_000));
}

/**
 * One glossary entry: the word on its marker, its translation, and the
 * sentence it came from. Entries are separated by hairlines rather than
 * boxed, and carry no accent, so the review button is the one thing on the
 * screen that asks to be pressed.
 */
function WordEntry({
  word,
  hasAudio,
  dueLabel,
  onPlay,
  onDelete,
}: {
  word: SavedWord;
  hasAudio: boolean;
  dueLabel?: string;
  onPlay: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <View style={styles.entry}>
      <View style={styles.entryText}>
        <Text role="heading" size={21} style={styles.entryWord}>
          <Text role="heading" size={21} style={markerBand(colors.mark)}>
            {word.sourceWord}
          </Text>
        </Text>
        <Text role="ui" size={15}>
          {word.translation}
        </Text>
        <WordInContext word={word} size={15} preview />
        {dueLabel ? (
          <Text role="mono" style={styles.dueLabel}>
            {dueLabel}
          </Text>
        ) : null}
      </View>
      <View style={styles.entryActions}>
        {hasAudio ? (
          <IconButton
            icon={<SpeakerGlyph size={18} color={colors.ink} />}
            accessibilityLabel={t('vocabulary.a11y.play', { word: word.sourceWord })}
            onPress={onPlay}
          />
        ) : null}
        <IconButton
          icon={<TrashGlyph size={18} color={colors.ink2} />}
          accessibilityLabel={t('vocabulary.a11y.delete', { word: word.sourceWord })}
          onPress={onDelete}
        />
      </View>
    </View>
  );
}

export default function VocabularyScreen() {
  const t = useT();
  const router = useRouter();
  const library = useLibrary();
  const preferences = usePreferences();
  const allSavedWords = useSottoStore((s) => s.savedWords);
  const packs = useSottoStore((s) => s.packs);
  const privateBooks = useSottoStore((s) => s.privateBooks);
  // CONTRACTS verification row 24: only show words for books in the
  // currently-selected learning locale (see selectSavedWordsForLocale) —
  // words saved under another locale stay stored, just hidden here.
  const savedWords = useMemo(
    () => selectSavedWordsForLocale(allSavedWords, packs, preferences.learningLocale, privateBooks),
    [allSavedWords, packs, preferences.learningLocale, privateBooks],
  );
  const removeWord = useSottoStore((s) => s.removeWord);
  const saveWord = useSottoStore((s) => s.saveWord);
  const loadBook = useSottoStore((s) => s.loadBook);
  const audio = useSavedWordAudio();
  const { isDesktop, isWideDesktop } = useLayoutMetrics();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const bookIds = useMemo(() => selectBooksWithVocabulary(savedWords), [savedWords]);
  const [selectedBookId, setSelectedBookId] = useState<string | undefined>(bookIds[0]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingUndo, setPendingUndo] = useState<SavedWord | null>(null);
  const activeBookId =
    selectedBookId && bookIds.includes(selectedBookId) ? selectedBookId : bookIds[0];

  useEffect(() => {
    if (activeBookId !== selectedBookId) setSelectedBookId(activeBookId);
    if (!activeBookId) setPickerOpen(false);
  }, [activeBookId, selectedBookId]);

  useEffect(() => {
    if (activeBookId) void loadBook(activeBookId);
  }, [activeBookId, loadBook]);

  useEffect(() => {
    if (!pendingUndo) return undefined;
    const timer = setTimeout(() => setPendingUndo(null), 4000);
    return () => clearTimeout(timer);
  }, [pendingUndo]);

  const words = activeBookId ? selectVocabularyForBook(savedWords, activeBookId) : [];
  const now = new Date();
  const dueWords = selectDueWords(words, now);
  const laterWords = words.filter((word) => !dueWords.includes(word));
  const reviewCount = dueWords.length > 0 ? dueWords.length : words.length;
  const selectedBook = activeBookId ? library.byId(activeBookId) : undefined;

  const deleteWord = (word: SavedWord) => {
    removeWord({ savedWordId: word.id });
    setPendingUndo(word);
  };

  const undoDelete = () => {
    if (pendingUndo) {
      saveWord(pendingUndo);
      setPendingUndo(null);
    }
  };

  const renderWords = (list: SavedWord[]) => (
    <View style={isWideDesktop ? styles.columns : undefined}>
      {list.map((word) => (
        <View key={word.id} style={isWideDesktop ? styles.column : undefined}>
          <WordEntry
            word={word}
            hasAudio={audio.hasAudio(word)}
            dueLabel={
              dueWords.includes(word)
                ? undefined
                : t('vocabulary.dueIn', { count: daysUntil(word.review.dueAt, now) })
            }
            onPlay={() => audio.play(word)}
            onDelete={() => deleteWord(word)}
          />
        </View>
      ))}
    </View>
  );

  return (
    <Shell contentBottomPadding={100}>
      <View style={styles.header}>
        <Text role="display">{t('tabs.vocabulary')}</Text>
      </View>

      {selectedBook ? (
        <View style={[styles.panel, isDesktop && styles.panelDesktop]}>
          <Pressable
            onPress={() => setPickerOpen(true)}
            accessibilityRole="button"
            style={[styles.book, isDesktop && styles.bookDesktop, webCursor]}
          >
            <Cover
              book={selectedBook}
              width={48}
              height={72}
              accessibilityLabel={selectedBook.title}
            />
            <View style={styles.bookText}>
              <Text role="heading" size={20} numberOfLines={2} style={styles.bookTitle}>
                {selectedBook.title}
              </Text>
              <Text role="caption" color="ink2">
                {t('vocabulary.wordCount', { count: words.length })}
                {dueWords.length > 0
                  ? ` · ${t('vocabulary.dueCount', { count: dueWords.length })}`
                  : ''}
              </Text>
            </View>
            <ChevronRightGlyph size={14} color={colors.ink2} />
          </Pressable>
          <View style={[styles.actions, isDesktop && styles.actionsDesktop]}>
            {dueWords.length === 0 ? (
              <Text role="caption" color="ink2">
                {t('vocabulary.noneDue')}
              </Text>
            ) : null}
            <Button
              title={t('vocabulary.startReview', { count: reviewCount })}
              onPress={() => router.push(`/review?bookId=${activeBookId}`)}
            />
            <Button
              variant="secondary"
              title={t('review.discussOutLoud')}
              onPress={() => router.push(`/voice/${activeBookId}?mode=discuss&review=1`)}
            />
          </View>
        </View>
      ) : (
        <EmptyState
          title={t('vocabulary.emptyTitle')}
          body={t('vocabulary.empty')}
          action={
            library.currentBookId
              ? {
                  title: t('home.rail.continue'),
                  onPress: () => router.push(`/reader/${library.currentBookId}`),
                }
              : { title: t('notFound.toLibrary'), onPress: () => router.push('/library') }
          }
        />
      )}

      {dueWords.length > 0 ? (
        <View style={styles.section}>
          <SectionEyebrow>{t('vocabulary.section.due')}</SectionEyebrow>
          {renderWords(dueWords)}
        </View>
      ) : null}
      {laterWords.length > 0 ? (
        <View style={styles.section}>
          <SectionEyebrow>{t('vocabulary.section.later')}</SectionEyebrow>
          {renderWords(laterWords)}
        </View>
      ) : null}

      <Sheet visible={pickerOpen && bookIds.length > 0}>
        <View style={styles.pickerList}>
          {bookIds.map((id) => {
            const b = library.byId(id);
            if (!b) return null;
            return (
              <Pressable
                key={id}
                onPress={() => {
                  setSelectedBookId(id);
                  setPickerOpen(false);
                }}
                style={[styles.pickerRow, webCursor]}
              >
                <Cover book={b} width={32} height={48} accessibilityLabel={b.title} />
                <Text role="ui" size={15}>
                  {b.title}
                </Text>
              </Pressable>
            );
          })}
          <Pressable onPress={() => setPickerOpen(false)} style={webCursor}>
            <Text role="ui" color="ink2" style={styles.pickerClose}>
              {t('common.cancel')}
            </Text>
          </Pressable>
        </View>
      </Sheet>

      {pendingUndo ? (
        <View style={styles.undoToast}>
          <Text role="ui" color="surface">
            {t('vocabulary.deleted')}
          </Text>
          <Pressable accessibilityRole="button" onPress={undoDelete} style={webCursor}>
            <Text role="uiButton" color="surface">
              {t('common.undo')}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </Shell>
  );
}

function createStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    // Same height as the title rows on Home and Library, whose icon buttons
    // set it, so the title does not jump when switching tabs.
    header: {
      minHeight: space.tapTarget,
      justifyContent: 'center',
      marginBottom: space.gutter.phone,
    },
    panel: {
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.hairline,
      padding: space.lg,
      gap: space.lg,
    },
    panelDesktop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.xl,
    },
    book: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.lg,
    },
    bookDesktop: {
      flex: 1,
    },
    bookText: {
      flex: 1,
      gap: space.xs,
    },
    bookTitle: {
      lineHeight: 25,
    },
    actions: {
      gap: space.md,
    },
    actionsDesktop: {
      width: 260,
    },
    section: {
      marginTop: space.xxl,
      gap: space.xs,
    },
    columns: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      columnGap: space.xxxl,
    },
    // Two columns: half the row less half the gap.
    column: {
      flexBasis: '45%',
      flexGrow: 1,
      maxWidth: 496,
    },
    entry: {
      flexGrow: 1,
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: space.sm,
      paddingVertical: space.lg,
      borderBottomWidth: 1,
      borderBottomColor: colors.hairline,
    },
    entryText: {
      flex: 1,
      minWidth: 0,
      gap: space.xs,
    },
    entryWord: {
      lineHeight: 28,
    },
    dueLabel: {
      marginTop: space.xs,
      lineHeight: 14,
      textTransform: 'uppercase',
    },
    entryActions: {
      flexDirection: 'row',
      marginTop: -8,
      marginRight: -10,
    },
    pickerList: {
      gap: space.sm,
    },
    pickerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      paddingVertical: space.sm,
    },
    pickerClose: {
      textAlign: 'center',
      paddingVertical: space.md,
    },
    undoToast: {
      position: 'absolute',
      bottom: space.xl,
      left: space.xl,
      right: space.xl,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.ink,
      borderRadius: radius.md,
      paddingVertical: space.md,
      paddingHorizontal: space.lg,
      zIndex: 11,
    },
  });
}
