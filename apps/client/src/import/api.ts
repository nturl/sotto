/**
 * Client for apps/server's `/import` routes (planning/LEDGER.md
 * "R3-I Importer"): mirrors state/contentApi.ts's `serverUrl()` pattern.
 */
import { getCloudAdapter } from '../cloud/provider';
import { serverUrl } from '../state/contentApi';
import type { PickedFile } from './pickFile';
import type { BookLevel } from '../ui/dev/fixtures';

function importResource(path: string, init?: RequestInit): Promise<Response> {
  const cloud = getCloudAdapter();
  return cloud.enabled && cloud.importResource
    ? cloud.importResource(path, init)
    : fetch(`${serverUrl()}/import/${path}`, init);
}

export interface StartImportOptions {
  locale: string;
  narrate: 'none' | 'first' | 'all';
  level?: BookLevel;
}

export interface StartImportResult {
  jobId?: string;
  error?: string;
  message?: string;
}

export async function startImportJob(
  file: PickedFile,
  opts: StartImportOptions,
): Promise<StartImportResult> {
  const form = new FormData();
  form.append('locale', opts.locale);
  form.append('narrate', opts.narrate);
  if (opts.level) form.append('level', opts.level);
  // Cast: TS's DOM lib types BlobPart as ArrayBufferView<ArrayBuffer>, but
  // Uint8Array is generic over ArrayBufferLike (can back a SharedArrayBuffer)
  // as of recent @types/node — a plain Uint8Array from file bytes always
  // has a real ArrayBuffer at runtime, so this is a type-system mismatch,
  // not a real behavior difference.
  const blob = new Blob([file.bytes as unknown as BlobPart]);
  form.append('file', blob, file.filename);

  const res = await fetch(`${serverUrl()}/import`, { method: 'POST', body: form });
  const body = (await res.json().catch(() => ({}))) as StartImportResult;
  if (!res.ok) return { error: body.error ?? `http_${res.status}`, message: body.message };
  return body;
}

export interface ImportJobEvent {
  stage: 'parsing' | 'detecting' | 'glossing' | 'translating' | 'narrating' | 'done';
  chapter?: number;
  totalChapters?: number;
  done: number;
  total: number;
  /** `unreachable`: we stopped asking. The import itself may well be fine. */
  status?: 'running' | 'done' | 'error' | 'failed' | 'cancelled' | 'unreachable';
  error?: string;
}

const POLL_MS = 1500;
/** About three minutes of nothing but failures: longer than a deploy. */
const MAX_POLL_FAILURES = 120;

/** Subscribes to a job's SSE progress stream (web: native EventSource).
 * Returns an unsubscribe function. On a platform without EventSource
 * (some native RN environments), falls back to short-interval polling of
 * the result endpoint so the progress screen still eventually resolves,
 * just without per-stage granularity. */
export function subscribeImportEvents(
  jobId: string,
  onEvent: (event: ImportJobEvent) => void,
): () => void {
  const EventSourceCtor = (globalThis as { EventSource?: typeof EventSource }).EventSource;
  if (EventSourceCtor && !getCloudAdapter().enabled) {
    const source = new EventSourceCtor(`${serverUrl()}/import/${jobId}/events`);
    source.onmessage = (message) => {
      try {
        onEvent(JSON.parse(message.data) as ImportJobEvent);
      } catch {
        // malformed event — ignore, the stream continues
      }
    };
    return () => source.close();
  }

  let cancelled = false;
  let failures = 0;
  const poll = async (): Promise<void> => {
    if (cancelled) return;
    const res = await importResource(`${jobId}/result`).catch(() => undefined);
    if (cancelled) return;
    if (res?.status === 200) {
      onEvent({ stage: 'done', status: 'done', done: 1, total: 1 });
      return;
    }
    // The server's two verdicts on a job: it failed, or there is none.
    if (res?.status === 422 || res?.status === 404) {
      onEvent({ stage: 'done', status: 'failed', done: 0, total: 1 });
      return;
    }
    failures = res?.status === 202 ? 0 : failures + 1;
    if (failures >= MAX_POLL_FAILURES || res?.status === 401) {
      onEvent({ stage: 'done', status: 'unreachable', done: 0, total: 1 });
      return;
    }
    setTimeout(() => void poll(), POLL_MS);
  };
  void poll();
  return () => {
    cancelled = true;
  };
}

export interface ImportJobResult {
  book: unknown;
  chapters: unknown[];
}

export async function fetchImportResult(jobId: string): Promise<ImportJobResult | null> {
  const res = await importResource(`${jobId}/result`);
  if (!res.ok) return null;
  return (await res.json()) as ImportJobResult;
}

export async function fetchImportAudio(jobId: string, file: string): Promise<Uint8Array | null> {
  const res = await importResource(`${jobId}/audio/${file}`);
  if (!res.ok) return null;
  return new Uint8Array(await res.arrayBuffer());
}

/** True when the server has audio for the chapter, whether it made it just now
 * or this device failed to download it earlier. */
export async function requestLazyNarration(jobId: string, chapterIndex: number): Promise<boolean> {
  const res = await importResource(`${jobId}/narrate/${chapterIndex}`, {
    method: 'POST',
  });
  if (!res.ok) return false;
  const body = (await res.json().catch(() => ({}))) as {
    narrated?: boolean;
    chapter?: { audio?: string | null };
  };
  return Boolean(body.narrated || body.chapter?.audio);
}
