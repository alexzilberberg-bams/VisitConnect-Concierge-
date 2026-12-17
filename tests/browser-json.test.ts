import test from 'node:test';
import assert from 'node:assert/strict';
import { browserJson } from '../lib/browser-json.ts';

test('a stalled connection times out and retries retain the original request body', async () => {
  const bodies: unknown[] = [];
  let attempts = 0;
  const fetcher = (async (_url, init) => {
    bodies.push(init?.body);
    if (++attempts === 1) return await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    return Response.json({ requestId: 'same-request' });
  }) as typeof fetch;
  const init = { method: 'POST', body: JSON.stringify({ idempotencyKey: 'stable-request-key' }) };
  await assert.rejects(browserJson('/api/demo', init, 20, fetcher), /requestTimeout/);
  assert.deepEqual(await browserJson('/api/demo', init, 1000, fetcher), { requestId: 'same-request' });
  assert.equal(bodies[0], bodies[1]);
});

test('the deadline covers stalled response bodies as well as headers', async () => {
  const fetcher = (async (_url, init) => ({
    ok: true,
    json: () => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }),
  })) as typeof fetch;
  await assert.rejects(browserJson('/api/demo', {}, 20, fetcher), /requestTimeout/);
});

test('gateway denials preserve HTTP status and validation errors preserve their codes', async () => {
  for (const status of [401, 403]) {
    await assert.rejects(browserJson('/api/demo', {}, 1000, async () => new Response('Denied', { status })), error => (error as { status: number }).status === status);
  }
  await assert.rejects(browserJson('/api/demo', {}, 1000, async () => Response.json({ errors: ['consentError'] }, { status: 422 })), /consentError/);
  await assert.rejects(browserJson('/api/demo', {}, 1000, async () => new Response('Broken JSON')), /networkError/);
});
