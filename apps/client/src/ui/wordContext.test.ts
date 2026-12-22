import { describe, expect, it } from 'vitest';
import { splitContext, trimLeadIn } from './wordContext';

describe('splitContext', () => {
  it('splits around the word and keeps the sentence intact', () => {
    const sentence = 'La mère est morte il y a longtemps.';
    const parts = splitContext(sentence, 'longtemps')!;
    expect(parts).toEqual({ before: 'La mère est morte il y a ', word: 'longtemps', after: '.' });
    expect(parts.before + parts.word + parts.after).toBe(sentence);
  });

  it('matches whatever the capitalisation and keeps the original spelling', () => {
    expect(splitContext('Soudain, une lumière.', 'soudain')?.word).toBe('Soudain');
  });

  it('skips a longer word that merely contains it', () => {
    expect(splitContext('Un beau-fils, un fil.', 'fil')?.before).toBe('Un beau-fils, un ');
    expect(splitContext('Elle est jalouse.', 'jalous')).toBeUndefined();
  });

  it('finds a Chinese word between other characters', () => {
    expect(splitContext('他在田里工作。', '田里')).toEqual({
      before: '他在',
      word: '田里',
      after: '工作。',
    });
  });

  it('returns nothing for a missing or empty word', () => {
    expect(splitContext('Bonjour.', 'chat')).toBeUndefined();
    expect(splitContext('Bonjour.', ' ')).toBeUndefined();
  });
});

describe('trimLeadIn', () => {
  it('leaves a short run-up alone', () => {
    const parts = { before: 'Elle a ', word: 'faim', after: '.' };
    expect(trimLeadIn(parts, 20)).toBe(parts);
  });

  it('cuts a long run-up at a space and marks the cut', () => {
    const parts = { before: 'Le soir, elle est fatiguée et elle ', word: 'dort', after: '.' };
    expect(trimLeadIn(parts, 12).before).toBe('… et elle ');
  });
});
