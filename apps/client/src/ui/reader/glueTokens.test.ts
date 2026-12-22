import { describe, expect, it } from 'vitest';
import { glueTokens } from './glueTokens';

/** "~x" is a token with no space before it. */
const lines = (source: string[], cjk = false) =>
  glueTokens(
    source.map((s) => (s.startsWith('~') ? { text: s.slice(1), spaceBefore: false } : { text: s })),
    cjk,
  ).map((group) => group.map((t) => t.text).join('|'));

describe('glueTokens', () => {
  it('keeps a full stop with its word', () => {
    expect(lines(['du', 'feu', '~.', 'Elle'])).toEqual(['du', 'feu|.', 'Elle']);
  });

  it('keeps an elision with the word it leans on', () => {
    expect(lines(["d'", '~une', 'vie'])).toEqual(["d'|une", 'vie']);
  });

  it('keeps French spaced punctuation and guillemets attached', () => {
    expect(lines(['«', 'Tu', 'viens', '?', '»', '~,', 'dit'])).toEqual([
      '«|Tu',
      'viens|?|»|,',
      'dit',
    ]);
  });

  it('still lets a line turn after a dash', () => {
    expect(lines(['mot', '~—', '~suite'])).toEqual(['mot|—', 'suite']);
  });

  it('glues only punctuation in Chinese, never whole sentences', () => {
    expect(lines(['~他', '~在', '~田里', '~。', '~“', '~好', '~”'], true)).toEqual([
      '他',
      '在',
      '田里|。',
      '“|好|”',
    ]);
  });
});
