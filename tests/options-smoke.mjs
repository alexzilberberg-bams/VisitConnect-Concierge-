// Local-only end-to-end check of instant booking, eligibility, payments and review requests.
// Run after http-smoke.mjs against the same temporary server and database.
import assert from 'node:assert/strict';
import { encodeQuestionnaire, questionnaireKeys } from '../lib/questionnaires.ts';
import { specialtyTemplates } from '../lib/specialty-templates.ts';
import { emptyIntake } from '../lib/demo.ts';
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
const options = (op, data, expected, auth) => post('/api/options', op, data, expected, auth);
const { practice } = await (await fetch(`${origin}/api/demo`)).json();

// Off by default: staff tools refuse until the practice turns them on.
// The demo practice starts with a specialty starter setup on, so its questions are answered too.
const template = practice.options?.specialtyTemplate;
const specialtyAnswers = template ? { template, answers: Object.fromEntries(specialtyTemplates[template].questions.map(q => [q.key, 'None reported'])) } : undefined;
const specialty = practice.scheduling.specialties[0], service = specialty.services[0];
const doctor = practice.scheduling.doctors.find(d => service.doctorIds.includes(d.id));
await demo('publish', { practice: { ...practice, options: { googleReviewUrl: 'https://evil.example/r' } } }, 422);
const { practice: p } = await demo('publish', { practice: { ...practice, options: { googleReviewUrl: 'https://g.page/r/fictional-review', paymentsEnabled: true, eligibilityChecks: true, bookingMode: 'instant' } } });
assert.equal(p.options.bookingMode, 'instant');

const intake = (name, slotId, memberId = 'DEMO-124') => ({ ...emptyIntake(), membership: 'member', questionnaire: encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(k => [k, 'None reported'])), specialtyAnswers), name, dob: '1979-02-03', phone: '555-555-0142', email: 'options@example.com', address: '45 Fictional Avenue', specialtyId: specialty.id, serviceId: service.id, doctorId: doctor.id, slotId, coverage: 'insurance', carrier: p.carriers[0], memberId, referral: 'Fictional referral', consent: true, signature: name, formsVersion: p.formsVersion, revision: p.revision, idempotencyKey: crypto.randomUUID() });
const before = await demo('availability', { intake: intake('Avery Example', '') });
assert.equal(before.source, 'demo');
const slotId = before.slots[0].id;

// Instant booking: the first patient gets the time, a simultaneous second patient is turned away.
const first = intake('Avery Example', slotId), second = intake('Blake Example', slotId);
const [a, b] = await Promise.all([demo('submit', { intake: first }, [201, 409]), demo('submit', { intake: second }, [201, 409])]);
const winners = [a, b].filter(r => r.booked);
assert.equal(winners.length, 1, JSON.stringify([a, b]));
assert.deepEqual([a, b].find(r => !r.booked).errors, ['slotTaken']);
const booked = winners[0];
assert.equal((await demo('submit', { intake: a.booked ? first : second }, 200)).booked, true);
const after = await demo('availability', { intake: intake('Avery Example', '') });
assert.ok(!after.slots.some(s => s.id === slotId));
const requestId = booked.requestId;

// Staff tools require a signed-in staff member.
await options('summary', { requestId }, 403, '');
await options('eligibility', { requestId }, 403, '');
const summary = await options('summary', { requestId });
assert.equal(summary.booking.emr.status, 'not-connected');
assert.equal(summary.options.stripe, false);

const { eligibility } = await options('eligibility', { requestId });
assert.equal(eligibility.status, 'active'); assert.equal(eligibility.source, 'demo');

await options('membership-check', { requestId }, 403, '');
const { membershipCheck } = await options('membership-check', { requestId });
assert.ok(['active', 'past-due', 'lapsed', 'not-found'].includes(membershipCheck.status)); assert.equal(membershipCheck.source, 'demo');
assert.deepEqual((await options('summary', { requestId })).membershipCheck.status, membershipCheck.status);
await options('payment-request', { requestId, amount: '0.50', description: 'Copay', paymentId: crypto.randomUUID() }, 422);
await options('payment-request', { requestId, amount: '40', description: 'Copay for arrhythmia', paymentId: crypto.randomUUID() }, 422);
const paymentId = crypto.randomUUID();
const requested = await options('payment-request', { requestId, amount: '40.00', description: 'Copay', paymentId });
await options('payment-request', { requestId, amount: '40.00', description: 'Copay', paymentId });
assert.equal(requested.payments.length, 1);
const extra = await options('payment-request', { requestId, amount: '15', description: 'Other balance', paymentId: crypto.randomUUID() });
const cancelTarget = extra.payments.find(x => x.description === 'Other balance');
await options('payment-cancel', { paymentId: cancelTarget.id, expectedVersion: cancelTarget.version });
await options('payment-cancel', { paymentId: cancelTarget.id, expectedVersion: cancelTarget.version }, 409);

// Patient side through the check-in pass.
await options('review-request', { requestId }, 409);
const appointmentAt = new Date(Date.now() + 3600000).toISOString();
const issued = await post('/api/check-in', 'issue', { requestId, appointmentAt, confirmed: true });
await options('pass-options', { token: '0'.repeat(64) }, 404, '');
const passView = await options('pass-options', { token: issued.token }, 200, '');
assert.equal(passView.reviewUrl, ''); assert.equal(passView.paymentMode, 'demo');
assert.deepEqual(passView.payments.map(x => x.status), ['requested']);
assert.equal(JSON.stringify(passView).includes('Example'), false);
const paid = await options('pay', { token: issued.token, paymentId: passView.payments[0].id }, 200, '');
assert.deepEqual(paid, { paid: true, mode: 'demo' });
await options('pay', { token: issued.token, paymentId: passView.payments[0].id }, 409, '');

await post('/api/check-in', 'arrive', { token: issued.token, expectedVersion: issued.pass.version });
const review = await options('review-request', { requestId });
assert.match(review.message, /g\.page\/r\/fictional-review/);
assert.equal((await options('pass-options', { token: issued.token }, 200, '')).reviewUrl, 'https://g.page/r/fictional-review');

const results = await (await fetch(`${origin}/api/results?days=7`, { headers: { cookie } })).json();
assert.ok(results.options.instantBookings >= 1 && results.options.paidCents >= 4000 && results.options.reviewRequests >= 1, JSON.stringify(results.options));

// The Stripe webhook refuses everything until its signing secret is configured.
const hook = await fetch(`${origin}/api/payments/webhook`, { method: 'POST', body: '{}' });
assert.ok([400, 503].includes(hook.status));

// Restore request mode so later checks see the default practice behavior.
const { practice: current } = await (await fetch(`${origin}/api/demo`)).json();
await demo('publish', { practice: { ...current, options: { ...current.options, bookingMode: 'request' } } });
console.log('Options smoke passed: instant booking, eligibility, membership check, payments, pass payments and review requests.');
