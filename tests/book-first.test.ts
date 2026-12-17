import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandoff, demoSlots, emptyIntake, initialPractice, isBookingOnly, isOfficeHoliday, onboardingErrors, validateIntake, type Intake } from '../lib/demo.ts';
import { encodeQuestionnaire, questionnaireKeys } from '../lib/questionnaires.ts';

const now = new Date('2026-11-24T12:00:00Z');
const slot = demoSlots('prov-204', now)[0];
const booking: Intake = { ...emptyIntake(), name: 'Taylor Demo', dob: '1990-01-01', phone: '2125550142', email: 'taylor@example.com', address: '123 Fictional Street', specialtyId: 'spec-cardio', serviceId: 'svc-cardio-consult', doctorId: 'prov-204', slotId: slot.id, formsVersion: initialPractice.formsVersion, revision: initialPractice.revision, idempotencyKey: 'demo-book-first-0001' };
const forms = { coverage: 'self-pay' as const, questionnaire: encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(key => [key, 'None reported']))), consent: true, signature: 'Taylor Demo', formsVersion: initialPractice.formsVersion };

test('an appointment can be booked with only the essentials', () => {
  assert.ok(isBookingOnly(booking));
  assert.deepEqual(validateIntake(initialPractice, booking, now), []);
  const handoff = createHandoff(initialPractice, booking, now);
  assert.equal(handoff.onboarding, 'pending');
  assert.equal(handoff.coverageStatus, 'onboarding-pending');
  assert.equal(handoff.signatureAt, '');
  // Identity and the chosen time are still required to book.
  assert.ok(validateIntake(initialPractice, { ...booking, phone: '' }, now).includes('identityError'));
  assert.ok(validateIntake(initialPractice, { ...booking, slotId: 'forged' }, now).includes('slotError'));
});

test('a request that starts onboarding must finish it, and other requests still need consent', () => {
  assert.ok(validateIntake(initialPractice, { ...booking, consent: true }, now).includes('questionnaireError'));
  assert.equal(createHandoff(initialPractice, { ...booking, ...forms }, now).onboarding, 'complete');
  const refill = { ...booking, kind: 'existing' as const, action: 'refill' as const, medication: 'Example 10 mg', pharmacy: 'Example Pharmacy' };
  assert.ok(validateIntake(initialPractice, refill, now).includes('consentError'));
});

test('onboarding after booking checks coverage, questionnaires and the signature', () => {
  assert.deepEqual(onboardingErrors(initialPractice, booking, {}), ['consentError']);
  assert.deepEqual(onboardingErrors(initialPractice, booking, forms), []);
  assert.deepEqual(onboardingErrors(initialPractice, booking, { ...forms, questionnaire: '' }), ['questionnaireError']);
  assert.deepEqual(onboardingErrors(initialPractice, booking, { ...forms, signature: 'Someone Else' }), ['consentError']);
  assert.deepEqual(onboardingErrors(initialPractice, booking, { ...forms, coverage: 'insurance', carrier: 'Aetna', memberId: '' }), ['coverageError', 'referralError']);
  assert.deepEqual(onboardingErrors(initialPractice, booking, { ...forms, coverage: 'insurance', carrier: 'Aetna', memberId: 'DEMO-1', referral: 'Dr. Referring' }), []);
  // The saved time stays valid even after it is no longer offered.
  assert.deepEqual(onboardingErrors(initialPractice, { ...booking, slotId: 'prov-204|2020-01-06T15:00:00.000Z' }, forms), []);
});

test('sample times skip weekends and office holidays like Thanksgiving', () => {
  assert.ok(isOfficeHoliday(new Date('2026-11-26T00:00:00Z')));
  assert.ok(isOfficeHoliday(new Date('2026-11-27T00:00:00Z')));
  assert.ok(isOfficeHoliday(new Date('2026-12-25T00:00:00Z')));
  assert.ok(isOfficeHoliday(new Date('2026-09-07T00:00:00Z')));
  assert.ok(!isOfficeHoliday(new Date('2026-11-25T00:00:00Z')));
  assert.ok(!isOfficeHoliday(new Date('2026-11-30T00:00:00Z')));
  const days = new Set(demoSlots('prov-204', now).map(s => s.startsAt.slice(0, 10)));
  assert.deepEqual([...days], ['2026-11-25', '2026-11-30', '2026-12-01']);
});
