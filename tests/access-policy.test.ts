import test from 'node:test';
import assert from 'node:assert/strict';
import { can, activeStaff } from '../lib/access-policy.ts';
test('unknown and inherited role names fail closed', () => {
  for (const role of ['', 'administrator', '__proto__', 'constructor']) {
    assert.equal(can(role, 'view'), false); assert.equal(can(role, 'manage-requests'), false);
  }
});
test('only active recognized staff can access the workspace', () => {
  for (const status of ['invited', 'disabled', 'revoked', '']) assert.equal(activeStaff({status, role:'owner'}), false);
  assert.equal(activeStaff(null), false);
  assert.equal(activeStaff({status:'active', role:'owner'}), true);
  assert.equal(can('viewer','manage-requests'), false);
  assert.equal(can('scheduler','publish'), false);
  assert.equal(can('practice-admin','publish'), true);
});
