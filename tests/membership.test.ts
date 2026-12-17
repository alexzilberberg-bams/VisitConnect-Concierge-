import test from 'node:test';
import assert from 'node:assert/strict';
import { billingModelOf, correctionStep, createHandoff, demoSlots, emptyIntake, initialPractice, isBookingOnly, onboardingErrors, publishPractice, relevantIntake, validateIntake, type Intake, type Practice } from '../lib/demo.ts';
import { defaultPracticeOptions, readPracticeOptions, type BillingModel } from '../lib/practice-options.ts';
import { encodeQuestionnaire, questionnaireKeys } from '../lib/questionnaires.ts';

const now = new Date('2026-11-24T12:00:00Z');
const slot = demoSlots('prov-204', now)[0];
const practice = (billingModel: BillingModel): Practice => ({ ...initialPractice, options: { ...defaultPracticeOptions, billingModel } });
const booking: Intake = { ...emptyIntake(), name: 'Taylor Demo', dob: '1990-01-01', phone: '2125550142', email: 'taylor@example.com', address: '123 Fictional Street', specialtyId: 'spec-cardio', serviceId: 'svc-cardio-consult', doctorId: 'prov-204', slotId: slot.id, revision: initialPractice.revision, idempotencyKey: 'm1234567-1234-1234-1234-123456789012' };
const forms = { questionnaire: encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(key => [key, 'None reported']))), consent: true, signature: 'Taylor Demo', formsVersion: initialPractice.formsVersion };

test('VC Concierge practices are hybrid unless they choose otherwise', () => {
  assert.equal(defaultPracticeOptions.billingModel, 'hybrid');
  assert.equal(billingModelOf({}), 'hybrid');
  assert.equal(readPracticeOptions({ billingModel: 'membership' }).billingModel, 'membership');
  assert.throws(() => readPracticeOptions({ billingModel: 'free' }), /hybrid, membership only or insurance/);
  assert.equal(publishPractice({ ...initialPractice, options: { ...defaultPracticeOptions, billingModel: 'membership' } }, initialPractice).options?.billingModel, 'membership');
});

test('hybrid: the patient says whether they are a member and chooses how the visit is billed', () => {
  const p = practice('hybrid');
  const insured = { ...booking, ...forms, coverage: 'insurance' as const, carrier: 'Aetna', memberId: 'ABC123', referral: 'Dr. Referring, fictional' };
  assert.ok(validateIntake(p, insured, now).includes('membershipError'));
  assert.deepEqual(validateIntake(p, { ...insured, membership: 'member' }, now), []);
  assert.ok(validateIntake(p, { ...booking, ...forms, membership: 'member' }, now).includes('coverageError'));
  const member = createHandoff(p, { ...insured, membership: 'member' }, now);
  assert.equal(member.membershipStatus, 'member-reported');
  assert.equal(member.coverageStatus, 'staff-review-required');
  const joining = createHandoff(p, { ...booking, ...forms, membership: 'joining', coverage: 'self-pay' }, now);
  assert.equal(joining.membershipStatus, 'wants-to-join');
  assert.equal(joining.coverageStatus, 'self-pay');
});

test('membership only: no insurance at booking', () => {
  const p = practice('membership');
  assert.deepEqual(validateIntake(p, { ...booking, ...forms, membership: 'member' }, now), []);
  assert.ok(validateIntake(p, { ...booking, ...forms, membership: 'member', coverage: 'insurance', carrier: 'Aetna', memberId: 'ABC123' }, now).includes('coverageError'));
  assert.ok(validateIntake(p, { ...booking, ...forms }, now).includes('membershipError'));
  const handoff = createHandoff(p, { ...booking, ...forms, membership: 'joining' }, now);
  assert.equal(handoff.coverageStatus, 'membership-only');
  assert.equal(handoff.membershipStatus, 'wants-to-join');
});

test('insurance only: membership is not asked and cannot be sent', () => {
  const p = practice('insurance');
  const insured = { ...booking, ...forms, coverage: 'insurance' as const, carrier: 'Aetna', memberId: 'ABC123', referral: 'Dr. Referring, fictional' };
  assert.deepEqual(validateIntake(p, insured, now), []);
  assert.ok(validateIntake(p, { ...insured, membership: 'member' }, now).includes('membershipError'));
  assert.equal(createHandoff(p, insured, now).membershipStatus, 'not-applicable');
});

