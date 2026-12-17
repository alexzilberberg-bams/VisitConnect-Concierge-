// Local-only end-to-end check of telehealth and house-call check-in. Run after options-smoke.mjs against the same
// temporary server and database.
import assert from 'node:assert/strict';
import { encodeQuestionnaire, questionnaireKeys } from '../lib/questionnaires.ts';
import { specialtyTemplates } from '../lib/specialty-templates.ts';
import { emptyIntake } from '../lib/demo.ts';
import { visitKindOf } from '../lib/visit-kinds.ts';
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
const checkIn = (op, data, expected, auth) => post('/api/check-in', op, data, expected, auth);
const { practice } = await (await fetch(`${origin}/api/demo`)).json();
await demo('publish', { practice: { ...practice, options: { ...practice.options, telehealthUrl: 'ftp://video.example.com/room' } } }, 422);
const { practice: p } = await demo('publish', { practice: { ...practice, options: { ...practice.options, telehealthUrl: 'https://video.example.com/fictional-room' } } });

const template = p.options?.specialtyTemplate;
const specialtyAnswers = template ? { template, answers: Object.fromEntries(specialtyTemplates[template].questions.map(q => [q.key, 'None reported'])) } : undefined;
const specialty = p.scheduling.specialties[0];
const serviceOf = kind => specialty.services.find(s => s.visible && visitKindOf(s) === kind);
async function request(kind, name) {
  const service = serviceOf(kind); assert.ok(service, `demo practice has a ${kind} service`);
  const doctor = p.scheduling.doctors.find(d => service.doctorIds.includes(d.id));
  const intake = slotId => ({ ...emptyIntake(), membership: 'member', coverage: 'self-pay', questionnaire: encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(k => [k, 'None reported'])), specialtyAnswers), name, dob: '1979-02-03', phone: '555-555-0142', email: 'visits@example.com', address: '45 Fictional Avenue, Boca Raton FL', specialtyId: specialty.id, serviceId: service.id, doctorId: doctor.id, slotId, consent: true, signature: name, formsVersion: p.formsVersion, revision: p.revision, idempotencyKey: crypto.randomUUID() });
  const { slots } = await demo('availability', { intake: intake('') });
  const submitted = await demo('submit', { intake: intake(slots[0].id) }, 201);
  return submitted.requestId;
}
const appointmentAt = new Date(Date.now() + 10 * 60_000).toISOString();

// Telehealth: no QR; the pass shows the practice's video link and the patient taps I'm ready.
const tele = await request('telehealth', 'Casey Fictional');
const teleIssued = await checkIn('issue', { requestId: tele, appointmentAt, confirmed: true });
assert.equal(teleIssued.pass.visitKind, 'telehealth');
assert.deepEqual(teleIssued.pass.nextActions, ['mark-arrived']);
const teleView = await checkIn('pass', { token: teleIssued.token }, 200, '');
assert.equal(teleView.pass.telehealthUrl, 'https://video.example.com/fictional-room');
assert.equal(teleView.pass.readyOpen, true);
await checkIn('ready', { token: '0'.repeat(64) }, 404, '');
const ready = await checkIn('ready', { token: teleIssued.token }, 200, '');
assert.equal(ready.pass.status, 'arrived');
assert.equal((await checkIn('ready', { token: teleIssued.token }, 200, '')).pass.status, 'arrived');
assert.equal((await checkIn('status', { requestId: tele })).pass.status, 'arrived');

// House call: staff enter the address, mark On my way with a travel time, then Arrived.
const house = await request('house-call', 'Drew Fictional');
await checkIn('issue', { requestId: house, appointmentAt, confirmed: true, visitAddress: 'short' }, 400);
const houseIssued = await checkIn('issue', { requestId: house, appointmentAt, confirmed: true, visitAddress: '12 Fictional Lane, Boca Raton FL 33432' });
assert.equal(houseIssued.pass.visitAddress, '12 Fictional Lane, Boca Raton FL 33432');
await checkIn('ready', { token: houseIssued.token }, 409, '');
await checkIn('en-route', { requestId: house, expectedVersion: houseIssued.pass.version, etaMinutes: 20 }, 403, '');
await checkIn('en-route', { requestId: house, expectedVersion: houseIssued.pass.version, etaMinutes: 999 }, 400);
const onWay = await checkIn('en-route', { requestId: house, expectedVersion: houseIssued.pass.version, etaMinutes: 20 });
assert.equal(onWay.pass.status, 'en-route'); assert.equal(onWay.pass.etaMinutes, 20);
await checkIn('en-route', { requestId: house, expectedVersion: onWay.pass.version, etaMinutes: 20 }, 409);
const houseView = await checkIn('pass', { token: houseIssued.token }, 200, '');
assert.equal(houseView.pass.status, 'en-route'); assert.equal(houseView.pass.telehealthUrl, '');
const latest = (await checkIn('status', { requestId: house })).pass;
const arrived = await checkIn('mark-arrived', { requestId: house, expectedVersion: latest.version });
assert.equal(arrived.pass.status, 'arrived');
await checkIn('mark-arrived', { requestId: house, expectedVersion: latest.version }, 409);

// In-person visits still use the QR scanner; the staff shortcut does not apply.
const inPerson = await request('in-person', 'Emery Fictional');
const personIssued = await checkIn('issue', { requestId: inPerson, appointmentAt, confirmed: true });
assert.deepEqual(personIssued.pass.nextActions, []);
await checkIn('mark-arrived', { requestId: inPerson, expectedVersion: personIssued.pass.version }, 409);

await demo('publish', { practice: { ...p, options: { ...p.options, telehealthUrl: practice.options?.telehealthUrl ?? '' } } });
console.log('Visit smoke passed: telehealth pass link and self check-in, house-call address, on the way and arrival, in-person unchanged.');
