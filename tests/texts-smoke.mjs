// Local-only end-to-end check of text messages: forms link after booking, opt-out, and the reminder job.
// Run after options-smoke.mjs against the same temporary server and database. Texts are simulated: nothing is sent.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { emptyIntake } from '../lib/demo.ts';
import { encodeQuestionnaire, questionnaireKeys } from '../lib/questionnaires.ts';
import { specialtyTemplates } from '../lib/specialty-templates.ts';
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
const demo = (op, data, expected, auth) => post('/api/demo', op, data, expected, auth);
const options = (op, data, expected) => post('/api/options', op, data, expected);
const sql = command => execFileSync('npx', ['wrangler', 'd1', 'execute', 'bams-thin-local', '--local', '--json', '--command', command], { encoding: 'utf8' });

const { practice } = await (await fetch(`${origin}/api/demo`)).json();
const template = practice.options?.specialtyTemplate;
const specialtyAnswers = template ? { template, answers: Object.fromEntries(specialtyTemplates[template].questions.map(q => [q.key, 'None reported'])) } : undefined;
const specialty = practice.scheduling.specialties[0], service = specialty.services[0];
const doctor = practice.scheduling.doctors.find(d => service.doctorIds.includes(d.id));
const booking = (name, slotId) => ({ ...emptyIntake(), name, dob: '1981-04-05', phone: '(212) 555-0177', email: 'texts@example.com', address: '78 Fictional Road', specialtyId: specialty.id, serviceId: service.id, doctorId: doctor.id, slotId, formsVersion: practice.formsVersion, revision: practice.revision, idempotencyKey: crypto.randomUUID() });

// Off by default: agreeing to texts does nothing until the practice turns them on.
const { practice: off } = await demo('publish', { practice: { ...practice, options: { ...practice.options, bookingMode: 'request', textMessages: false } } });
let slots = (await demo('availability', { intake: { ...booking('Casey Example', ''), revision: off.revision } })).slots;
const quiet = await demo('submit', { intake: { ...booking('Casey Example', slots[0].id), revision: off.revision }, textConsent: true }, 201, '');
assert.deepEqual(quiet.texts, { formsTexted: false, reminder: false, plan: null, soon: false });

const { practice: on } = await demo('publish', { practice: { ...off, options: { ...off.options, textMessages: true } } });
assert.equal(on.options.textMessages, true);
// Without the patient's agreement no text is sent.
const noConsent = await demo('submit', { intake: { ...booking('Drew Example', slots[0].id), revision: on.revision } }, 201, '');
assert.deepEqual(noConsent.texts, { formsTexted: false, reminder: false, plan: null, soon: false });
const summaryNo = await options('summary', { requestId: noConsent.requestId });
assert.equal(summaryNo.texts.consent, false);

// A requested (not yet confirmed) time gets the forms link but no reminder.
const requested = await demo('submit', { intake: { ...booking('Frankie Example', slots[0].id), revision: on.revision }, textConsent: true }, 201, '');
const plan = { channels: ['text'], leadMinutes: 30 };
assert.deepEqual(requested.texts, { formsTexted: true, reminder: false, plan, soon: false });
const { practice: p } = await demo('publish', { practice: { ...on, options: { ...on.options, bookingMode: 'instant' } } });
slots = (await demo('availability', { intake: { ...booking('Emery Example', ''), revision: p.revision } })).slots;
assert.ok(slots.length, 'no demo times left; reset the local database');
// With agreement: the forms link is texted (simulated) and the reminder is scheduled.
const booked = await demo('submit', { intake: { ...booking('Emery Example', slots[0].id), revision: p.revision }, textConsent: true }, 201, '');
assert.equal(booked.onboarding, 'pending');
assert.deepEqual(booked.texts, { formsTexted: true, reminder: true, plan, soon: false });
let summary = await options('summary', { requestId: booked.requestId });
assert.match(summary.texts.providerNote, /never sent/);
assert.equal(summary.texts.messages.length, 1);
const [intakeText] = summary.texts.messages;
assert.equal(intakeText.kind, 'intake'); assert.equal(intakeText.status, 'simulated');
assert.match(intakeText.body, /new-patient questions/);
assert.match(intakeText.body, /\?onboard=thin-[a-zA-Z0-9-]+\.\[link\] Reply STOP/);
assert.ok(!/[a-f0-9]{64}/.test(intakeText.body), 'stored text must not hold the link token');
assert.ok(!intakeText.body.includes('Emery'), 'texts never name the patient');
assert.equal(summary.texts.reminder.status, 'scheduled');
assert.equal(summary.texts.reminder.remindAt, new Date(Date.parse(slots[0].startsAt) - 30 * 60_000).toISOString());
// Staff views never include link hashes.
const staffView = await (await fetch(`${origin}/api/demo?view=staff&requestId=${booked.requestId}`, { headers: { cookie } })).json();
assert.equal(JSON.stringify(staffView).includes('textLinks'), false);

