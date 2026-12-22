import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FEATURED, landingBooks, landingBooksScript } from './landing-books.mjs';

const content = fileURLToPath(new URL('../../../packages/content/', import.meta.url));
const books = landingBooks(path.join(content, 'packs'));
const html = readFileSync(new URL('../web/landing/index.html', import.meta.url), 'utf8');

describe('the shelf on the landing page', () => {
  it('lists every story once, and the page prints the same count', () => {
    expect(new Set(books.map((b) => b.id)).size).toBe(books.length);
    expect(html).toContain(`<h2>${books.length} stories on the shelf</h2>`);
  });

  it('names every language on the shelf in the line beside the count', () => {
    const line = html.slice(html.indexOf('stories on the shelf'), html.indexOf('id="row"'));
    for (const lang of new Set(books.map((b) => b.lang))) expect(line).toContain(lang);
  });

  it('points at covers and narration the packs really have', () => {
    for (const b of books) {
      const dir = path.join(content, b.dir.replace('/content/', ''));
      expect(existsSync(path.join(dir, 'cover.webp')), b.id).toBe(true);
      if (b.until) expect(existsSync(path.join(dir, 'audio/01.mp3')), b.id).toBe(true);
    }
  });

  it('gives every tappable word an English meaning', () => {
    for (const b of books) {
      const words = b.s.flatMap((s) => s.t).filter((t) => t.length > 2);
      expect(words.length, b.id).toBeGreaterThan(0);
      for (const w of words) expect(w[2], `${b.id}: ${w[0]}`).toBeTruthy();
    }
  });

  it('opens on the same words the page prints without JavaScript', () => {
    const goat = books.find((b) => b.id === FEATURED.bookId)!;
    const text = goat.s
      .map((s) => s.t.map((t, i) => (t[1] && i ? ' ' : '') + t[0]).join(''))
      .join(' ');
    const printed = html.match(/<div class="text" lang="fr">([\s\S]*?)<\/div>/)![1]!;
    const plain = (s: string) => s.replace(/’/g, "'").replace(/\s+/g, ' ').trim();
    expect(plain(printed)).toBe(plain(text));
  });

  it('writes a script that sets window.BOOKS', () => {
    expect(landingBooksScript([])).toBe('window.BOOKS=[];\n');
  });
});
