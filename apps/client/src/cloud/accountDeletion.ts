import { CloudError, type CloudAdapter } from './types';

/**
 * Deletes the signed-in account. The server allows that on its own only
 * within ten minutes of signing in; after that it wants the token from a
 * confirmation email. So a refusal sends that email, and the link in it comes
 * back to `/account?confirm=<token>`.
 */
export async function deleteAccount(
  cloud: CloudAdapter,
  confirmToken?: string,
): Promise<'deleted' | 'emailed'> {
  try {
    await cloud.deleteAccount(confirmToken);
    return 'deleted';
  } catch (err) {
    if (!(err instanceof CloudError) || err.code !== 'reauth_required') throw err;
  }
  await cloud.requestAccountDeletion();
  return 'emailed';
}
