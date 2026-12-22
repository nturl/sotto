/**
 * Review — DESIGN.md "Review". CONTRACTS §6 route: /review?bookId=.
 *
 * One word at a time, filling the screen: the word, the sentence it was
 * saved from, then its translation. The controls sit under the thumb on the
 * phone and directly under the card on desktop, and there is only ever one
 * question on them: show the answer, then say how it went.
 */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { scheduleReview, type ReviewRating, type SavedWord } from '@sotto/core';
import { radius, space } from '@sotto/core/theme';
import { useT } from '../src/i18n/useT';
import { Button } from '../src/ui/Button';
import { useLibrary } from '../src/ui/data';
import { EmptyState } from '../src/ui/EmptyState';
import { IconButton } from '../src/ui/IconButton';
import { CloseGlyph, SpeakerGlyph } from '../src/ui/Glyphs';
import { goBackOr } from '../src/ui/goBackOr';
import { SectionEyebrow } from '../src/ui/SectionEyebrow';
import { Shell, useLayoutMetrics } from '../src/ui/Shell';
import { Text } from '../src/ui/Text';
import { useTheme } from '../src/ui/theme';
import { webCursor } from '../src/ui/tokens';
import { useSavedWordAudio } from '../src/ui/useSavedWordAudio';
import { webPressFeedback } from '../src/ui/webPressFeedback';
import { WordInContext } from '../src/ui/WordInContext';
import { selectDueWords, selectVocabularyForBook } from '../src/state/selectors';
import { useSottoStore } from '../src/state/store';

const RATINGS: readonly ReviewRating[] = ['again', 'hard', 'easy'];

/** Longer than this and the word is set smaller, so a saved phrase or a long
 * compound still fits the phone card without breaking mid-word. */
const LONG_WORD = 13;

