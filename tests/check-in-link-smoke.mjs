// Local-only end-to-end check of check-in before the QR code: link, identity question, corrections, QR, staff status,
// and the visit pass that telehealth visits and house calls get instead of a QR code.
// Run after texts-smoke.mjs against the same temporary server and database. Texts are simulated: nothing is sent.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { emptyIntake } from '../lib/demo.ts';
import { encodeQuestionnaire, questionnaireKeys } from '../lib/questionnaires.ts';
import { visitKindOf } from '../lib/visit-kinds.ts';
import { specialtyTemplates } from '../lib/specialty-templates.ts';
import { signInFixture } from './staff-login-helper.mjs';
const origin = process.env.DEMO_TEST_ORIGIN;
if (!origin || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname)) throw new Error('Set DEMO_TEST_ORIGIN to the local demo server. Never run fixture writes on a live site.');
const { cookie } = await signInFixture(origin);
async function post(path, operation, data = {}, expected = 200, auth = cookie) {
  const response = await fetch(`${origin}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', origin, ...(auth ? { cookie: auth } : {}) }, body: JSON.stringify({ operation, ...data }) });
  const json = await response.json();
  assert.equal(response.status, expected, `${path} ${operation}: ${response.status} ${JSON.stringify(json)}`);
  return json;
}
const demo = (op, data, expected, auth) => post('/api/demo', op, data, expected, auth);
const patient = (op, data, expected) => post('/api/check-in', op, data, expected, '');
const sql = command => execFileSync('npx', ['wrangler', 'd1', 'execute', 'bams-thin-local', '--local', '--json', '--command', command], { encoding: 'utf8' });
const staff = (op, data, expected) => post('/api/check-in', op, data, expected);
const saved = async id => (await (await fetch(`${origin}/api/demo?view=staff&requestId=${id}`, { headers: { cookie } })).json()).request;
const parse = link => { const [requestId, token] = link.split('/verify#')[1].split('.'); return { requestId, token }; };
const errors = async (op, data, status, code) => assert.deepEqual((await patient(op, data, status)).errors, [code]);

const { practice } = await (await fetch(`${origin}/api/demo`)).json();
const template = practice.options?.specialtyTemplate;
const specialtyAnswers = template ? { template, answers: Object.fromEntries(specialtyTemplates[template].questions.map(q => [q.key, 'None reported'])) } : undefined;
const publish = async options => (await demo('publish', { practice: { ...(await (await fetch(`${origin}/api/demo`)).json()).practice, options: { ...practice.options, ...options } } })).practice;
const specialty = practice.scheduling.specialties[0], office = specialty.services.find(s => s.visible && visitKindOf(s) === 'in-person');
const dob = '1981-04-05';
// The other checks book the first doctor's few demo times, so this one uses the last doctor.
const intake = (p, name, slotId, service = office) => ({ ...emptyIntake(), name, dob, phone: '(212) 555-0177', email: 'checkin@example.com', address: '78 Fictional Road', specialtyId: specialty.id, serviceId: service.id, doctorId: service.doctorIds.at(-1), slotId, formsVersion: p.formsVersion, revision: p.revision, idempotencyKey: crypto.randomUUID() });
const times = async (p, service) => (await demo('availability', { intake: intake(p, 'Robin Example', '', service) })).slots;
const forms = (p, signature) => ({ membership: 'member', agreement: '', coverage: 'insurance', carrier: p.carriers[0], memberId: 'W1234', referral: 'Dr. Referring', questionnaire: encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(k => [k, 'None reported'])), specialtyAnswers), consent: true, signature, formsVersion: p.formsVersion });

try {
  // Off: a receipt link does not open check-in, and staff cannot create one.
  let p = await publish({ bookingMode: 'instant', textMessages: true, verifiedCheckIn: false });
  const before = await demo('submit', { intake: intake(p, 'Alex Example', (await times(p))[0].id) }, 201, '');
  await errors('verify-open', { requestId: before.requestId, token: before.onboardingToken }, 404, 'checkInLinkError');
  await staff('check-in-link', { requestId: before.requestId }, 409);

  // On: booking gives no QR code and no check-in text yet. Only the forms link goes out; check-in waits for the reminder.
  p = await publish({ bookingMode: 'instant', textMessages: true, verifiedCheckIn: true, eligibilityChecks: true });
  const slot = (await times(p))[0];
  const booked = await demo('submit', { intake: intake(p, 'Robin Example', slot.id), textConsent: true }, 201, '');
  const plan = { channels: ['text'], leadMinutes: 30 };
  assert.deepEqual(booked.texts, { formsTexted: true, reminder: true, plan, soon: false });
  assert.equal((await staff('status', { requestId: booked.requestId })).pass, null);
  const textsOf = async id => (await post('/api/options', 'summary', { requestId: id })).texts;
  let texts = await textsOf(booked.requestId);
  assert.deepEqual(texts.messages.map(m => m.kind), ['intake']);
  assert.equal(texts.reminder.remindAt, new Date(Date.parse(slot.startsAt) - 30 * 60_000).toISOString());
  // Once the reminder is due, the scheduled job texts the check-in link.
  sql(`UPDATE text_reminders SET remind_at = '${new Date(Date.now() - 60_000).toISOString()}' WHERE request_id = '${booked.requestId}'`);
  assert.equal((await fetch(`${origin}/cdn-cgi/handler/scheduled`)).status, 200);
  for (let i = 0; i < 20 && texts.reminder.status !== 'simulated'; i++) { await new Promise(r => setTimeout(r, 250)); texts = await textsOf(booked.requestId); }
  const due = texts.messages.find(m => m.kind === 'reminder');
  assert.match(due.body, /your appointment is .* at .* Check in to get your QR code: \S+\/verify#thin-[a-zA-Z0-9-]+\.\[link\]/);
  assert.ok(!/[a-f0-9]{64}|Robin/.test(due.body));

  // The link reveals nothing about the patient until the date of birth is right.
  const link = { requestId: booked.requestId, token: booked.onboardingToken };
  const intro = await patient('verify-open', link);
  assert.equal(intro.state, 'waiting');
  assert.ok(!/Robin|555|1981|Fictional/.test(JSON.stringify(intro)));
  await errors('verify-open', { ...link, token: '0'.repeat(64), answer: dob }, 404, 'checkInLinkError');
  await errors('verify-open', { ...link, answer: '1981-04-06' }, 403, 'checkInAnswerError');
  assert.equal((await patient('verify-open', { ...link, answer: dob })).formsOpen, true);
  await errors('verify-confirm', { ...link, answer: dob, confirmed: true, details: {} }, 409, 'checkInFormsFirst');

  // Forms, then corrected details, then the QR code.
  await demo('onboard', { ...link, onboarding: forms(p, 'Robin Example') }, 200, '');
  await post('/api/options', 'eligibility', { requestId: booked.requestId });
  const opened = await patient('verify-open', { ...link, answer: dob });
  assert.equal(opened.details.memberId, 'W1234');
  const details = { ...opened.details, phone: '(212) 555-0188', memberId: 'W9991' };
  await errors('verify-confirm', { ...link, answer: '1981-04-06', confirmed: true, details }, 403, 'checkInAnswerError');
  await errors('verify-confirm', { ...link, answer: dob, confirmed: false, details }, 422, 'checkInConfirmError');
  await errors('verify-confirm', { ...link, answer: dob, confirmed: true, details: { ...details, memberId: '' } }, 422, 'coverageError');
  assert.equal((await staff('status', { requestId: booked.requestId })).pass, null);
  const first = await patient('verify-confirm', { ...link, answer: dob, confirmed: true, details: { ...details, name: 'Someone Else' } });
  assert.equal(first.pass.appointmentAt, slot.startsAt);
  assert.equal((await patient('pass', { token: first.token })).pass.status, 'active');
  let record = await saved(booked.requestId);
  assert.equal(record.name, 'Robin Example'); assert.equal(record.phone, '(212) 555-0188'); assert.equal(record.memberId, 'W9991');
  assert.equal(record.eligibility, undefined, 'a changed member ID needs a new eligibility check');
  assert.equal(record.checkIn.status, 'verified'); assert.equal(record.checkIn.verifiedBy, 'patient');
  assert.deepEqual(record.checkIn.updated, ['phone', 'memberId']);
  const scanned = await staff('lookup', { token: `VC1:${first.token}` });
  assert.equal(scanned.patient.checkIn.status, 'verified');

  // Checking in again replaces the QR code and keeps the list of corrections. A revoked pass goes to the front desk.
  const second = await patient('verify-confirm', { ...link, answer: dob, confirmed: true, details });
  await patient('pass', { token: first.token }, 404);
  record = await saved(booked.requestId);
  assert.deepEqual(record.checkIn.updated, ['phone', 'memberId']);
  await staff('revoke', { requestId: booked.requestId, expectedVersion: second.pass.version });
  await errors('verify-confirm', { ...link, answer: dob, confirmed: true, details }, 409, 'checkInSeeDesk');

  // Wrong answers lock the link, even for the right answer, until staff create a new one.
  p = await publish({ bookingMode: 'request', textMessages: true, verifiedCheckIn: true });
  const requested = await demo('submit', { intake: intake(p, 'Jamie Example', (await times(p))[1].id), textConsent: true }, 201, '');
  assert.deepEqual(requested.texts, { formsTexted: true, reminder: false, plan, soon: false });
  const requestLink = { requestId: requested.requestId, token: requested.onboardingToken };
  assert.equal((await patient('verify-open', requestLink)).state, 'unconfirmed');
  await demo('onboard', { ...requestLink, onboarding: forms(p, 'Jamie Example') }, 200, '');
  // A requested time has no check-in until staff confirm it.
  await staff('check-in-link', { requestId: requested.requestId }, 400);
  await patient('check-in-link', { requestId: requested.requestId }, 403);
  const appointmentAt = new Date(Date.now() + 3 * 3_600_000).toISOString();
  const made = await staff('check-in-link', { requestId: requested.requestId, appointmentAt, send: 'copy' });
  // Confirming schedules the text 30 minutes before; moving the time moves the text.
  assert.equal(made.textScheduled, true);
  assert.equal((await textsOf(requested.requestId)).reminder.remindAt, new Date(Date.parse(appointmentAt) - 30 * 60_000).toISOString());
  const moved = new Date(Date.parse(appointmentAt) + 3_600_000).toISOString();
  assert.equal((await staff('check-in-link', { requestId: requested.requestId, appointmentAt: moved })).link, undefined);
  assert.equal((await textsOf(requested.requestId)).reminder.remindAt, new Date(Date.parse(moved) - 30 * 60_000).toISOString());
  await staff('check-in-link', { requestId: requested.requestId, appointmentAt });
  for (let i = 0; i < 6; i++) await errors('verify-open', { ...parse(made.link), answer: '2000-01-01' }, 403, 'checkInAnswerError');
  await errors('verify-open', { ...parse(made.link), answer: dob }, 429, 'checkInLocked');
  const sent = await staff('check-in-link', { requestId: requested.requestId, send: 'message' });
  assert.equal(sent.messages[0].kind, 'check-in'); assert.equal(sent.messages[0].status, 'simulated'); assert.equal(sent.checkIn.appointmentAt, appointmentAt);
  const again = await patient('verify-open', { ...parse(made.link), answer: dob });
  // Two confirmations at once: the pass is issued once per version, and the last QR code works.
  const both = await Promise.all([0, 1].map(async () => { const r = await fetch(`${origin}/api/check-in`, { method: 'POST', headers: { 'Content-Type': 'application/json', origin }, body: JSON.stringify({ operation: 'verify-confirm', ...parse(made.link), answer: dob, confirmed: true, details: again.details }) }); return { status: r.status, body: await r.json() }; }));
  const won = both.filter(r => r.status === 200);
  assert.ok(won.length >= 1 && both.every(r => [200, 409].includes(r.status)));
  const working = await Promise.all(won.map(async r => (await fetch(`${origin}/api/check-in`, { method: 'POST', headers: { 'Content-Type': 'application/json', origin }, body: JSON.stringify({ operation: 'pass', token: r.body.token }) })).status));
  assert.equal(working.filter(s => s === 200).length, 1);
  assert.deepEqual((await saved(requested.requestId)).checkIn.updated, []);
  const { pass } = await staff('status', { requestId: requested.requestId });
  const qr = won[working.indexOf(200)].body.token;
  await staff('arrive', { token: qr, expectedVersion: pass.version });
  await errors('verify-confirm', { ...parse(made.link), answer: dob, confirmed: true, details: again.details }, 409, 'checkInArrived');

  // Staff can verify a patient themselves and issue the QR code.
  const desk = await demo('submit', { intake: intake(p, 'Morgan Example', (await times(p))[1].id) }, 201, '');
  await demo('onboard', { requestId: desk.requestId, token: desk.onboardingToken, onboarding: forms(p, 'Morgan Example') }, 200, '');
  const issued = await staff('issue', { requestId: desk.requestId, appointmentAt, confirmed: true });
  assert.equal(issued.checkIn.verifiedBy, 'staff');
  assert.equal((await saved(desk.requestId)).checkIn.staffName, issued.checkIn.staffName);

  // Telehealth and house calls: the same check-in ends in a visit pass, and the texts never promise a QR code.
  p = await publish({ bookingMode: 'instant', textMessages: true, verifiedCheckIn: true });
  const bookKind = async (kind, name) => {
    const service = specialty.services.find(s => s.visible && visitKindOf(s) === kind);
    assert.ok(service, `demo practice has a ${kind} service`);
    const visit = await demo('submit', { intake: intake(p, name, (await times(p, service))[0].id, service), textConsent: true }, 201, '');
    const visitLink = { requestId: visit.requestId, token: visit.onboardingToken };
    await demo('onboard', { ...visitLink, onboarding: forms(p, name) }, 200, '');
    return visitLink;
  };
  const tele = await bookKind('telehealth', 'Taylor Example');
  assert.match((await staff('check-in-link', { requestId: tele.requestId, send: 'message' })).messages[0].body, /Confirm your details to open your visit pass: /);
  const teleOpen = await patient('verify-open', { ...tele, answer: dob });
  assert.equal(teleOpen.visitKind, 'telehealth');
  const telePass = await patient('verify-confirm', { ...tele, answer: dob, confirmed: true, details: teleOpen.details });
  assert.equal(telePass.pass.visitKind, 'telehealth');
  assert.equal((await patient('pass', { token: telePass.token })).pass.visitKind, 'telehealth');
  // The house call goes to the address the patient confirms, so it cannot be left blank.
  const house = await bookKind('house-call', 'Avery Example');
  const houseDetails = (await patient('verify-open', { ...house, answer: dob })).details;
  await errors('verify-confirm', { ...house, answer: dob, confirmed: true, details: { ...houseDetails, address: '' } }, 422, 'contactDetailsError');
  const visitAddress = '12 Fictional Lane, Boca Raton FL 33432';
  const housePass = await patient('verify-confirm', { ...house, answer: dob, confirmed: true, details: { ...houseDetails, address: visitAddress } });
  assert.equal(housePass.pass.visitAddress, visitAddress);
  assert.deepEqual((await saved(house.requestId)).checkIn.updated, ['address']);
  // Once the clinician is driving there, checking in again must not reset the visit.
  await staff('en-route', { requestId: house.requestId, expectedVersion: housePass.pass.version, etaMinutes: 20 });
  assert.equal((await patient('verify-open', { ...house, answer: dob })).enRoute, true);
  await errors('verify-confirm', { ...house, answer: dob, confirmed: true, details: houseDetails }, 409, 'checkInEnRoute');

  // A membership-only practice never asks about insurance, at booking or at check-in.
  p = await publish({ billingModel: 'membership', bookingMode: 'instant', textMessages: true, verifiedCheckIn: true });
  const member = await demo('submit', { intake: intake(p, 'Riley Example', (await times(p))[0].id) }, 201, '');
  const memberLink = { requestId: member.requestId, token: member.onboardingToken };
  await demo('onboard', { ...memberLink, onboarding: { ...forms(p, 'Riley Example'), coverage: '', carrier: '', memberId: '', referral: '' } }, 200, '');
  const memberOpen = await patient('verify-open', { ...memberLink, answer: dob });
  assert.equal(memberOpen.choices.insurance, false);
  await patient('verify-confirm', { ...memberLink, answer: dob, confirmed: true, details: memberOpen.details });
  record = await saved(member.requestId);
  assert.equal(record.coverageStatus, 'membership-only'); assert.deepEqual(record.checkIn.updated, []);
} finally {
  // Restore the practice as this script found it.
  await publish({});
}
console.log('Check-in link smoke passed: link, identity question, lockout, forms first, corrections, QR code, visit passes, staff status and staff confirmation.');
