import test from 'node:test';
import assert from 'node:assert/strict';
import { addInterval, applyCharge, currentMembership, demoChargeOutcome, membershipEventUpdate, planIdFor, planPrice, readMembershipPlans, renewalStep, sampleMembershipPlans, stripeSubscriptionForm, GRACE_DAYS } from '../lib/membership-billing.ts';
import { readPracticeOptions } from '../lib/practice-options.ts';
import { conciergeDemoPractice } from '../lib/concierge-demo.ts';

const now = new Date('2026-12-17T12:00:00.000Z');
const day = 86_400_000;

test('plans: named, priced from $1 to $50,000, at most six, insurance practices keep none', () => {
  assert.deepEqual(readMembershipPlans(undefined), []);
  assert.deepEqual(readMembershipPlans([{ name: ' Executive  Plan ', monthlyCents: 0, annualCents: 1_200_000 }]), [{ id: 'executive-plan', name: 'Executive Plan', monthlyCents: 0, annualCents: 1_200_000 }]);
  assert.throws(() => readMembershipPlans([{ name: 'Free', monthlyCents: 0, annualCents: 0 }]), /monthly or annual price/);
  assert.throws(() => readMembershipPlans([{ name: 'Cheap', monthlyCents: 50, annualCents: 0 }]), /\$1 to \$50,000/);
  assert.throws(() => readMembershipPlans([{ name: 'Float', monthlyCents: 100.5, annualCents: 0 }]), /price/);
  assert.throws(() => readMembershipPlans([{ name: '', monthlyCents: 100, annualCents: 0 }]), /name/);
  assert.throws(() => readMembershipPlans([{ name: 'Same', monthlyCents: 100, annualCents: 0 }, { name: 'same', monthlyCents: 200, annualCents: 0 }]), /different name/);
  assert.throws(() => readMembershipPlans(Array.from({ length: 7 }, (_, i) => ({ name: `P${i}`, monthlyCents: 100, annualCents: 0 }))), /at most 6/);
  assert.equal(planIdFor('Family (up to 4)'), 'family-up-to-4');
  assert.equal(planPrice(sampleMembershipPlans[0], 'month'), 20_000);
  assert.equal(planPrice({ id: 'x', name: 'X', monthlyCents: 0, annualCents: 100 }, 'month'), null);
  assert.deepEqual(readPracticeOptions({ billingModel: 'hybrid', membershipPlans: sampleMembershipPlans }).membershipPlans, sampleMembershipPlans);
  assert.deepEqual(readPracticeOptions({ billingModel: 'insurance', membershipPlans: sampleMembershipPlans }).membershipPlans, []);
  assert.deepEqual(conciergeDemoPractice.options!.membershipPlans, sampleMembershipPlans);
});

test('periods renew on the same day, clamped to short months', () => {
  assert.equal(addInterval('2026-01-31T15:00:00.000Z', 'month'), '2026-02-28T15:00:00.000Z');
  assert.equal(addInterval('2026-12-17T12:00:00.000Z', 'month'), '2027-01-17T12:00:00.000Z');
  assert.equal(addInterval('2028-02-29T00:00:00.000Z', 'year'), '2029-02-28T00:00:00.000Z');
  assert.equal(addInterval('2026-03-31T00:00:00.000Z', 'month', 2), '2026-05-31T00:00:00.000Z');
});

test('first payment starts today; renewals continue from the paid period', () => {
  const first = applyCharge({ status: 'pending', currentPeriodEnd: null, interval: 'month', failedAttempts: 0 }, 'paid', now);
  assert.deepEqual(first.change, { status: 'active', currentPeriodEnd: '2027-01-17T12:00:00.000Z', failedAttempts: 0, lastAttemptAt: now.toISOString() });
  assert.equal(first.periodStart, now.toISOString());
  const renewal = applyCharge({ status: 'active', currentPeriodEnd: '2026-12-15T09:00:00.000Z', interval: 'year', failedAttempts: 0 }, 'paid', now);
  assert.equal(renewal.periodStart, '2026-12-15T09:00:00.000Z');
  assert.equal(renewal.change.currentPeriodEnd, '2027-12-15T09:00:00.000Z');
  // A lapsed member who rejoins starts a new period today.
  assert.equal(applyCharge({ status: 'lapsed', currentPeriodEnd: '2026-01-01T00:00:00.000Z', interval: 'month', failedAttempts: 3 }, 'paid', now).periodStart, now.toISOString());
});

