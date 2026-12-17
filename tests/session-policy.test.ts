import test from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_MS, TOUCH_INTERVAL_MS, SESSION_MAX_MS, idleCutoff, touchBefore, isIdle } from '../lib/session-policy.ts';

const now = Date.parse('2026-11-23T15:00:00.000Z');

test('sessions idle for 15 minutes or longer are rejected, recent ones are kept', () => {
  assert.equal(IDLE_MS, 15 * 60_000);
  assert.equal(isIdle(new Date(now - 14 * 60_000).toISOString(), now), false);
  assert.equal(isIdle(new Date(now - IDLE_MS).toISOString(), now), true);
  assert.equal(isIdle(new Date(now - 60 * 60_000).toISOString(), now), true);
});

test('sessions without a last-seen time are treated as idle', () => {
  assert.equal(isIdle(null, now), true);
  assert.equal(isIdle(undefined, now), true);
  assert.equal(isIdle('', now), true);
});

test('cutoffs are ISO strings that compare correctly against stored timestamps', () => {
  assert.equal(idleCutoff(now), '2026-11-23T14:45:00.000Z');
  assert.equal(touchBefore(now), new Date(now - TOUCH_INTERVAL_MS).toISOString());
  assert.ok('2026-11-23T14:50:00.000Z' > idleCutoff(now));
  assert.ok('2026-11-23T14:40:00.000Z' < idleCutoff(now));
  assert.ok(IDLE_MS < SESSION_MAX_MS);
});
