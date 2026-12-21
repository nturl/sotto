/**
 * The import this device is still waiting for. The job runs on the server and
 * the progress screen's URL was the only thing that knew it, so leaving that
 * screen lost the finished book. The import screen offers this one again.
 */
import { persistence } from '../platform/persistence';

const PENDING_IMPORT_KEY = 'sotto.import.pending';

export async function setPendingImport(jobId: string): Promise<void> {
  await persistence.setItem(PENDING_IMPORT_KEY, jobId);
}

export async function getPendingImport(): Promise<string | undefined> {
  return (await persistence.getItem(PENDING_IMPORT_KEY)) ?? undefined;
}

/** Call once `jobId` is on this device, or has failed for good. */
export async function clearPendingImport(jobId: string): Promise<void> {
  if ((await getPendingImport()) === jobId) await persistence.removeItem(PENDING_IMPORT_KEY);
}
