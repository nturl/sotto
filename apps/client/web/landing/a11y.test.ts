import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Contracts the landing page has broken silently before, because nothing here
 * renders in a browser during the test run (2026-09-21, kept for the 2026-12-21 page).
 */
const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
const token = (name: string) => css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`))![1]!;

function contrast(a: string, b: string) {
  const [hi, lo] = [a, b]
    .map((hex) => {
      const [r, g, bl] = [1, 3, 5].map((i) => {
        const v = parseInt(hex.slice(i, i + 2), 16) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
    })
    .sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe('the landing page for a keyboard', () => {
  it('keeps one focus ring that shows on the day, night and ink sections alike', () => {
    expect(css).toMatch(/:focus-visible \{[^}]*outline: 2px solid currentColor;/i);
    expect(css).not.toMatch(/outline:\s*(none|0)\b/);
  });

  it('gives each passage and the shelf one tab stop, with the arrow keys moving inside', () => {
    expect(html).toContain('b.tabIndex = b === el ? 0 : -1');
    expect(html).toContain('{ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }');
    expect(html.match(/\brove\(\s*(words|covers)/g)).toHaveLength(2);
  });

  it('holds still for a visitor who asked for less motion', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?transition: none/);
  });
});

describe('the landing page colors', () => {
  it.each([
    ['canvas', 'ink'],
    ['canvas', 'ink-2'],
    ['surface', 'ink-2'],
    ['sky', 'ink'],
    ['mark', 'ink'],
    ['peach', 'ink'],
    ['coral', 'on-accent'],
    ['teal', 'surface'],
    ['teal', 'mark'],
    ['ink', 'surface'],
  ])('on %s, %s text clears 4.5:1 (WCAG 1.4.3 AA)', (ground, text) => {
    expect(contrast(token(ground), token(text))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the landing page without JavaScript', () => {
  it('prints the first story and its first meaning in the document itself', () => {
    const story = html.slice(html.indexOf('id="story"'), html.indexOf('class="shelf"'));
    expect(story).toContain('M. Seguin habitait dans une petite maison');
    expect(story).toContain('goat');
    // The player needs the script, so it stays hidden until the script shows it.
    expect(story).toMatch(/<button class="play" type="button" hidden>/);
  });
});
