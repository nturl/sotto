import { beforeEach, expect, it, vi } from 'vitest';

const saved = vi.hoisted(() => new Map<string, string>());
vi.mock('../platform/persistence', () => ({
  persistence: {
    getItem: async (key: string) => saved.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      saved.set(key, value);
    },
    removeItem: async (key: string) => {
      saved.delete(key);
    },
  },
}));
beforeEach(() => {
  saved.clear();
  vi.resetModules();
});

it('finds an unfinished import again after the app reloads', async () => {
  const before = await import('./pendingImport');
  await before.setPendingImport('job-1');
  vi.resetModules();
  const reopened = await import('./pendingImport');
  expect(await reopened.getPendingImport()).toBe('job-1');
});

it('forgets an import once it is settled, but not a newer one', async () => {
  const { clearPendingImport, getPendingImport, setPendingImport } =
    await import('./pendingImport');
  await setPendingImport('job-2');
  await clearPendingImport('job-1');
  expect(await getPendingImport()).toBe('job-2');
  await clearPendingImport('job-2');
  expect(await getPendingImport()).toBeUndefined();
});
