/**
 * The shelf on the landing page (web/landing/index.html), read from the content
 * packs at build time so a new book appears there without anyone editing the page.
 *
 * Each entry carries the first lines of chapter one: every word with its English
 * gloss, its grammar note and its place in the narration. build-web.mjs writes the
 * result to dist/landing/books.js; covers and audio are the packs' own files.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const LANGUAGE = {
  ca: 'Catalan',
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  it: 'Italian',
  pt: 'Portuguese',
  ro: 'Romanian',
  zh: 'Chinese',
};
const LEVELS = ['A0', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

/** The passage printed on the page itself; the others open two sentences. */
export const FEATURED = { bookId: 'fr-chevre-de-m-seguin', sentences: 5 };
const SENTENCES = 2;

const readJson = (file) => JSON.parse(readFileSync(file, 'utf-8'));

function word(token) {
  const space = token.spaceBefore ? 1 : 0;
  if (!token.isWord) return [token.text, space];
  return [
    token.text,
    space,
    token.glosses?.en ?? '',
    token.grammar?.en ?? '',
    token.startMs ?? -1,
    token.endMs ?? -1,
  ];
}

/**
 * A word is [text, space before, meaning, grammar, start ms, end ms]; punctuation
 * is only the first two.
 * @typedef {[string, number, string?, string?, number?, number?]} Token
 * @typedef {{ id: string, dir: string, code: string, lang: string, title: string,
 *   author: string, level: string, until: number, s: { en: string, t: Token[] }[] }} LandingBook
 */

/**
 * @param {string} packsDir packages/content/packs
 * @returns {LandingBook[]}
 */
export function landingBooks(packsDir) {
  const books = [];
  for (const locale of readdirSync(packsDir).sort()) {
    // The same book as zh-CN, in Traditional characters: one cover on the shelf.
    if (locale === 'zh-TW') continue;
    const manifest = path.join(packsDir, locale, 'pack.json');
    if (!existsSync(manifest)) continue;
    for (const book of readJson(manifest).books) {
      const dir = path.join(packsDir, locale, 'books', book.bookId);
      const chapter = readJson(path.join(dir, 'chapters/01.json'));
      const count = book.bookId === FEATURED.bookId ? FEATURED.sentences : SENTENCES;
      const sentences = chapter.blocks
        .flatMap((block) => block.sentences)
        .slice(0, count)
        .map((s) => ({ en: s.translations?.en ?? '', t: s.tokens.map(word) }));
      const lastMs = Math.max(-1, ...sentences.flatMap((s) => s.t.map((t) => t[5] ?? -1)));
      const narrated = lastMs > 0 && existsSync(path.join(dir, 'audio/01.mp3'));
      books.push({
        id: book.bookId,
        dir: `/content/packs/${locale}/books/${book.bookId}/`,
        code: locale === 'zh-CN' ? 'zh-Hans' : locale,
        lang: LANGUAGE[locale.slice(0, 2)] ?? locale,
        title: book.title,
        // "Traditional (Catalan folk tale)" is a source note, too long for a byline.
        author: book.author.replace(/\s*\(.*\)$/, ''),
        level: book.level,
        // Where the narration of these sentences stops, in ms; 0 when there is none.
        until: narrated ? lastMs + 350 : 0,
        s: sentences,
      });
    }
  }
  return books.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
}

/** @param {LandingBook[]} books */
export function landingBooksScript(books) {
  return `window.BOOKS=${JSON.stringify(books)};\n`;
}
