import test from 'node:test';
import assert from 'node:assert/strict';
import { applySavedRequest, matchesQueueSearch } from '../lib/staff-queue.ts';
import type { Handoff } from '../lib/demo.ts';
import { t } from '../lib/i18n.ts';
import { languages } from '../lib/demo.ts';

test('staff search matches displayed request labels in every supported language', () => {
  for (const language of languages) {
    const row = { id: 'demo-reference', name: 'José García', assignee: 'Front desk', action: 'frontdesk', language } as Handoff;
    assert.ok(matchesQueueSearch(row, t(language, 'frontdesk')));
    assert.ok(matchesQueueSearch(row, ' JOSE   garcia '));
    assert.ok(matchesQueueSearch(row, 'garcia front'));
    assert.ok(matchesQueueSearch(row, 'demo-reference'));
    assert.ok(matchesQueueSearch(row, ''));
    assert.equal(matchesQueueSearch(row, 'garcia records'), false);
  }
});
test('staff search preserves Cyrillic names without changing saved patient data', () => {
  const row = { id: 'demo-2', name: 'Мария Иванова', assignee: 'Clinical team', action: 'refill', language: 'ru' } as Handoff;
  assert.ok(matchesQueueSearch(row, 'ИВАНОВА мария'));
  assert.equal(row.name, 'Мария Иванова');
});

test('saving an older row preserves every loaded page and the cursor', () => {
  const requests = Array.from({ length: 150 }, (_, i) => ({ id: `request-${i}`, status: 'pending' } as Handoff));
  const queue = { requests, audit: [{ id: 'old-audit' }], nextCursor: 'older-page' };
  const updated = { ...requests[125], status: 'in-review' };
  const counts = { total: 175, pending: 149, inReview: 1 };
  const next = applySavedRequest({ ...queue, counts: { total: 175, pending: 150, inReview: 0 } }, { request: updated, audit: [{ id: 'new-audit' }], counts });
  assert.deepEqual(next.counts, counts);
  assert.equal(next.requests.length, 150);
  assert.equal(next.nextCursor, queue.nextCursor);
  assert.equal(next.requests[125], updated);
  assert.equal(next.requests[0], queue.requests[0]);
  assert.equal(queue.requests[125].status, 'pending');
  assert.equal(next.audit[0].id, 'new-audit');
});