// Staff can resend the link; a patient who asked to stop gets nothing more.
assert.equal((await options('text-forms-link', { requestId: booked.requestId })).messages[0].status, 'simulated');
await options('text-opt-out', { requestId: booked.requestId });
assert.equal((await options('text-forms-link', { requestId: booked.requestId })).messages[0].status, 'opted-out');
await options('text-opt-in', { requestId: booked.requestId });
await options('text-forms-link', { requestId: booked.requestId }, 429);

// The reminder job: make the reminder due, run the Worker's scheduled handler, and check the simulated text.
sql(`UPDATE text_reminders SET remind_at = '${new Date(Date.now() - 60_000).toISOString()}', appointment_at = '${new Date(Date.now() + 29 * 60_000).toISOString()}' WHERE request_id = '${booked.requestId}'`);
// The saved slot no longer matches the moved time, so the job cancels it rather than texting a stale time.
assert.equal((await fetch(`${origin}/cdn-cgi/handler/scheduled`)).status, 200);
summary = await options('summary', { requestId: booked.requestId });
assert.equal(summary.texts.reminder.status, 'cancelled');
const start = slots[0].startsAt;
sql(`UPDATE text_reminders SET status = 'scheduled', remind_at = '${new Date(Date.now() - 60_000).toISOString()}', appointment_at = '${start}' WHERE request_id = '${booked.requestId}'`);
// Too early for this real slot would normally wait; remind_at is in the past, the start is in the future: send.
assert.equal((await fetch(`${origin}/cdn-cgi/handler/scheduled`)).status, 200);
for (let i = 0; i < 20 && summary.texts.reminder.status !== 'simulated'; i++) { await new Promise(r => setTimeout(r, 250)); summary = await options('summary', { requestId: booked.requestId }); }
assert.equal(summary.texts.reminder.status, 'simulated');
const reminder = summary.texts.messages.find(m => m.kind === 'reminder');
assert.match(reminder.body, /Reminder: your appointment is .* at .* Your forms are not finished yet: .*\[link\] Reply STOP/);
// Running the job again does not text twice.
await fetch(`${origin}/cdn-cgi/handler/scheduled`);
await new Promise(r => setTimeout(r, 500));
assert.equal((await options('summary', { requestId: booked.requestId })).texts.messages.filter(m => m.kind === 'reminder').length, 1);

// A link from a text opens and completes the patient's forms; an expired one does not.
const textToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
const setLink = expiresAt => sql(`UPDATE intake_requests SET data_json = json_set(data_json, '$.textLinks', json('${JSON.stringify([{ tokenHash: createHash('sha256').update(textToken).digest('hex'), expiresAt }])}')) WHERE id = '${booked.requestId}'`);
setLink(new Date(Date.now() - 1000).toISOString());
await demo('onboardingStart', { requestId: booked.requestId, token: textToken }, 404, '');
setLink(new Date(Date.now() + 3_600_000).toISOString());
assert.equal((await demo('onboardingStart', { requestId: booked.requestId, token: textToken }, 200, '')).onboarding, 'pending');
const forms = { membership: 'member', agreement: '', coverage: 'self-pay', questionnaire: encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(k => [k, 'None reported'])), specialtyAnswers), consent: true, signature: 'Emery Example', formsVersion: p.formsVersion };
assert.equal((await demo('onboard', { requestId: booked.requestId, token: textToken, onboarding: forms }, 200, '')).onboarding, 'complete');
assert.equal((await options('summary', { requestId: booked.requestId })).texts.messages.length >= 1, true);
await options('text-forms-link', { requestId: booked.requestId }, [409, 429]);

