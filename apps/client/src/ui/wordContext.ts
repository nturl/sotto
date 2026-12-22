/**
 * A saved word inside the sentence it was saved from. React-Native-free so
 * plain `vitest run` can test it; `WordInContext.tsx` draws the result.
 */
export type ContextParts = { before: string; word: string; after: string };

const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;
const HAN = /\p{Script=Han}/u;

/** The first occurrence of `word` standing as a whole word in `sentence`.
 * Undefined when it is not there (a tutor word can be saved from a reply
 * that only contains an inflected form), so the caller shows the sentence
 * without a highlight rather than a wrong one. */
export function splitContext(sentence: string, word: string): ContextParts | undefined {
  const needle = word.trim();
  if (!needle) return undefined;
  const haystack = sentence.toLowerCase();
  // Lowercasing changes the length of a few characters ("İ"), which would
  // shift every index after them; match case-sensitively there instead.
  const sameLength = haystack.length === sentence.length;
  const source = sameLength ? haystack : sentence;
  const target = sameLength ? needle.toLowerCase() : needle;
  // Chinese has no spaces, so neighbouring characters are not evidence of a
  // longer word.
  const wholeWord = !HAN.test(needle);

  for (let at = source.indexOf(target); at !== -1; at = source.indexOf(target, at + 1)) {
    const end = at + target.length;
    const touchesWord =
      WORD_CHAR.test(sentence.charAt(at - 1)) || WORD_CHAR.test(sentence.charAt(end));
    if (wholeWord && touchesWord) continue;
    return {
      before: sentence.slice(0, at),
      word: sentence.slice(at, end),
      after: sentence.slice(end),
    };
  }
  return undefined;
}

/** Shortens the run-up to the word so a two-line preview always reaches it.
 * Cuts at a space where there is one. */
export function trimLeadIn(parts: ContextParts, maxBefore: number): ContextParts {
  if (parts.before.length <= maxBefore) return parts;
  const tail = parts.before.slice(-maxBefore);
  const space = tail.search(/\s/);
  const kept = space === -1 ? tail : tail.slice(space + 1);
  return { ...parts, before: `… ${kept}` };
}
