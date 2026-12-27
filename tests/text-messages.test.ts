import test from 'node:test';
import assert from 'node:assert/strict';
import { addTextLink, appointmentStart, e164, intakeTextBody, onboardingUrl, readTextProvider, redactLink, reminderAt, reminderDecision, reminderTextBody, textKeyword, textLinkExpiry, textLinkValid, twilioMessageForm, twilioSignature, verifyTwilioSignature, MAX_TEXT_LINKS } from '../lib/text-messages.ts';
import { defaultPracticeOptions, readPracticeOptions } from '../lib/practice-options.ts';

const token = 'a'.repeat(64);
const link = onboardingUrl('https://visitconnect.example', 'thin-0123456789abcdef', token);

test('text messages are off by default and switch on in Practice setup', () => {
  assert.equal(defaultPracticeOptions.textMessages, false);
  assert.equal(readPracticeOptions({ textMessages: true }).textMessages, true);
  assert.equal(readPracticeOptions({}, { textMessages: true }).textMessages, true);
  assert.throws(() => readPracticeOptions({ textMessages: 'yes' }), /text message/);
});

test('only US mobile numbers are texted, in E.164 form', () => {
  assert.equal(e164('(212) 555-0142'), '+12125550142');
  assert.equal(e164('1-212-555-0142'), '+12125550142');
  assert.equal(e164('+1 212 555 0142'), '+12125550142');
  assert.equal(e164('112-555-0142'), null);
  assert.equal(e164('555-0142'), null);
  assert.equal(e164('+44 20 7946 0958'), null);
  assert.equal(e164(undefined), null);
});

test('the forms text carries only the practice name and a link', () => {
  const body = intakeTextBody('en', 'Lakeview Heart Associates', 'new', link);
  assert.match(body, /^Lakeview Heart Associates: please answer your new-patient questions before your visit: https:\/\/visitconnect\.example\/\?onboard=thin-0123456789abcdef\.a{64} Reply STOP to opt out\.$/);
  assert.match(intakeTextBody('es', 'Clínica', 'existing', link), /formularios.*STOP/);
  assert.match(intakeTextBody('xx', 'Clinic', 'new', link), /Reply STOP/);
  for (const language of ['en', 'es', 'pt', 'ru', 'ht']) assert.ok(intakeTextBody(language, 'Clinic', 'new', link).includes(link));
});

test('the reminder gives the local time and links to forms only while they are open', () => {
  const at = '2026-12-07T15:00:00.000Z'; // 10:00 AM in New York
  assert.equal(reminderTextBody('en', 'Clinic', at, false), 'Clinic: Reminder: your appointment is today at 10:00 AM. Reply STOP to opt out.');
  assert.equal(reminderTextBody('en', 'Clinic', at, true, link), `Clinic: Reminder: your appointment is today at 10:00 AM. Your forms are not finished yet: ${link} Reply STOP to opt out.`);
  assert.ok(!reminderTextBody('en', 'Clinic', at, true).includes('forms'));
  assert.match(reminderTextBody('es', 'Clinic', at, false), /10:00/);
});

test('stored copies of a text never hold a working link token', () => {
  const body = intakeTextBody('en', 'Clinic', 'new', link);
  const stored = redactLink(body);
  assert.ok(!stored.includes(token));
  assert.match(stored, /\?onboard=thin-0123456789abcdef\.\[link\]/);
});

test('the reminder is due 30 minutes before the appointment and never after it starts', () => {
  const appointmentAt = '2026-12-07T15:00:00.000Z';
  const row = { remindAt: reminderAt(appointmentAt), appointmentAt };
  assert.equal(row.remindAt, '2026-12-07T14:30:00.000Z');
  assert.equal(reminderDecision(row, new Date('2026-12-07T14:29:59Z')), 'wait');
  assert.equal(reminderDecision(row, new Date('2026-12-07T14:30:00Z')), 'send');
  assert.equal(reminderDecision(row, new Date('2026-12-07T14:59:00Z')), 'send');
  assert.equal(reminderDecision(row, new Date('2026-12-07T15:00:00Z')), 'late');
  assert.equal(appointmentStart('prov-204|2026-12-07T15:00:00.000Z'), appointmentAt);
  assert.equal(appointmentStart('forged'), null);
});

