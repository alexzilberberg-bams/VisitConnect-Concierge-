import test from 'node:test';
import assert from 'node:assert/strict';
import { identityFromRequest, findActiveStaff, type StaffMember } from '../lib/staff-identity.ts';
import { can } from '../lib/access-policy.ts';

const request = (extra = {}) => new Request('https://demo.example.invalid/api/demo', { headers: {
  'oai-authenticated-user-email': ' Staff@Example.Invalid ',
  'oai-authenticated-user-full-name': encodeURIComponent('José Demo'),
  'oai-authenticated-user-full-name-encoding': 'percent-encoded-utf-8',
  'BAMS_TRUSTED_IDENTITY_PROXY': 'verified', ...extra,
} });
const identity = identityFromRequest(request(), 'verified');
const member = { id: 'fictional-staff', tenantId: 'practice-a', name: 'José Demo', email: 'staff@example.invalid', role: 'viewer', status: 'active', createdAt: '', updatedAt: '' } satisfies StaffMember;
function store(row: unknown) {
  return { prepare(query: string) {
    assert.ok(query.startsWith('SELECT '), 'Identity lookup must never create or activate a member');
    assert.ok(query.includes('tenant_id = ? AND lower(email) = ?'));
    return { bind(...values: unknown[]) {
      assert.deepEqual(values, ['practice-a', 'staff@example.invalid']);
      return { async first<T>() { return row as T | null; } };
    } };
  } };
}

test('request headers cannot substitute for the server proxy attestation', async () => {
  for (const binding of [undefined, null, true, 'true', 'VERIFIED', {}]) {
    const denied = identityFromRequest(request(), binding);
    assert.equal(denied.authenticated, false);
    assert.equal(denied.email, '');
    assert.equal(await findActiveStaff({ prepare() { throw new Error('must not query'); } }, 'practice-a', denied), null);
  }
});

test('trusted identity normalizes email and safely handles encoded names', () => {
  assert.equal(identity.email, 'staff@example.invalid');
  assert.equal(identity.name, 'José Demo');
  assert.equal(identityFromRequest(request({ 'oai-authenticated-user-full-name': '%not-utf8' }), 'verified').name, 'staff');
  assert.equal(identityFromRequest(new Request('https://demo.example.invalid'), 'verified').authenticated, false);
});

test('unknown, invited, inactive and invalid-role identities never acquire staff access', async () => {
  for (const row of [null, { ...member, status: 'invited' }, { ...member, status: 'disabled' }, { ...member, role: 'superadmin' }, { ...member, role: 'constructor' }]) {
    assert.equal(await findActiveStaff(store(row), 'practice-a', identity), null);
  }
});

test('explicit active membership keeps its role instead of becoming an owner', async () => {
  for (const role of ['owner', 'practice-admin', 'scheduler', 'eligibility', 'clinical-triage', 'viewer'] as const) {
    const resolved = await findActiveStaff(store({ ...member, role }), 'practice-a', identity);
    assert.equal(resolved?.role, role);
    assert.equal(can(resolved!.role, 'publish'), ['owner', 'practice-admin'].includes(role));
    assert.equal(can(resolved!.role, 'manage-requests'), role !== 'viewer');
  }
});
