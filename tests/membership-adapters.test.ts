import test from 'node:test';
import assert from 'node:assert/strict';
import { checkMembership, hintConfigured, hintMembershipAdapter, vcBillingMembershipAdapter, HINT_SANDBOX } from '../lib/membership-adapters.ts';
import type { MembershipRecord } from '../lib/membership-billing.ts';

const who = { name: 'Jordan Fictional', dob: '1980-02-02', phone: '(561) 555-0142' };
const record = (patch: Partial<MembershipRecord> = {}): MembershipRecord => ({ id: 'mem-1', requestId: null, memberName: 'Jordan Fictional', memberDob: '1980-02-02', memberPhone: '5615550142', planId: 'individual', planName: 'Individual', interval: 'month', amountCents: 20000, status: 'active', provider: 'demo', providerRef: null, currentPeriodEnd: '2027-01-17T12:00:00.000Z', cancelAtPeriodEnd: false, failedAttempts: 0, lastAttemptAt: null, version: 'v', createdAt: '2026-12-17T12:00:00.000Z', createdBy: 'Staff', updatedAt: '2026-12-17T12:00:00.000Z', ...patch });

test('VC Concierge billing answers for people it bills, by phone, name and date of birth', async () => {
  const seen: string[] = [];
  const adapter = vcBillingMembershipAdapter(async phone => { seen.push(phone); return [record()]; });
  const answer = await adapter.check(who);
  assert.deepEqual(seen, ['5615550142']);
  assert.equal(answer?.status, 'active'); assert.equal(answer?.source, 'billing-system'); assert.equal(answer?.plan, 'Individual (monthly)');
  assert.match(answer!.message, /demo billing, no card charged.*renews Jan 17, 2027/);
  assert.equal((await vcBillingMembershipAdapter(async () => [record({ status: 'past-due', failedAttempts: 2 })]).check(who))?.status, 'past-due');
  assert.equal((await vcBillingMembershipAdapter(async () => [record({ status: 'cancelled' })]).check(who))?.status, 'lapsed');
  assert.equal((await vcBillingMembershipAdapter(async () => [record({ status: 'pending' })]).check(who))?.status, 'pending');
  assert.equal(await vcBillingMembershipAdapter(async () => [record({ memberDob: '1990-01-01' })]).check(who), null);
});

test('the chain falls back to the demo answer, and reports a live system that fails', async () => {
  const none = vcBillingMembershipAdapter(async () => []);
  const demo = await checkMembership([none], { ...who, phone: '5615550140' });
  assert.equal(demo.adapter, 'demo'); assert.equal(demo.status, 'lapsed'); assert.equal(demo.source, 'demo');
  const vc = await checkMembership([vcBillingMembershipAdapter(async () => [record()])], who);
  assert.equal(vc.adapter, 'vc-billing');
  const broken = await checkMembership([{ id: 'hint', live: true, check: async () => { throw new Error('down'); } }, none], who);
  assert.equal(broken.status, 'unknown'); assert.match(broken.message, /Hint Health did not answer/);
});

test('Hint Health: sandbox by default, matches name and date of birth, maps Hint statuses', async () => {
  assert.equal(hintConfigured({}), null);
  assert.deepEqual(hintConfigured({ HINT_API_KEY: ' key ' }), { apiKey: 'key', baseUrl: HINT_SANDBOX });
  assert.deepEqual(hintConfigured({ HINT_API_KEY: 'k', HINT_API_BASE: 'https://evil.example' }), { apiKey: 'k', baseUrl: HINT_SANDBOX });
  assert.equal(hintConfigured({ HINT_API_KEY: 'k', HINT_API_BASE: 'https://api.hint.com' })?.baseUrl, 'https://api.hint.com');
  const calls: Array<{ url: string; auth: string | null }> = [];
  const patients = [
    { id: 'pat-1', first_name: 'Jordan', last_name: 'Fictional', dob: '1980-02-02', membership_status: 'unpaid', memberships: [{ status: 'unpaid', plan: { name: 'Gold' } }] },
    { id: 'pat-2', first_name: 'Jordan', last_name: 'Other', dob: '1980-02-02', membership_status: 'active' },
  ];
  const fakeFetch = (async (url: string, init: RequestInit) => { calls.push({ url, auth: new Headers(init.headers).get('authorization') }); return new Response(JSON.stringify(patients), { status: 200 }); }) as unknown as typeof fetch;
  const hint = hintMembershipAdapter({ apiKey: 'test-key', fetch: fakeFetch });
  const answer = await hint.check(who);
  assert.equal(calls[0].url, `${HINT_SANDBOX}/api/provider/patients?first_name=Jordan&limit=100`);
  assert.equal(calls[0].auth, 'Bearer test-key');
  assert.deepEqual(answer, { status: 'past-due', plan: 'Gold', source: 'billing-system', message: 'From Hint Health: membership unpaid.' });
  assert.equal(await hint.check({ ...who, dob: '1999-01-01' }), null);
  const failing = hintMembershipAdapter({ apiKey: 'k', fetch: (async () => new Response('no', { status: 401 })) as unknown as typeof fetch });
  await assert.rejects(failing.check(who), /401/);
});
