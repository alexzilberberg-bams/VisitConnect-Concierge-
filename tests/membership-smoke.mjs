// Local-only end-to-end check of recurring membership billing in demo mode (no Stripe key). Run after visit-smoke.mjs
// against the same temporary server and database.
import assert from 'node:assert/strict';
import { encodeQuestionnaire, questionnaireKeys } from '../lib/questionnaires.ts';
import { specialtyTemplates } from '../lib/specialty-templates.ts';
import { emptyIntake } from '../lib/demo.ts';
import { sampleMembershipPlans } from '../lib/membership-billing.ts';
import { signInFixture } from './staff-login-helper.mjs';
const origin = process.env.DEMO_TEST_ORIGIN;
if (!origin || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname)) throw new Error('Set DEMO_TEST_ORIGIN to the local demo server. Never run fixture writes on a live site.');
const { cookie } = await signInFixture(origin);
async function post(path, operation, data = {}, expected = 200, auth = cookie) {
  const response = await fetch(`${origin}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', origin, ...(auth ? { cookie: auth } : {}) }, body: JSON.stringify({ operation, ...data }) });
  const json = await response.json();
  assert.ok([].concat(expected).includes(response.status), `${path} ${operation}: ${response.status} ${JSON.stringify(json)}`);
  return json;
}
const demo = (op, data, expected) => post('/api/demo', op, data, expected);
const members = (op, data, expected, auth) => post('/api/memberships', op, data, expected, auth);
const { practice } = await (await fetch(`${origin}/api/demo`)).json();
await demo('publish', { practice: { ...practice, options: { ...practice.options, membershipPlans: [{ name: 'Free', monthlyCents: 0, annualCents: 0 }] } } }, 422);
const { practice: p } = await demo('publish', { practice: { ...practice, options: { ...practice.options, billingModel: 'hybrid', membershipPlans: sampleMembershipPlans } } });
assert.equal(p.options.membershipPlans.length, 3);

await members('list', {}, 403, '');
const empty = await members('list');
assert.equal(empty.stripe, false); assert.equal(empty.plans.length, 3);

// Someone who wants to join books, then staff start their membership from the request.
const template = p.options?.specialtyTemplate;
const specialtyAnswers = template ? { template, answers: Object.fromEntries(specialtyTemplates[template].questions.map(q => [q.key, 'None reported'])) } : undefined;
const specialty = p.scheduling.specialties[0], service = specialty.services.find(s => s.visible);
const doctor = p.scheduling.doctors.find(d => service.doctorIds.includes(d.id));
const intake = (name, phone, slotId) => ({ ...emptyIntake(), membership: 'joining', agreement: p.options.membershipAgreement ? 'accepted' : '', coverage: 'self-pay', questionnaire: encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(k => [k, 'None reported'])), specialtyAnswers), name, dob: '1975-05-06', phone, email: 'members@example.com', address: '45 Fictional Avenue, Boca Raton FL', specialtyId: specialty.id, serviceId: service.id, doctorId: doctor.id, slotId, consent: true, signature: name, formsVersion: p.formsVersion, revision: p.revision, idempotencyKey: crypto.randomUUID() });
const { slots } = await demo('availability', { intake: intake('Finley Fictional', '561-555-0142', '') });
const { requestId } = await demo('submit', { intake: intake('Finley Fictional', '561-555-0142', slots[0].id) }, 201);

const enrollId = crypto.randomUUID();
await members('enroll', { membershipId: enrollId, requestId, planId: 'individual', interval: 'month' }, 403, '');
await members('enroll', { membershipId: enrollId, requestId, planId: 'gold', interval: 'month' }, 422);
const { membership: started } = await members('enroll', { membershipId: enrollId, requestId, planId: 'individual', interval: 'month' }, 201);
assert.equal(started.status, 'active'); assert.equal(started.provider, 'demo'); assert.equal(started.amountCents, 20_000);
assert.ok(Date.parse(started.currentPeriodEnd) > Date.now() + 27 * 86_400_000);
assert.equal((await members('enroll', { membershipId: enrollId, requestId, planId: 'individual', interval: 'month' })).membership.id, started.id); // same enrollment twice
await members('enroll', { membershipId: crypto.randomUUID(), requestId, planId: 'family', interval: 'year' }, 409); // already a member
assert.equal((await members('for-request', { requestId })).memberships.length, 1);

// Demo renewal: bill the next period now; the period moves forward one month and the charge is recorded.
const { membership: renewed } = await members('bill-now', { membershipId: started.id, expectedVersion: started.version });
assert.ok(Date.parse(renewed.currentPeriodEnd) > Date.parse(started.currentPeriodEnd) + 27 * 86_400_000);
await members('bill-now', { membershipId: started.id, expectedVersion: started.version }, 409); // stale version
const list = await members('list');
assert.equal(list.charges.filter(c => c.membershipId === started.id && c.status === 'paid').length, 2);

// A failing card (demo phone ending in 9): the first payment fails and the membership waits.
const failing = (await members('enroll', { membershipId: crypto.randomUUID(), name: 'Harper Fictional', dob: '1966-07-08', phone: '561-555-0149', planId: 'couple', interval: 'year' }, 201)).membership;
assert.equal(failing.status, 'pending'); assert.equal(failing.failedAttempts, 1);
await members('enroll', { membershipId: crypto.randomUUID(), name: 'X', dob: '1966-07-08', phone: '123', planId: 'couple', interval: 'year' }, 422);

// Membership check now reads VC Concierge's own records first, then the demo answer for people it doesn't bill.
const memberRequest = async (name, phone) => { const i = { ...intake(name, phone, ''), membership: 'member', agreement: '' }; const { slots: open } = await demo('availability', { intake: i }); return (await demo('submit', { intake: { ...i, slotId: open[0].id, idempotencyKey: crypto.randomUUID() } }, 201)).requestId; };
const billed = (await post('/api/options', 'membership-check', { requestId: await memberRequest('Finley Fictional', '561-555-0142') })).membershipCheck;
assert.equal(billed.status, 'active'); assert.equal(billed.source, 'billing-system'); assert.equal(billed.plan, 'Individual (monthly)');
const unknown = (await post('/api/options', 'membership-check', { requestId: await memberRequest('Gale Fictional', '561-555-0140') })).membershipCheck;
assert.equal(unknown.source, 'demo'); assert.equal(unknown.status, 'lapsed');
// Cancel: a paid membership stays active until the end of the paid period; an unpaid one ends now.
const { membership: ending } = await members('cancel', { membershipId: renewed.id, expectedVersion: renewed.version });
assert.equal(ending.status, 'active'); assert.equal(ending.cancelAtPeriodEnd, true);
await members('bill-now', { membershipId: ending.id, expectedVersion: ending.version }, 409);
const { membership: dropped } = await members('cancel', { membershipId: failing.id, expectedVersion: failing.version });
assert.equal(dropped.status, 'cancelled');
await members('run-renewals', {});

// Patient view through the check-in pass shows plan and status only.
await post('/api/check-in', 'issue', { requestId, appointmentAt: new Date(Date.now() + 3600000).toISOString(), confirmed: true }).then(async issued => {
  const view = await members('pass-memberships', { token: issued.token }, 200, '');
  assert.equal(view.mode, 'demo'); assert.equal(view.memberships[0].planName, 'Individual');
  assert.equal(JSON.stringify(view).includes('Finley'), false);
  await members('start', { token: issued.token, membershipId: view.memberships[0].id }, 409, '');
});

await demo('publish', { practice: { ...p, options: { ...p.options, membershipPlans: practice.options?.membershipPlans ?? [] } } });
console.log('Membership smoke passed: plans, enrollment from a request, demo renewals, failed payments, cancellation and the pass view.');
