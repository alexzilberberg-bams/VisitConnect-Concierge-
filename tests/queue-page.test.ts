import test from 'node:test';
import assert from 'node:assert/strict';
import { queuePage } from '../lib/queue-page.ts';
test('queue pagination bounds its size and validates cursor fields', () => {
  const url = new URL('https://demo.example/api/demo?view=staff');
  assert.deepEqual(queuePage(url), { limit: 100, cursor: null });
  for (const limit of ['0', '-1', '101', '1.5', 'abc', '']) {
    url.searchParams.set('limit', limit);
    assert.throws(() => queuePage(url));
  }
  url.searchParams.set('limit', '2');
  const cursor = { createdAt: '2026-09-13T00:00:00.000Z', id: 'thin-1234567890123456' };
  url.searchParams.set('cursor', JSON.stringify(cursor));
  assert.deepEqual(queuePage(url), { limit: 2, cursor });
  for (const value of ['null', '[]', '{}', '{', JSON.stringify({ ...cursor, id: "' OR 1=1" }), JSON.stringify({ ...cursor, createdAt: 'yesterday' })]) {
    url.searchParams.set('cursor', value);
    assert.throws(() => queuePage(url));
  }
});