export default function ReviewScreen() {
  const t = useT();
  const router = useRouter();
  const { bookId } = useLocalSearchParams<{ bookId?: string }>();
  const library = useLibrary();
  const savedWords = useSottoStore((s) => s.savedWords);
  const rateWord = useSottoStore((s) => s.rateWord);
  const loadBook = useSottoStore((s) => s.loadBook);
  const audio = useSavedWordAudio();
  const { isDesktop } = useLayoutMetrics();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const scoped = bookId ? selectVocabularyForBook(savedWords, bookId) : savedWords;
  const [sessionKey, setSessionKey] = useState(0);
  const queue = useMemo(() => {
    const due = selectDueWords(scoped);
    return due.length > 0 ? due : scoped;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey, bookId]);

  const [revealed, setRevealed] = useState(false);
  const [rated, setRated] = useState<Array<{ word: SavedWord; rating: ReviewRating }>>([]);

  const index = rated.length;
  const current = queue[index];
  const currentBookId = current?.bookId;

  // The speaker needs the book's chapter list, which a cold-loaded /review
  // has not fetched.
  useEffect(() => {
    if (currentBookId) void loadBook(currentBookId);
  }, [currentBookId, loadBook]);

  const rate = (rating: ReviewRating) => {
    if (!current) return;
    rateWord(current.id, rating);
    setRated((done) => [...done, { word: current, rating }]);
    setRevealed(false);
  };

  // /review is a shareable, noindexed URL outside the tab group: cold-loaded
  // there is no tab bar and nothing to pop, so an unguarded back() left Close
  // as the only control and it did nothing (audit 2026-09-21). Vocabulary is
  // the only screen that pushes here.
  const close = () => goBackOr(router, '/(tabs)/vocabulary');

  const restart = () => {
    setSessionKey((k) => k + 1);
    setRated([]);
    setRevealed(false);
  };

  const closeButton = (
    <IconButton
      icon={<CloseGlyph size={20} />}
      accessibilityLabel={t('common.close')}
      onPress={close}
    />
  );

  if (queue.length === 0) {
    return (
      <Shell>
        <View style={styles.header}>{closeButton}</View>
        <EmptyState
          title={t('vocabulary.emptyTitle')}
          body={t('vocabulary.empty')}
          action={{ title: t('notFound.toLibrary'), onPress: () => router.replace('/library') }}
        />
      </Shell>
    );
  }

  if (!current) {
    const missed = rated.filter((r) => r.rating === 'again').map((r) => r.word);
    const actions = (
      <View style={styles.summaryActions}>
        <Button title={t('review.done')} onPress={close} />
        <Button variant="secondary" title={t('review.restart')} onPress={restart} />
        {bookId ? (
          <Button
            variant="secondary"
            title={t('review.discussOutLoud')}
            onPress={() => router.push(`/voice/${bookId}?mode=discuss&review=1`)}
          />
        ) : null}
      </View>
    );
    return (
      <Shell footer={isDesktop ? undefined : actions}>
        <View style={styles.header}>{closeButton}</View>
        <View style={[styles.summary, isDesktop && styles.measure]}>
          <Text role="display">{t('review.summaryTitle')}</Text>
          <View style={styles.tally}>
            {RATINGS.map((rating) => (
              <View key={rating} style={styles.tallyCell}>
                <Text role="display">{rated.filter((r) => r.rating === rating).length}</Text>
                <Text role="caption" color="ink2">
                  {t(`review.rating.${rating}` as const)}
                </Text>
              </View>
            ))}
          </View>
          {missed.length > 0 ? (
            <View>
              <SectionEyebrow>{t('review.missed')}</SectionEyebrow>
              {missed.map((word) => (
                <View key={word.id} style={styles.missedRow}>
                  <Text role="heading" size={18} style={styles.missedWord}>
                    {word.sourceWord}
                  </Text>
                  <Text role="ui" size={15} color="ink2" style={styles.missedTranslation}>
                    {word.translation}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          {isDesktop ? actions : null}
        </View>
      </Shell>
    );
  }

  const progress = (
    <>
      <View style={styles.track}>
        <View style={[styles.trackFill, { width: `${(index / queue.length) * 100}%` }]} />
      </View>
      <Text role="mono" color="ink2">
        {t('review.progress', { index: index + 1, total: queue.length })}
      </Text>
    </>
  );

  const card = (
    <View style={[styles.card, isDesktop ? styles.cardDesktop : styles.cardPhone]}>
      <View style={styles.cardTop}>
        <Text role="mono" numberOfLines={1} style={styles.bookTitle}>
          {library.byId(current.bookId)?.title ?? ''}
        </Text>
        {audio.hasAudio(current) ? (
          <IconButton
            variant="ring"
            icon={<SpeakerGlyph size={18} color={colors.accent} />}
            accessibilityLabel={t('vocabulary.a11y.play', { word: current.sourceWord })}
            onPress={() => audio.play(current)}
          />
        ) : null}
      </View>
      <View style={styles.question}>
        <Text
          role="display"
          size={current.sourceWord.length > LONG_WORD ? 32 : 44}
          style={styles.word}
        >
          {current.sourceWord}
        </Text>
        <WordInContext word={current} size={19} marked />
      </View>
      {/* Its height is held before the answer shows, so the word does not
          move when it does. */}
      <View
        accessibilityLiveRegion="polite"
        style={[styles.answer, revealed && styles.answerShown]}
      >
        {revealed ? <Text role="heading">{current.translation}</Text> : null}
      </View>
    </View>
  );

  const now = new Date();
  const controls = (
    <View style={styles.controls}>
      {revealed ? (
        <View style={styles.ratings}>
          {RATINGS.map((rating) => {
            const label = t(`review.rating.${rating}` as const);
            const days = Math.round(scheduleReview(current.review, rating, now).intervalDays);
            const when =
              days === 0 ? t('review.interval.today') : t('vocabulary.dueIn', { count: days });
            return (
              <Pressable
                {...webPressFeedback}
                key={rating}
                accessibilityRole="button"
                accessibilityLabel={`${label}, ${when}`}
                onPress={() => rate(rating)}
                style={[styles.rating, webCursor]}
              >
                <Text role="uiButton" style={styles.centered}>
                  {label}
                </Text>
                <Text role="caption" color="ink2" style={styles.centered}>
                  {when}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <Button title={t('review.reveal')} onPress={() => setRevealed(true)} />
      )}
    </View>
  );

  // DESKTOP.md §7: one card centred in the content region, never stretched
  // to the 760/1040 content width.
  if (isDesktop) {
    return (
      <Shell>
        <View style={styles.header}>{closeButton}</View>
        <View style={styles.measure}>
          <View style={styles.progressRow}>{progress}</View>
          {card}
          {controls}
        </View>
      </Shell>
    );
  }

  return (
    <Shell footer={controls} contentBottomPadding={space.sm}>
      <View style={styles.header}>
        {progress}
        {closeButton}
      </View>
      {card}
    </Shell>
  );
}

function createStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      gap: space.md,
      marginBottom: space.md,
    },
    measure: {
      alignSelf: 'center',
      width: '100%',
      maxWidth: 560,
    },
    progressRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      marginBottom: space.lg,
    },
    // The reader's narration track, as one bar.
    track: {
      flex: 1,
      height: 3,
      borderRadius: radius.sm,
      backgroundColor: colors.hairline2,
      overflow: 'hidden',
    },
    trackFill: {
      height: '100%',
      backgroundColor: colors.ink,
    },
    card: {
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.hairline,
      padding: space.xl,
    },
    cardPhone: {
      flexGrow: 1,
    },
    cardDesktop: {
      minHeight: 420,
      padding: space.xxl,
      marginBottom: space.lg,
    },
    cardTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      minHeight: space.tapTarget,
    },
    bookTitle: {
      flex: 1,
      lineHeight: 14,
      textTransform: 'uppercase',
    },
    question: {
      flexGrow: 1,
      justifyContent: 'center',
      gap: space.lg,
      paddingVertical: space.xl,
    },
    word: {
      // The display role's 1.05 clips a descender on a wrapped phrase.
      lineHeight: 52,
    },
    answer: {
      minHeight: 88,
      paddingTop: space.xl,
      borderTopWidth: 1,
      borderTopColor: 'transparent',
    },
    answerShown: {
      borderTopColor: colors.hairline,
    },
    // Tall enough for either set of controls, so the card keeps its size
    // when one replaces the other.
    controls: {
      minHeight: 68,
      justifyContent: 'center',
    },
    ratings: {
      flexDirection: 'row',
      gap: space.sm,
    },
    rating: {
      flex: 1,
      minHeight: 68,
      justifyContent: 'center',
      gap: 2,
      backgroundColor: colors.surface2,
      borderRadius: radius.md,
      paddingVertical: space.sm,
      paddingHorizontal: space.xs,
    },
    centered: {
      textAlign: 'center',
    },
    summary: {
      gap: space.xxl,
    },
    summaryActions: {
      gap: space.md,
    },
    tally: {
      flexDirection: 'row',
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor: colors.hairline,
      paddingVertical: space.lg,
    },
    tallyCell: {
      flex: 1,
      gap: space.xs,
    },
    missedRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: space.lg,
      paddingVertical: space.md,
      borderBottomWidth: 1,
      borderBottomColor: colors.hairline,
    },
    missedWord: {
      flex: 1,
    },
    missedTranslation: {
      flex: 1,
      textAlign: 'right',
    },
  });
}
