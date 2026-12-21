import { expect, it } from 'vitest';
import { deleteAccount } from './accountDeletion';
import { HttpCloudAdapter } from './http';

/** The hosted server's rule: a sign-in older than ten minutes needs the token
 * from the confirmation email. */
function serverFor(validToken: string, status = 403) {
  const requests: string[] = [];
  const cloud = new HttpCloudAdapter('https://cloud.sotto.dev', {
    fetch: (async (url: string, init: RequestInit) => {
      const token = init.body
        ? (JSON.parse(String(init.body)) as { confirmToken?: string }).confirmToken
        : undefined;
      requests.push(`${init.method} ${new URL(url).pathname}${token ? ` ${token}` : ''}`);
      if (init.method === 'POST') return Response.json({});
      if (token === validToken) return new Response(null, { status: 204 });
      return Response.json(
        { error: status === 403 ? 'reauth_required' : 'internal', message: 'no' },
        { status },
      );
    }) as unknown as typeof fetch,
    tokenStore: { get: async () => null, set: async () => {} },
  });
  return { cloud, requests };
}

it('emails a confirmation link when the sign-in is too old to delete on its own', async () => {
  const { cloud, requests } = serverFor('tok');
  await expect(deleteAccount(cloud)).resolves.toBe('emailed');
  expect(requests).toEqual(['DELETE /account', 'POST /account/delete/request']);
});

it('deletes with the token from that link', async () => {
  const { cloud, requests } = serverFor('tok');
  await expect(deleteAccount(cloud, 'tok')).resolves.toBe('deleted');
  expect(requests).toEqual(['DELETE /account tok']);
});

it('reports any other failure without sending an email', async () => {
  const { cloud, requests } = serverFor('tok', 500);
  await expect(deleteAccount(cloud)).rejects.toMatchObject({ status: 500 });
  expect(requests).toEqual(['DELETE /account']);
});