test('failed payments: past due, then lapsed after 3 failures or the grace period', () => {
  const m = { status: 'active' as const, currentPeriodEnd: '2026-12-16T12:00:00.000Z', interval: 'month' as const, failedAttempts: 0 };
  const one = applyCharge(m, 'failed', now).change;
  assert.equal(one.status, 'past-due'); assert.equal(one.failedAttempts, 1); assert.equal(one.currentPeriodEnd, m.currentPeriodEnd);
  assert.equal(applyCharge({ ...m, status: 'past-due', failedAttempts: 2 }, 'failed', now).change.status, 'lapsed');
  assert.equal(applyCharge({ ...m, status: 'past-due', failedAttempts: 1 }, 'failed', new Date(Date.parse(m.currentPeriodEnd) + (GRACE_DAYS + 1) * day)).change.status, 'lapsed');
  assert.equal(applyCharge({ status: 'pending', currentPeriodEnd: null, interval: 'month', failedAttempts: 0 }, 'failed', now).change.status, 'pending');
  assert.equal(applyCharge({ ...m, status: 'past-due', failedAttempts: 1 }, 'paid', now).change.failedAttempts, 0);
});

test('renewal runs: demo only, when the period ended, retried daily, ended or lapsed when due', () => {
  const base = { provider: 'demo' as const, status: 'active' as const, currentPeriodEnd: '2026-12-17T11:00:00.000Z', cancelAtPeriodEnd: false, lastAttemptAt: null };
  assert.equal(renewalStep(base, now), 'charge');
  assert.equal(renewalStep({ ...base, currentPeriodEnd: '2026-12-18T00:00:00.000Z' }, now), null);
  assert.equal(renewalStep({ ...base, provider: 'stripe' }, now), null);
  assert.equal(renewalStep({ ...base, status: 'lapsed' }, now), null);
  assert.equal(renewalStep({ ...base, cancelAtPeriodEnd: true }, now), 'end');
  assert.equal(renewalStep({ ...base, status: 'past-due', lastAttemptAt: '2026-12-17T01:00:00.000Z' }, now), null);
  assert.equal(renewalStep({ ...base, status: 'past-due', lastAttemptAt: '2026-12-16T11:00:00.000Z' }, now), 'charge');
  assert.equal(renewalStep({ ...base, status: 'past-due', currentPeriodEnd: '2026-11-01T00:00:00.000Z' }, now), 'lapse');
  assert.equal(demoChargeOutcome('(561) 555-0149'), 'failed');
  assert.equal(demoChargeOutcome('561-555-0142'), 'paid');
});

test('a membership check finds the member by name, date of birth and phone', () => {
  const rec = (status: string, createdAt: string, name = 'Jordan Fictional') => ({ status: status as 'active', createdAt, memberName: name, memberDob: '1980-02-02', memberPhone: '5615550142' });
  const who = { name: ' jordan  fictional ', dob: '1980-02-02', phone: '+1 (561) 555-0142' };
  assert.equal(currentMembership([rec('cancelled', '2026-12-10'), rec('active', '2026-11-01')], who)?.status, 'active');
  assert.equal(currentMembership([rec('cancelled', '2026-12-10')], who)?.status, 'cancelled');
  assert.equal(currentMembership([rec('active', '2026-12-10', 'Someone Else')], who), null);
  assert.equal(currentMembership([{ ...rec('active', '2026-12-10'), memberDob: '1980-02-03' }], who), null);
});

