/**
 * WordInContext — the sentence a word was saved from, with the word picked
 * out. `marked` draws the reader's saved-word band under it; without it the
 * word is only set in ink against ink-2, for lists where a band per row
 * would be noise.
 */
import { useMemo } from 'react';
import { Text as RNText } from 'react-native';
import type { SavedWord } from '@sotto/core';
import { Text } from './Text';
import { useTheme } from './theme';
import { markerBand } from './tokens';
import { splitContext, trimLeadIn } from './wordContext';

/** Characters of run-up a two-line phone preview can hold and still show
 * the word itself. */
const PREVIEW_LEAD_IN = 44;

export function WordInContext({
  word,
  size,
  marked = false,
  preview = false,
}: {
  word: Pick<SavedWord, 'contextSentence' | 'sourceWord'>;
  size: number;
  marked?: boolean;
  /** Two lines at most, shortened so the word stays visible. */
  preview?: boolean;
}) {
  const { colors } = useTheme();
  const parts = useMemo(() => {
    const split = splitContext(word.contextSentence, word.sourceWord);
    return split && preview ? trimLeadIn(split, PREVIEW_LEAD_IN) : split;
  }, [word.contextSentence, word.sourceWord, preview]);

  return (
    <Text role="reading" size={size} color="ink2" numberOfLines={preview ? 2 : undefined}>
      {parts ? (
        <>
          {parts.before}
          <RNText style={[{ color: colors.ink }, marked && markerBand(colors.mark)]}>
            {parts.word}
          </RNText>
          {parts.after}
        </>
      ) : (
        word.contextSentence
      )}
    </Text>
  );
}