test('book first, then membership during onboarding', () => {
  const p = practice('hybrid');
  assert.ok(isBookingOnly(booking));
  assert.ok(!isBookingOnly({ ...booking, membership: 'member' }));
  assert.deepEqual(validateIntake(p, booking, now), []);
  assert.equal(createHandoff(p, booking, now).membershipStatus, 'not-applicable');
  const { membership: _unused, ...saved } = booking; // saved before membership existed
  assert.deepEqual(onboardingErrors(p, saved as Intake, { ...forms, coverage: 'self-pay' }), ['membershipError']);
  assert.deepEqual(onboardingErrors(p, saved as Intake, { ...forms, coverage: 'self-pay', membership: 'member' }), []);
  assert.equal(correctionStep(['membershipError']), 3);
});

test('membership is dropped from requests that are not appointments', () => {
  const question = relevantIntake({ ...booking, membership: 'member', action: 'frontdesk', details: 'Office hours?' });
  assert.equal(question.membership, '');
});

test('staff membership check: demo answers by phone and only for patients who say they are members', async () => {
  const { demoMembershipAdapter, membershipInputFrom, validPaymentDescription } = await import('../lib/practice-options.ts');
  const record = { action: 'schedule', membership: 'member', name: 'Taylor Demo', dob: '1990-01-01', phone: '2125550142' };
  assert.deepEqual(membershipInputFrom(record), { name: 'Taylor Demo', dob: '1990-01-01', phone: '2125550142' });
  assert.equal(membershipInputFrom({ ...record, membership: 'joining' }), null);
  assert.equal(membershipInputFrom({ ...record, action: 'refill' }), null);
  const status = async (phone: string) => (await demoMembershipAdapter.check({ ...record, phone })).status;
  assert.equal(await status('2125550142'), 'active');
  assert.equal(await status('2125550140'), 'lapsed');
  assert.equal(await status('2125550149'), 'past-due');
  assert.equal(await status('2125550148'), 'not-found');
  assert.match((await demoMembershipAdapter.check(record)).message, /Not from your billing system/);
  assert.ok(validPaymentDescription('Membership fee'));
  assert.ok(validPaymentDescription('Non-covered service'));
});

test('people who want to join accept the practice agreement, and the accepted text is kept', async () => {
  const text = 'Fictional membership agreement. Annual fee. Membership is not insurance.';
  const p: Practice = { ...initialPractice, options: { ...defaultPracticeOptions, billingModel: 'hybrid', membershipAgreement: text } };
  const joining = { ...booking, ...forms, membership: 'joining' as const, coverage: 'self-pay' as const };
  assert.ok(validateIntake(p, joining, now).includes('agreementError'));
  assert.equal(correctionStep(['agreementError']), 4);
  const handoff = createHandoff(p, { ...joining, agreement: 'accepted' }, now);
  assert.deepEqual(handoff.membershipAgreement, { text, acceptedAt: now.toISOString(), acceptedBy: 'Taylor Demo' });
  // Members and practices without agreement text are not asked.
  assert.ok(validateIntake(p, { ...joining, membership: 'member', agreement: 'accepted' }, now).includes('agreementError'));
  assert.deepEqual(validateIntake(p, { ...joining, membership: 'member' }, now), []);
  assert.deepEqual(validateIntake(practice('hybrid'), joining, now), []);
  assert.equal(createHandoff(practice('hybrid'), joining, now).membershipAgreement, null);
  // Onboarding after booking asks for it too.
  assert.deepEqual(onboardingErrors(p, booking, { ...forms, coverage: 'self-pay', membership: 'joining' }), ['agreementError']);
  assert.deepEqual(onboardingErrors(p, booking, { ...forms, coverage: 'self-pay', membership: 'joining', agreement: 'accepted' }), []);
  // Insurance-only practices never keep agreement text.
  assert.equal(readPracticeOptions({ billingModel: 'insurance', membershipAgreement: text }).membershipAgreement, '');
  assert.throws(() => readPracticeOptions({ membershipAgreement: 'x'.repeat(12001) }), /under 12,000/);
});