test('Stripe subscription checkout sends only the plan, price and our IDs', () => {
  const form = stripeSubscriptionForm({ id: 'mem-1', planName: 'Family', interval: 'year', amountCents: 450_000 }, 'Harborlight Concierge Medicine', 'https://demo.example/pass', 'tenant-1');
  assert.equal(form.get('mode'), 'subscription');
  assert.equal(form.get('line_items[0][price_data][recurring][interval]'), 'year');
  assert.equal(form.get('line_items[0][price_data][unit_amount]'), '450000');
  assert.equal(form.get('subscription_data[metadata][membership_id]'), 'mem-1');
  assert.equal(form.get('success_url'), 'https://demo.example/pass?membership=success');
  assert.ok(![...form.keys()].some(k => /email|name\]$|phone|dob/.test(k) && k !== 'line_items[0][price_data][product_data][name]'));
});

test('Stripe webhook events map to membership changes', () => {
  assert.equal(membershipEventUpdate({ type: 'checkout.session.completed', data: { object: { mode: 'payment', metadata: { payment_id: 'p' } } } }), null);
  assert.deepEqual(membershipEventUpdate({ type: 'checkout.session.completed', data: { object: { mode: 'subscription', subscription: 'sub_1', metadata: { membership_id: 'mem-1', tenant_id: 't' } } } }), { membershipId: 'mem-1', tenantId: 't', providerRef: 'sub_1' });
  const invoice = { id: 'in_1', amount_paid: 20000, amount_due: 20000, parent: { subscription_details: { metadata: { membership_id: 'mem-1', tenant_id: 't' } } }, lines: { data: [{ period: { start: 1797465600, end: 1800144000 } }] } };
  const paid = membershipEventUpdate({ type: 'invoice.paid', data: { object: invoice } })!;
  assert.equal(paid.status, 'active'); assert.equal(paid.currentPeriodEnd, new Date(1800144000 * 1000).toISOString());
  assert.deepEqual(paid.charge, { amountCents: 20000, periodStart: new Date(1797465600 * 1000).toISOString(), periodEnd: new Date(1800144000 * 1000).toISOString(), status: 'paid', ref: 'in_1' });
  const failed = membershipEventUpdate({ type: 'invoice.payment_failed', data: { object: { ...invoice, parent: undefined, subscription_details: { metadata: { membership_id: 'mem-1', tenant_id: 't' } } } } })!;
  assert.equal(failed.status, 'past-due'); assert.equal(failed.currentPeriodEnd, undefined); assert.equal(failed.charge?.status, 'failed');
  assert.equal(membershipEventUpdate({ type: 'customer.subscription.deleted', data: { object: { id: 'sub_1', status: 'canceled', cancel_at_period_end: true, metadata: { membership_id: 'mem-1', tenant_id: 't' } } } })?.status, 'cancelled');
  assert.equal(membershipEventUpdate({ type: 'customer.subscription.deleted', data: { object: { id: 'sub_1', status: 'canceled', metadata: { membership_id: 'mem-1', tenant_id: 't' } } } })?.status, 'lapsed');
  assert.equal(membershipEventUpdate({ type: 'customer.subscription.updated', data: { object: { id: 'sub_1', status: 'past_due', metadata: { membership_id: 'mem-1', tenant_id: 't' } } } })?.status, 'past-due');
  assert.equal(membershipEventUpdate({ type: 'invoice.paid', data: { object: { id: 'in_2', lines: { data: [] } } } }), null);
});

test('a plan keeps what its fee covers, and access wording is flagged for practices that bill insurance', async () => {
  const { readMembershipPlans, mentionsAccess } = await import('../lib/membership-billing.ts');
  const [plan] = readMembershipPlans([{ name: 'Gold', monthlyCents: 10_000, annualCents: 0, covers: '  Extended   wellness assessment ' }]);
  assert.equal(plan.covers, 'Extended wellness assessment');
  assert.equal('covers' in readMembershipPlans([{ name: 'Basic', monthlyCents: 10_000, annualCents: 0 }])[0], false);
  assert.throws(() => readMembershipPlans([{ name: 'Long', monthlyCents: 10_000, annualCents: 0, covers: 'x'.repeat(301) }]));
  assert.equal(mentionsAccess('24/7 phone access to your doctor'), true);
  assert.equal(mentionsAccess('Same-day appointments'), true);
  assert.equal(mentionsAccess('Nutrition coaching and travel medicine'), false);
});
