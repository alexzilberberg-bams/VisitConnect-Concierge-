import test from 'node:test';
import assert from 'node:assert/strict';
import { heldSlotKeys, HELD_BATCH } from '../lib/held-slots.ts';

// A fake D1 that, like the real one, refuses more than 100 bound values in one query.
function fakeDb(held: Set<string>) {
  const queries: number[] = [];
  return { queries, db: { prepare: () => ({ bind: (...values: unknown[]) => ({ all: async <T,>() => {
    if (values.length > 100) throw new Error('D1_ERROR: too many SQL variables');
    queries.push(values.length);
    return { results: values.filter(v => held.has(String(v))).map(v => ({ key: String(v) })) as T[] };
  } }) }) } };
}
test('held slots are looked up in batches that stay under the D1 variable limit', async () => {
  const keys = Array.from({ length: 250 }, (_, i) => `t|slot-${i}`);
  const { db, queries } = fakeDb(new Set(['t|slot-3', 't|slot-120', 't|slot-249']));
  const taken = await heldSlotKeys(db, keys);
  assert.deepEqual([...taken].sort(), ['t|slot-120', 't|slot-249', 't|slot-3']);
  assert.ok(queries.every(n => n <= HELD_BATCH));
  assert.equal(queries.length, 3);
});
test('no slots means no query', async () => {
  const { db, queries } = fakeDb(new Set());
  assert.equal((await heldSlotKeys(db, [])).size, 0);
  assert.equal(queries.length, 0);
});
