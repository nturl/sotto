/**
 * Which reader tokens must stay on the same line. Each word is a `<button>`
 * on web, which the browser may break before or after even with no space, so
 * a full stop could start a line alone ("feu / .") and an elision could be
 * left hanging ("d' / une"). The reader wraps each group in one no-wrap run.
 * React-Native-free for tests.
 */
type Glueable = { text: string; spaceBefore?: boolean };

const CLOSING = /^[\p{Pe}\p{Pf}\p{Po}]+$/u;
const OPENING = /^[\p{Ps}\p{Pi}¿¡]+$/u;
/** French sets these after a space, and that space must not break. */
const SPACED_CLOSING = /^[!?;:»]+[.,…]*$/;
const SPACED_OPENING = /^«$/;
/** A dash is a fair place to turn the line. */
const BREAKS_AFTER = /[-–—]$/;

function sticks(previous: Glueable, token: Glueable, cjk: boolean): boolean {
  const spaced = !cjk && token.spaceBefore !== false;
  if (spaced) return SPACED_CLOSING.test(token.text) || SPACED_OPENING.test(previous.text);
  if (OPENING.test(previous.text)) return true;
  if (CLOSING.test(token.text) && !OPENING.test(token.text)) return true;
  // Chinese has no spaces: gluing every neighbour would make a sentence
  // one unbreakable run.
  if (cjk) return false;
  return !BREAKS_AFTER.test(previous.text);
}

/** Splits `tokens` into runs that must not be broken across lines. */
export function glueTokens<T extends Glueable>(tokens: readonly T[], cjk = false): T[][] {
  const groups: T[][] = [];
  let previous: T | undefined;
  for (const token of tokens) {
    if (previous && sticks(previous, token, cjk)) groups.at(-1)!.push(token);
    else groups.push([token]);
    previous = token;
  }
  return groups;
}
