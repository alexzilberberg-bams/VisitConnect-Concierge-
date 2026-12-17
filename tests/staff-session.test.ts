import test from 'node:test';
import assert from 'node:assert/strict';
import { requestGeneration } from '../lib/request-generation.ts';
import { removeSavedDraft } from '../lib/note-drafts.ts';

test('a delayed staff success cannot restore data after a newer denied load', async () => {
  const gate = requestGeneration();
  let queue = ['previous'];
  let busy = true;
  let resolve!: () => void;
  const old = gate.begin();
  const pending = new Promise<void>(r => { resolve = r; }).then(() => {
    if (old()) queue = ['stale'];
  }).finally(() => { if (old()) busy = false; });
  const current = gate.begin();
  if (current()) queue = [];
  resolve();
  await pending;
  assert.deepEqual(queue, []);
  assert.equal(busy, true, 'the old finally must not finish the newer operation');
  assert.equal(current(), true);
  gate.invalidate();
  assert.equal(current(), false, 'unmount invalidates the pending operation');
});

test('saving one request preserves other drafts and edits made after submission', () => {
  const drafts = { first: { text: 'First note', id: 'one' }, second: { text: 'Second note', id: 'two' } };
  assert.deepEqual(removeSavedDraft(drafts, 'first', 'one'), { second: drafts.second });
  assert.equal(removeSavedDraft(drafts, 'first', 'older-id'), drafts);
  assert.equal(drafts.first.text, 'First note');
});
