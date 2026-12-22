import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLanguage } from '@sotto/core';
import { GLOSS_LOCALES } from '../../src/gloss-fill.ts';
import { generateCoverSvg } from '../../src/covers.ts';
import { CACHE_DIR, chapterFileName } from '../../src/paths.ts';
import { importBook, narrateChapter } from '../../src/import/pipeline.ts';
import { validatePackDir } from '../../src/validate.ts';
import { buildWavFile } from '../../src/wav.ts';
import type { ImportProgress } from '../../src/import/types.ts';

/** A fake OpenAI-compatible /chat/completions endpoint good enough for
 * both gloss-fill.ts's fillGlossesBatch and translate-sentences.ts's
 * translateSentencesBatch — it inspects the user message to tell the two
 * call shapes apart and fabricates a plausible JSON reply for whichever
 * one it sees. */
function fakeLlmFetch(): typeof fetch {
  return vi.fn(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = String(input);
    if (!url.endsWith('/chat/completions')) {
      throw new Error(`unexpected fetch in test: ${url}`);
    }
    const body = JSON.parse(String(init?.body)) as {
      messages: { role: string; content: string }[];
    };
    const userMessage = body.messages.find((m) => m.role === 'user')?.content ?? '';

    if (userMessage.startsWith('Words:')) {
      const words = [...userMessage.matchAll(/- "([^"]+)"/g)].map((m) => m[1] as string);
      const reply: Record<string, Record<string, string>> = {};
      for (const word of words) {
        const entry: Record<string, string> = {};
        for (const locale of GLOSS_LOCALES) entry[locale] = `${word}-${locale}`;
        reply[word] = entry;
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (userMessage.startsWith('Sentences:')) {
      const keys = [...userMessage.matchAll(/- "([^"]+)":/g)].map((m) => m[1] as string);
      const reply: Record<string, string> = {};
      for (const key of keys) reply[key] = `translated-${key}`;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    throw new Error(`unrecognized LLM request in test: ${userMessage.slice(0, 80)}`);
  }) as unknown as typeof fetch;
}

describe('importBook', () => {
  let originalFetch: typeof fetch;

  beforeEach(() => {
    originalFetch = global.fetch;
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('parses, glosses, and translates a plain-text book with narrate: "none"', async () => {
    global.fetch = fakeLlmFetch();
    const events: ImportProgress[] = [];
    const source = {
      bytes: new TextEncoder().encode(
        'Le petit chat dort. Il rêve de poissons.\n\nLe lendemain, il joue dans le jardin.',
      ),
      filename: 'histoire.txt',
    };

    const result = await importBook(source, {
      contentLocale: 'fr-FR',
      llm: { baseUrl: 'http://llm.test/v1', model: 'test-model' },
      narrate: 'none',
      onProgress: (e) => events.push(e),
    });

    expect(result.book.bookId).toMatch(/^private-[0-9a-f]{8}$/);
    expect(result.book.contentLocale).toBe('fr-FR');
    expect(result.book.private).toBe(true);
    expect(result.book.license.spdx).toBe('private');
    expect(result.chapters.length).toBeGreaterThan(0);
    expect(result.audio.size).toBe(0);

    // Every word token got a gloss for every GLOSS_LOCALES entry.
    const firstSentence = result.chapters[0]?.blocks[0]?.sentences[0];
    expect(firstSentence).toBeDefined();
    const wordToken = firstSentence?.tokens.find((t) => t.isWord);
    expect(wordToken?.glosses).toBeDefined();
    for (const locale of GLOSS_LOCALES) {
      expect(wordToken?.glosses?.[locale]).toBeTruthy();
    }

    // Every sentence has a translation for every GLOSS_LOCALES entry
    // (the own-language one via the identity shortcut, the rest via the
    // fake LLM).
    for (const locale of GLOSS_LOCALES) {
      expect(firstSentence?.translations[locale]).toBeTruthy();
    }
    expect(firstSentence?.translations.fr).toBe(firstSentence?.text);

    expect(events.some((e) => e.stage === 'parsing')).toBe(true);
    expect(events.some((e) => e.stage === 'detecting')).toBe(true);
    expect(events.some((e) => e.stage === 'glossing')).toBe(true);
    expect(events.some((e) => e.stage === 'translating')).toBe(true);
  });

  const plain = {
    llm: { baseUrl: 'http://llm.test/v1', model: 'test-model' },
    narrate: 'none' as const,
  };

  it('splits Chinese, which has no spaces, into words the reader can tap', async () => {
    global.fetch = fakeLlmFetch();
    const result = await importBook(
      {
        bytes: new TextEncoder().encode('我喜欢学习中文。《Harry Potter》很好看！'),
        filename: 'a.txt',
      },
      { ...plain, contentLocale: 'zh-CN' },
    );
    const sentences = result.chapters[0]!.blocks.flatMap((b) => b.sentences);
    expect(sentences.map((s) => s.text)).toEqual(['我喜欢学习中文。', '《Harry Potter》很好看！']);
    const words = sentences.map((s) => s.tokens.filter((t) => t.isWord).map((t) => t.text));
    expect(words[0]).toEqual(['我', '喜欢', '学习', '中文']);
    expect(words[1]!.slice(0, 2)).toEqual(['Harry', 'Potter']);
    expect(sentences[0]!.tokens.find((t) => t.text === '喜欢')?.glosses?.en).toBe('喜欢-en');
  });

  /** `fakeLlmFetch` that leaves one item out of the first reply containing it. */
  function forgetfulLlmFetch(item: string): typeof fetch {
    const llm = fakeLlmFetch();
    const forgot = new Set<string>();
    return (async (input: string, init?: RequestInit) => {
      const body = String(init?.body);
      const res = await llm(input, init);
      const reply = (await res.json()) as { choices: { message: { content: string } }[] };
      const content = JSON.parse(reply.choices[0]!.message.content) as Record<string, unknown>;
      const system = body.slice(0, body.indexOf('"role":"user"'));
      if (item in content && !forgot.has(system.slice(0, 400))) {
        forgot.add(system.slice(0, 400));
        delete content[item];
      }
      return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });
    }) as unknown as typeof fetch;
  }

  it('asks again for a word or a sentence the model left out', async () => {
    const source = {
      bytes: new TextEncoder().encode('Le petit chat dort. Il rêve de poissons.'),
      filename: 'chat.txt',
    };
    global.fetch = forgetfulLlmFetch('chat');
    let result = await importBook(source, { ...plain, contentLocale: 'fr-FR' });
    let sentences = result.chapters[0]!.blocks.flatMap((b) => b.sentences);
    expect(sentences[0]!.tokens.find((t) => t.text === 'chat')?.glosses?.en).toBe('chat-en');

    // An entry with some languages missing is not an answer either.
    const llm = fakeLlmFetch();
    let first = true;
    global.fetch = (async (input: string, init?: RequestInit) => {
      const res = await llm(input, init);
      const reply = (await res.json()) as { choices: { message: { content: string } }[] };
      const content = JSON.parse(reply.choices[0]!.message.content) as Record<string, unknown>;
      if (first && 'chat' in content) content.chat = { fr: 'chat' };
      first = false;
      return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });
    }) as unknown as typeof fetch;
    result = await importBook(source, { ...plain, contentLocale: 'fr-FR' });
    sentences = result.chapters[0]!.blocks.flatMap((b) => b.sentences);
    expect(sentences[0]!.tokens.find((t) => t.text === 'chat')?.glosses?.en).toBe('chat-en');

    global.fetch = forgetfulLlmFetch('0.0.1');
    result = await importBook(source, { ...plain, contentLocale: 'fr-FR' });
    sentences = result.chapters[0]!.blocks.flatMap((b) => b.sentences);
    expect(sentences[1]!.translations.en).toBeTruthy();
  });

  it("never prints a private book's text when the model keeps failing", async () => {
    const secret = `secret${randomUUID().slice(0, 8)}`;
    global.fetch = (async () =>
      Response.json({ choices: [{ message: { content: `${secret} is not JSON` } }] })) as never;
    const print = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(
        importBook(
          { bytes: new TextEncoder().encode(`Bonjour ${secret}.`), filename: 'a.txt' },
          { ...plain, contentLocale: 'fr-FR' },
        ),
      ).rejects.toThrow();
      expect(JSON.stringify(print.mock.calls)).not.toContain(secret);
    } finally {
      print.mockRestore();
    }
  });

  /** `fakeLlmFetch` plus the two speech services; `failSpeech` makes the TTS
   * service refuse any sentence containing it. */
  function fakeNarrationFetch(failSpeech?: string): typeof fetch {
    const llm = fakeLlmFetch();
    return (async (input: string, init?: RequestInit) => {
      if (input.endsWith('/audio/transcriptions')) return Response.json({ segments: [] });
      if (!input.endsWith('/audio/speech')) return llm(input, init);
      if (failSpeech && String(init?.body).includes(failSpeech)) {
        return new Response('busy', { status: 500 });
      }
      return new Response(new Uint8Array(buildWavFile(Buffer.alloc(4800), 24000, 1, 16)));
    }) as unknown as typeof fetch;
  }

  const narrated = {
    contentLocale: 'fr-FR',
    llm: { baseUrl: 'http://llm.test/v1', model: 'test-model' },
    tts: { baseUrl: 'http://tts.test/v1' },
    stt: { baseUrl: 'http://stt.test/v1' },
    narrate: 'first' as const,
  };

  it('keeps the book, without audio, when a sentence cannot be narrated', async () => {
    const id = randomUUID();
    global.fetch = fakeNarrationFetch(`Panne ${id}`);
    const result = await importBook(
      {
        bytes: new TextEncoder().encode(`Bonjour ${id}. Panne ${id}.`),
        filename: 'panne.txt',
      },
      narrated,
    );

    expect(result.audio.size).toBe(0);
    expect(result.book.chapters[0]!.audio).toBeFalsy();
    const tokens = result.chapters[0]!.blocks.flatMap((b) => b.sentences.flatMap((s) => s.tokens));
    expect(tokens.length).toBeGreaterThan(0);
    // No timings from the sentence that did work: there is no audio to match.
    expect(tokens.filter((t) => t.startMs != null)).toEqual([]);

    // Asking again can fail too, and the server logs why: not with the text.
    await expect(narrateChapter(result, 0, narrated)).rejects.toThrow(
      /^[^"]*request failed \(\d+\)$/,
    );

    // The reader asks again for a chapter with no audio.
    global.fetch = fakeNarrationFetch();
    await expect(narrateChapter(result, 0, narrated)).resolves.toBe(true);
    expect(result.book.chapters[0]!.audio).toMatch(/^audio\/01\./);
    expect(result.audio.size).toBe(1);
  });

  it('leaves nothing from a private book in the shared narration cache', async () => {
    const files = () => (existsSync(CACHE_DIR) ? readdirSync(CACHE_DIR).sort() : []);
    const before = files();
    global.fetch = fakeNarrationFetch();
    const result = await importBook(
      { bytes: new TextEncoder().encode(`Secret ${randomUUID()}.`), filename: 'secret.txt' },
      narrated,
    );
    expect(result.audio.size).toBe(1);
    expect(files()).toEqual(before);
  });

  it('produces a pack the existing validator accepts with no errors', async () => {
    global.fetch = fakeLlmFetch();
    const source = {
      bytes: new TextEncoder().encode('Le petit chat dort. Il rêve de poissons.'),
      filename: 'petit.txt',
    };
    const result = await importBook(source, {
      contentLocale: 'fr-FR',
      llm: { baseUrl: 'http://llm.test/v1', model: 'test-model' },
      narrate: 'none',
    });

    const dir = mkdtempSync(path.join(tmpdir(), 'sotto-import-validate-'));
    try {
      const localeDir = path.join(dir, 'fr-FR');
      const bookDir = path.join(localeDir, 'books', result.book.bookId);
      mkdirSync(path.join(bookDir, 'chapters'), { recursive: true });
      writeFileSync(
        path.join(localeDir, 'pack.json'),
        JSON.stringify(
          {
            schemaVersion: 1,
            locale: 'fr-FR',
            language: getLanguage('fr-FR'),
            books: [],
            generatedAt: new Date().toISOString(),
          },
          null,
          2,
        ),
        'utf8',
      );
      writeFileSync(path.join(bookDir, 'book.json'), JSON.stringify(result.book, null, 2), 'utf8');
      for (const chapter of result.chapters) {
        writeFileSync(
          path.join(bookDir, 'chapters', chapterFileName(chapter.order)),
          JSON.stringify(chapter, null, 2),
          'utf8',
        );
      }
      writeFileSync(
        path.join(bookDir, 'attribution.json'),
        JSON.stringify(result.attribution, null, 2),
        'utf8',
      );
      writeFileSync(
        path.join(bookDir, 'cover.svg'),
        generateCoverSvg({
          bookId: result.book.bookId,
          title: result.book.title,
          author: result.book.author,
          category: 'daily',
        }),
        'utf8',
      );
      expect(existsSync(path.join(bookDir, 'book.json'))).toBe(true);

      const issues = validatePackDir(localeDir);
      const errors = issues.filter((i) => (i.severity ?? 'error') === 'error');
      expect(errors).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
