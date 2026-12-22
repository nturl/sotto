import { expect, it } from 'vitest';
import { contentLocales } from '@sotto/core';
import { CONTENT_LANGUAGES } from './languages';

it('offers only languages a book can be in', () => {
  const codes = CONTENT_LANGUAGES.map((option) => option.code);
  expect(codes.filter((code) => !contentLocales().includes(code))).toEqual([]);
  expect(codes).toEqual(expect.arrayContaining(['fr-FR', 'zh-CN', 'zh-TW']));
});
