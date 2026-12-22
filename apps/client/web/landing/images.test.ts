import { existsSync, readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Everything the landing draws is a file under public/landing/, which the Expo export
 * copies to dist/landing/. Inlined as base64 it once put 209 KB in every request (2026-09-21).
 */
describe('the landing page media', () => {
  const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');

  it('leaves no image inlined in the document', () => {
    expect(html).not.toContain('data:image/');
  });

  it('ships every /landing/ file it asks for', () => {
    const asked = [...new Set(html.match(/\/landing\/[\w./-]+\.(webp|woff2|jpg|mp4|vtt)/g))];
    expect(asked).toEqual(
      expect.arrayContaining([
        '/landing/day.webp',
        '/landing/night.webp',
        '/landing/explainer.mp4',
      ]),
    );
    for (const path of asked) {
      expect(existsSync(new URL(`../../public${path}`, import.meta.url)), path).toBe(true);
    }
  });

  it('loads the covers lazily, at their intrinsic size', () => {
    expect(html).toContain('<img loading="lazy" alt="" width="1024" height="1536" />');
  });
});
