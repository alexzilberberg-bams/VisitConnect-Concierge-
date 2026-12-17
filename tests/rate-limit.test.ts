import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { clientKey, overLimit, clearLimit } from '../lib/server/rate-limit.ts';

// Runs the real SQL against SQLite through a minimal D1-shaped adapter.
function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('CREATE TABLE staff_login_limits (key text PRIMARY KEY NOT NULL, count text NOT NULL, expires_at text NOT NULL)');
  return { prepare: (sql: string) => { let values: unknown[] = []; const stmt = {
    bind: (...v: unknown[]) => { values = v; return stmt; },
    first: async () => (sqlite.prepare(sql).get(...(values as never[])) as never) ?? null,
    all: async () => ({ results: [] }), run: async () => sqlite.prepare(sql).run(...(values as never[])),
  }; return stmt; }, batch: async () => [] } as never;
}

test('a key is allowed up to its limit, then refused until the window passes', async () => {
  const db = fakeD1(), now = Date.parse('2026-11-23T15:00:00Z');
  for (let i = 0; i < 3; i++) assert.equal(await overLimit(db, 'k', 3, 60_000, now), false);
  assert.equal(await overLimit(db, 'k', 3, 60_000, now + 1), true);
  assert.equal(await overLimit(db, 'k', 3, 60_000, now + 59_000), true);
  assert.equal(await overLimit(db, 'k', 3, 60_000, now + 61_000), false, 'a new window starts after expiry');
});

test('keys are independent and can be cleared', async () => {
  const db = fakeD1(), now = Date.now();
  for (let i = 0; i < 3; i++) await overLimit(db, 'a', 2, 60_000, now);
  assert.equal(await overLimit(db, 'a', 2, 60_000, now), true);
  assert.equal(await overLimit(db, 'b', 2, 60_000, now), false);
  await clearLimit(db, 'a');
  assert.equal(await overLimit(db, 'a', 2, 60_000, now), false);
});

test('client keys hash the Cloudflare address and never contain it', () => {
  const request = (ip?: string) => new Request('https://example.test/', { headers: ip ? { 'cf-connecting-ip': ip } : {} });
  const key = clientKey(request('203.0.113.7'), false)!;
  assert.match(key, /^[a-f0-9]{32}$/);
  assert.equal(key, clientKey(request('203.0.113.7'), true));
  assert.notEqual(key, clientKey(request('203.0.113.8'), false));
  assert.equal(clientKey(request('127.0.0.1'), true), null, 'loopback is not limited in development');
  assert.match(clientKey(request('127.0.0.1'), false)!, /^[a-f0-9]{32}$/, 'but is limited in production');
  assert.equal(clientKey(request(), true), null, 'local development without the header is not limited');
  assert.equal(clientKey(request(), false), 'unknown', 'production without the header shares one bucket');
});
