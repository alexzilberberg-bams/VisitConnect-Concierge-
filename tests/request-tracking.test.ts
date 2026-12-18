import test from 'node:test';
import assert from 'node:assert/strict';
import { closeStats, dueAtFor, dueText, isOverdue, patientView, readOwnerChange, readPatientUpdate, stageOf } from '../lib/request-tracking.ts';

const created = '2026-12-18T12:00:00.000Z';
test('each request type gets a due time from its response hours', () => {
  assert.equal(dueAtFor('refill', created), '2026-12-20T12:00:00.000Z');
  assert.equal(dueAtFor('records', created), '2026-12-23T12:00:00.000Z');
  assert.equal(dueAtFor('unknown', created), '2026-12-19T12:00:00.000Z');
});
test('overdue only while the request is open', () => {
  const r = { action: 'schedule', createdAt: created, status: 'pending' };
  assert.equal(isOverdue(r, new Date('2026-12-19T13:00:00Z')), true);
  assert.equal(isOverdue({ ...r, status: 'completed' }, new Date('2026-12-19T13:00:00Z')), false);
  assert.match(dueText(r, new Date('2026-12-19T13:00:00Z')), /^Overdue by 1 h/);
  assert.match(dueText(r, new Date('2026-12-18T13:00:00Z')), /^Due in 23 h/);
  assert.equal(dueText({ ...r, status: 'completed', completedAt: '2026-12-18T20:00:00Z' }), 'Closed on time');
});
test('patient view leaves out staff notes and shows only the owner first name', () => {
  const v = patientView({ action: 'refill', status: 'in-review', createdAt: created, assignee: 'Clinical team', owner: { id: 's1', name: 'Maria Lopez', at: created }, patientUpdate: { text: 'Sent to Dr. Marsh', at: created, by: 'Maria Lopez' }, staffNotes: [{ text: 'secret' }] } as any);
  assert.equal(v.stage, 'in-progress');
  assert.equal(v.ownerFirstName, 'Maria');
  assert.deepEqual(v.update, { text: 'Sent to Dr. Marsh', at: created });
  assert.equal(JSON.stringify(v).includes('secret'), false);
  assert.equal(stageOf({ status: 'completed' }), 'done');
});
test('owner and update input checks', () => {
  assert.equal(readOwnerChange('me'), 'me');
  assert.equal(readOwnerChange('someone'), null);
  assert.equal(readPatientUpdate('  Faxed   to pharmacy '), 'Faxed to pharmacy');
  assert.equal(readPatientUpdate('x'.repeat(281)), null);
  assert.equal(readPatientUpdate(5), null);
});
test('close stats', () => {
  const s = closeStats([
    { action: 'schedule', status: 'completed', createdAt: created, completedAt: '2026-12-18T18:00:00Z', assignee: 'x' },
    { action: 'schedule', status: 'completed', createdAt: created, completedAt: '2026-12-20T12:00:00Z', assignee: 'x' },
    { action: 'refill', status: 'pending', createdAt: created, assignee: 'x', owner: { id: 'a', name: 'A', at: created } },
    { action: 'schedule', status: 'pending', createdAt: created, assignee: 'x' },
  ], new Date('2026-12-19T13:00:00Z'));
  assert.equal(s.closed, 2);
  assert.equal(s.averageHoursToClose, 27);
  assert.equal(s.closedOnTimePercent, 50);
  assert.equal(s.overdue, 1);
  assert.equal(s.unowned, 1);
});
