import test from 'node:test';
import assert from 'node:assert/strict';
import { addTextLink, appointmentStart, channelsOf, contactHash, e164, emailAddress, emailSubject, leadText, messagePlanOf, pauboxMessage, reachableChannels, readEmailProvider, reminderLeadOptions, intakeTextBody, onboardingUrl, readTextProvider, redactLink, reminderAt, reminderDecision, reminderTextBody, textKeyword, textLinkExpiry, textLinkValid, twilioMessageForm, twilioSignature, verifyTwilioSignature, MAX_TEXT_LINKS } from '../lib/text-messages.ts';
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
  const at = '2026-12-07T15:00:00.000Z', now = new Date('2026-12-07T14:30:00Z'); // 10:00 AM in New York
  assert.equal(reminderTextBody('en', 'Clinic', at, false, { now }), 'Clinic: Reminder: your appointment is today at 10:00 AM. Reply STOP to opt out.');
  assert.equal(reminderTextBody('en', 'Clinic', at, true, { link, now }), `Clinic: Reminder: your appointment is today at 10:00 AM. Your forms are not finished yet: ${link} Reply STOP to opt out.`);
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

test('the practice chooses the channel and the send time', () => {
  assert.equal(defaultPracticeOptions.messageChannel, 'text');
  assert.equal(defaultPracticeOptions.reminderLeadMinutes, 30);
  const o = readPracticeOptions({ messageChannel: 'both', reminderLeadMinutes: 1440 });
  assert.deepEqual([o.messageChannel, o.reminderLeadMinutes], ['both', 1440]);
  assert.throws(() => readPracticeOptions({ messageChannel: 'fax' as 'text' }), /text message, email or both/);
  for (const bad of [0, 31, -30, '30', null]) assert.throws(() => readPracticeOptions({ reminderLeadMinutes: bad }), /reminder/);
  for (const minutes of reminderLeadOptions) for (const language of ['en', 'es', 'pt', 'ru', 'ht'] as const) assert.ok(leadText(minutes, language));
  assert.equal(reminderAt('2026-12-07T15:00:00.000Z', 1440), '2026-12-06T15:00:00.000Z');
  assert.deepEqual(channelsOf('both'), ['text', 'email']);
});

test('a patient keeps the channels and time they agreed to', () => {
  assert.equal(messagePlanOf({}), null);
  assert.deepEqual(messagePlanOf({ textConsentAt: 'x' }), { channels: ['text'], leadMinutes: 30 });
  assert.deepEqual(messagePlanOf({ textConsentAt: 'x', messagePlan: { channels: ['email'], leadMinutes: 60 } }), { channels: ['email'], leadMinutes: 60 });
  assert.deepEqual(reachableChannels(['text', 'email'], { phone: '555-0142', email: 'a@example.com' }), ['email']);
  assert.deepEqual(reachableChannels(['text', 'email'], { phone: '(212) 555-0142', email: '' }), ['text']);
  for (const bad of ['', 'a@b', 'a b@example.com', 'a@example.com,b@example.com', 'a@example.com\r\nBcc: b@example.com']) assert.equal(emailAddress(bad), null, bad);
});

test('a reminder sent on an earlier day gives the date', () => {
  const at = '2026-12-08T03:00:00.000Z', now = new Date('2026-12-06T15:00:00Z'); // 10:00 PM on Monday, December 7 in New York
  assert.match(reminderTextBody('en', 'Clinic', at, false, { now }), /your appointment is on Monday, December 7 at 10:00 PM\./);
  assert.match(reminderTextBody('es', 'Clinic', at, false, { now }), /su cita es el 7 de diciembre a las/);
  assert.match(reminderTextBody('ht', 'Clinic', at, false, { now }), /randevou w se 7 desanm a/);
  assert.match(reminderTextBody('en', 'Clinic', at, false, { now: new Date('2026-12-07T15:00:00Z') }), /is today at 10:00 PM/);
});

test('emails carry the same facts as texts, without STOP', () => {
  const body = intakeTextBody('en', 'Clinic', 'new', link, 'email');
  assert.ok(body.startsWith('Please answer your new-patient questions before your visit: https://'));
  assert.match(body, /\n\nClinic\n\nThis is an automated message\. To stop these emails, please call the office\.$/);
  for (const language of ['en', 'es', 'pt', 'ru', 'ht']) assert.ok(!intakeTextBody(language, 'Clinic', 'new', link, 'email').includes('STOP'));
  assert.equal(emailSubject('en', 'Clinic', 'reminder'), 'Clinic: appointment reminder');
  assert.ok(!redactLink(body).includes(token));
});

test('emails are simulated unless Paubox is set up for real patients', async () => {
  const keys = { PAUBOX_API_KEY: 'key', EMAIL_FROM_ADDRESS: 'visits@clinic.example' };
  assert.equal(readEmailProvider(keys, true).mode, 'simulated-email');
  assert.equal(readEmailProvider({}, false).mode, 'simulated-email');
  assert.equal(readEmailProvider({ ...keys, EMAIL_FROM_ADDRESS: 'not an address' }, false).mode, 'simulated-email');
  assert.equal(readEmailProvider(keys, false).mode, 'paubox');
  const { message, ...tracking } = pauboxMessage('visits@clinic.example', 'Clinic "A" <x>\r\nBcc: y', 'p@example.com', 'Hi\nthere', 'Body').data;
  assert.deepEqual(message.headers, { subject: 'Hi there', from: '"Clinic A x Bcc: y" <visits@clinic.example>' });
  assert.deepEqual(message.recipients, ['p@example.com']);
  assert.deepEqual(tracking, { override_open_tracking: false, override_link_tracking: false });
  assert.equal(await contactHash('email', 'P@Example.com'), await contactHash('email', 'p@example.com'));
});