// A signed-out caller cannot use the Twilio webhook, and it is refused until Twilio is configured.
const hook = await fetch(`${origin}/api/texts/inbound`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'From=%2B12125550177&Body=STOP' });
assert.ok([403, 503].includes(hook.status));

// The practice switches to email and text, one day before. The patient above keeps the plan they agreed to.
const { practice: before } = await (await fetch(`${origin}/api/demo`)).json();
await demo('publish', { practice: { ...before, options: { ...before.options, messageChannel: 'fax' } } }, 422);
const { practice: both } = await demo('publish', { practice: { ...before, options: { ...before.options, messageChannel: 'both', reminderLeadMinutes: 1440 } } });
assert.deepEqual((await options('summary', { requestId: booked.requestId })).texts.plan, plan);
slots = (await demo('availability', { intake: { ...booking('Quinn Example', ''), revision: both.revision } })).slots;
const last = slots.at(-1);
const twoWays = await demo('submit', { intake: { ...booking('Quinn Example', last.id), revision: both.revision }, textConsent: true }, 201, '');
assert.deepEqual(twoWays.texts.plan, { channels: ['text', 'email'], leadMinutes: 1440 });
let sent = (await options('summary', { requestId: twoWays.requestId })).texts;
assert.equal(sent.reminder.remindAt, new Date(Date.parse(last.startsAt) - 86_400_000).toISOString());
assert.deepEqual(sent.messages.map(m => `${m.kind} ${m.channel} ${m.status}`).sort(), ['intake email simulated', 'intake text simulated']);
const email = sent.messages.find(m => m.channel === 'email');
assert.match(email.body, /^Please answer your new-patient questions/);
assert.ok(!/[a-f0-9]{64}|STOP|Quinn/.test(email.body));
// A STOP text reply stops texts only; staff can stop both.
await options('text-opt-out', { requestId: twoWays.requestId });
assert.deepEqual((await options('text-forms-link', { requestId: twoWays.requestId })).messages.map(m => m.status), ['opted-out', 'opted-out']);
sent = (await options('summary', { requestId: twoWays.requestId })).texts;
assert.equal(sent.optedOut, true); assert.deepEqual(sent.stopped, ['text', 'email']);
await options('text-opt-in', { requestId: twoWays.requestId });

// Email only: an existing patient gives an address with the agreement, and a bad address gets no messages.
const { practice: byEmail } = await demo('publish', { practice: { ...both, options: { ...both.options, bookingMode: 'request', messageChannel: 'email' } } });
const existing = (name, messageEmail) => demo('submit', { intake: { ...booking(name, slots[0].id), kind: 'existing', email: '', address: '', revision: byEmail.revision }, textConsent: true, messageEmail }, 201, '');
assert.equal((await existing('Reese Example', 'not an address')).texts.plan, null);
const mailed = await existing('Rory Example', 'rory@example.com');
assert.deepEqual(mailed.texts.plan, { channels: ['email'], leadMinutes: 1440 });
assert.deepEqual((await options('summary', { requestId: mailed.requestId })).texts.messages.map(m => m.channel), ['email']);

// Restore the default practice behavior for later checks.
const { practice: current } = await (await fetch(`${origin}/api/demo`)).json();
await demo('publish', { practice: { ...current, options: { ...current.options, bookingMode: 'request', textMessages: false, messageChannel: 'text', reminderLeadMinutes: 30 } } });
console.log('Texts smoke passed: opt-in, simulated forms link, redaction, opt-out, resend limit, the reminder job, email, both channels and the chosen send time.');
