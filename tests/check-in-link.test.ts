import test from 'node:test';
import assert from 'node:assert/strict';
import { challengePassed, checkInClosed, checkInDetails, checkInOf, checkInState, checkInUrl, readCheckInDetails, updatedFields, verifiedCheckInOn } from '../lib/check-in.ts';
import { initialPractice } from '../lib/demo.ts';
import { checkInWord } from '../lib/i18n.ts';
import { defaultPracticeOptions, readPracticeOptions } from '../lib/practice-options.ts';
import { checkInTextBody, redactLink, reminderTextBody } from '../lib/text-messages.ts';

const at = '2026-12-03T15:00:00.000Z';
const booking = { mode: 'instant' as const, slotId: `prov-204|${at}`, bookedAt: '2026-12-01T00:00:00.000Z', emr: { status: 'not-connected' as const } };
const details = { phone: '(212) 555-0177', email: 'casey@example.com', address: '78 Fictional Road', coverage: 'insurance' as const, carrier: 'Aetna', memberId: 'W1234', referral: 'Dr. Referring' };
const patient = { kind: 'new' as const, serviceId: 'svc-cardio-consult' };

test('check-in before the QR code is off by default', () => {
  assert.equal(defaultPracticeOptions.verifiedCheckIn, false);
  assert.equal(verifiedCheckInOn(initialPractice), false);
  assert.equal(readPracticeOptions({ verifiedCheckIn: true }).verifiedCheckIn, true);
  assert.throws(() => readPracticeOptions({ verifiedCheckIn: 'yes' }), /check-in/);
});
test('a booked time can check in, a requested time waits for staff to confirm it', () => {
  assert.deepEqual(checkInOf({ action: 'schedule', booking }), { status: 'waiting', appointmentAt: at });
  assert.equal(checkInState({ action: 'schedule' }), 'unconfirmed');
  assert.equal(checkInState({ action: 'schedule', checkIn: { status: 'verified', appointmentAt: at } }), 'verified');
  assert.equal(checkInOf({ action: 'refill', booking }), null);
});
test('online check-in closes two hours after the appointment starts', () => {
  assert.equal(checkInClosed({ status: 'waiting', appointmentAt: at }, new Date('2026-12-03T17:00:00Z')), false);
  assert.equal(checkInClosed({ status: 'waiting', appointmentAt: at }, new Date('2026-12-03T17:00:01Z')), true);
});
test('the link alone does not open the details', () => {
  const person = { contactRelationship: '' as const, dob: '1981-04-05', phone: '(212) 555-0177' };
  assert.ok(challengePassed(person, '1981-04-05'));
  for (const bad of ['1981-04-06', '', undefined, null, 19810405, '0177']) assert.ok(!challengePassed(person, bad), String(bad));
  const pet = { ...person, contactRelationship: 'owner' as const };
  assert.ok(challengePassed(pet, '0177'));
  assert.ok(!challengePassed(pet, '1981-04-05'));
});
test('corrected details are validated and listed for staff', () => {
  assert.deepEqual(readCheckInDetails(initialPractice, patient, details).errors, []);
  const errors = (patch: object, who: { kind: 'new' | 'existing'; serviceId: string } = patient) => readCheckInDetails(initialPractice, who, { ...details, ...patch }).errors;
  assert.deepEqual(errors({ phone: '12' }), ['contactDetailsError']);
  assert.deepEqual(errors({ email: '' }), ['contactDetailsError']);
  assert.deepEqual(errors({ email: '', address: '' }, { ...patient, kind: 'existing' }), []);
  assert.deepEqual(errors({ carrier: 'Unknown Plan' }), ['coverageError']);
  assert.deepEqual(errors({ referral: ' ' }), ['referralError']);
  assert.deepEqual(readCheckInDetails(initialPractice, patient, null).errors, ['contactDetailsError', 'coverageError']);
  // Switching to self-pay clears the insurance details. Unknown keys such as name are ignored.
  const self = readCheckInDetails(initialPractice, patient, { ...details, coverage: 'self-pay', name: 'Someone Else' });
  assert.deepEqual(self.details, { ...details, coverage: 'self-pay', carrier: '', memberId: '', referral: '' });
  assert.deepEqual(updatedFields(details, self.details), ['coverage', 'carrier', 'memberId', 'referral']);
  assert.deepEqual(updatedFields(details, checkInDetails(details)), []);
});
test('a house call needs an address, and a membership-only practice needs no coverage', () => {
  const existing = { ...patient, kind: 'existing' as const };
  assert.deepEqual(readCheckInDetails(initialPractice, existing, { ...details, address: '' }, 'telehealth').errors, []);
  assert.deepEqual(readCheckInDetails(initialPractice, existing, { ...details, address: '' }, 'house-call').errors, ['contactDetailsError']);
  assert.deepEqual(readCheckInDetails(initialPractice, existing, { ...details, address: 'x'.repeat(201) }, 'house-call').errors, ['contactDetailsError']);
  const membershipOnly = { ...initialPractice, options: { ...defaultPracticeOptions, billingModel: 'membership' as const } };
  const read = readCheckInDetails(membershipOnly, patient, details);
  assert.deepEqual(read.errors, []);
  assert.deepEqual([read.details.coverage, read.details.carrier, read.details.memberId, read.details.referral], ['', '', '', '']);
});
test('telehealth visits and house calls are never promised a QR code', () => {
  const link = checkInUrl('https://demo.example', 'thin-abc', 'a'.repeat(64));
  for (const kind of ['telehealth', 'house-call'] as const) for (const language of ['en', 'es', 'pt', 'ru', 'ht'])
    assert.ok(!/QR/.test(checkInTextBody(language, 'Clinic', link, { visitKind: kind }) + reminderTextBody(language, 'Clinic', at, true, { link, checkIn: true, visitKind: kind })));
  assert.equal(checkInWord('checkInButton', 'telehealth'), 'checkInButtonVisit');
  assert.equal(checkInWord('checkInButton', 'in-person'), 'checkInButton');
  assert.equal(checkInWord('checkInConfirm', 'house-call'), 'checkInConfirm');
});
test('check-in texts carry only the practice name and a link, and stored copies hide the token', () => {
  const link = checkInUrl('https://demo.example', 'thin-abc', 'a'.repeat(64));
  const body = checkInTextBody('en', 'Clinic', link);
  assert.equal(body, `Clinic: please check in before your visit. Confirm your details to get your QR code: ${link} Reply STOP to opt out.`);
  assert.match(redactLink(body), /\/verify#thin-abc\.\[link\] Reply STOP/);
  assert.match(reminderTextBody('en', 'Clinic', at, true, { link, checkIn: true }), /Check in to get your QR code: https/);
  assert.ok(!reminderTextBody('en', 'Clinic', at, false).includes('QR'));
});