test('text links expire two hours after the appointment, within 30 days', () => {
  const now = new Date('2026-12-06T12:00:00Z');
  assert.equal(textLinkExpiry('2026-12-07T15:00:00.000Z', now), '2026-12-07T17:00:00.000Z');
  assert.equal(textLinkExpiry('2027-06-01T15:00:00.000Z', now), '2027-01-05T12:00:00.000Z');
  assert.equal(textLinkExpiry(null, now), '2027-01-05T12:00:00.000Z');
  // A link sent just before a visit still works for at least an hour.
  assert.equal(textLinkExpiry('2026-12-06T10:00:00.000Z', now), '2026-12-06T13:00:00.000Z');
  const links = addTextLink([], { tokenHash: 'h1', expiresAt: '2026-12-07T17:00:00.000Z' }, now);
  assert.ok(textLinkValid(links, 'h1', now));
  assert.ok(!textLinkValid(links, 'h2', now));
  assert.ok(!textLinkValid(links, 'h1', new Date('2026-12-07T17:00:01Z')));
  // Each text has its own link; the oldest drop off after five, and expired ones are removed.
  let many = links;
  for (let i = 2; i <= 7; i++) many = addTextLink(many, { tokenHash: `h${i}`, expiresAt: '2026-12-07T17:00:00.000Z' }, now);
  assert.equal(many.length, MAX_TEXT_LINKS);
  assert.ok(!textLinkValid(many, 'h1', now) && textLinkValid(many, 'h7', now));
  assert.deepEqual(addTextLink(many, { tokenHash: 'h8', expiresAt: '2026-12-09T00:00:00.000Z' }, new Date('2026-12-08T00:00:00Z')).map(l => l.tokenHash), ['h8']);
});

test('STOP and START keywords are recognized', () => {
  for (const word of ['STOP', 'stop', ' Stop. ', 'UNSUBSCRIBE', 'cancel', 'END', 'quit', 'STOPALL']) assert.equal(textKeyword(word), 'stop');
  for (const word of ['START', 'unstop', 'Yes']) assert.equal(textKeyword(word), 'start');
  assert.equal(textKeyword('HELP'), 'help');
  assert.equal(textKeyword('please stop texting'), null);
  assert.equal(textKeyword(''), null);
});

test('the demo and unconfigured deployments only simulate texts', () => {
  const twilio = { TWILIO_ACCOUNT_SID: `AC${'0'.repeat(32)}`, TWILIO_AUTH_TOKEN: 'secret', TWILIO_FROM_NUMBER: '+12125550100' };
  assert.equal(readTextProvider(twilio, true).mode, 'simulated');
  assert.equal(readTextProvider({}, false).mode, 'simulated');
  assert.equal(readTextProvider({ ...twilio, TWILIO_ACCOUNT_SID: 'bad' }, false).mode, 'simulated');
  const live = readTextProvider(twilio, false);
  assert.equal(live.mode, 'twilio');
  if (live.mode !== 'twilio') return;
  assert.equal(twilioMessageForm(live, '+12125550142', 'Hi').get('From'), '+12125550100');
  const viaService = readTextProvider({ ...twilio, TWILIO_FROM_NUMBER: '', TWILIO_MESSAGING_SERVICE_SID: `MG${'1'.repeat(32)}` }, false);
  assert.equal(viaService.mode, 'twilio');
  if (viaService.mode === 'twilio') assert.equal(twilioMessageForm(viaService, '+12125550142', 'Hi').get('MessagingServiceSid'), `MG${'1'.repeat(32)}`);
});

test('Twilio webhook signatures are checked', async () => {
  // Example from Twilio's security documentation.
  const url = 'https://mycompany.com/myapp.php?foo=1&bar=2';
  const params = { CallSid: 'CA1234567890ABCDE', Caller: '+12349013030', Digits: '1234', From: '+12349013030', To: '+18005551212' };
  assert.equal(await twilioSignature(url, params, '12345'), '0/KCTR6DLpKmkAf8muzZqo1nDgQ=');
  assert.ok(await verifyTwilioSignature(url, params, '0/KCTR6DLpKmkAf8muzZqo1nDgQ=', '12345'));
  assert.ok(!await verifyTwilioSignature(url, { ...params, Digits: '9999' }, '0/KCTR6DLpKmkAf8muzZqo1nDgQ=', '12345'));
  assert.ok(!await verifyTwilioSignature(url, params, null, '12345'));
  assert.ok(!await verifyTwilioSignature(url, params, '0/KCTR6DLpKmkAf8muzZqo1nDgQ=', ''));
});
