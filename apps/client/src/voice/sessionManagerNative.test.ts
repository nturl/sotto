import { expect, it, vi } from 'vitest';

vi.mock('../state/store', () => ({ useSottoStore: {} }));
vi.mock('../platform/audio-adapter', () => ({ createAudioAdapter: () => ({}) }));

it('loads on iOS and Android, where `window` exists but has no events', async () => {
  vi.stubGlobal('window', {});
  await expect(import('./sessionManager')).resolves.toBeDefined();
});
