import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeQuestionnaire, questionnaireKeys } from '../lib/questionnaires.ts';
import { emptyIntake, initialPractice, demoSlots, validateIntake, createHandoff, relevantIntake, correctionStep, signedByExpectedPerson, publishPractice, type Practice } from '../lib/demo.ts';
import { defaultPracticeOptions, readPracticeOptions } from '../lib/practice-options.ts';
import { t } from '../lib/i18n.ts';
import { relationships, languages } from '../lib/demo.ts';

const familyOn: Practice = { ...initialPractice, options: { ...defaultPracticeOptions, billingModel: 'insurance', familyBooking: true } };
const child = () => ({ ...emptyIntake(), bookingFor: 'other' as const, contactName: 'Maria Lopez', contactRelationship: 'parent' as const, name: 'Sofia Lopez', dob: '2018-05-02', phone: '2125550142', email: 'maria@example.com', address: '123 Fictional Street', specialtyId: 'spec-primary-care', serviceId: 'svc-sick', doctorId: 'prov-101', slotId: demoSlots('prov-101')[0].id, coverage: 'insurance' as const, carrier: 'Aetna', memberId: 'DEMO-123', consent: true, signature: 'Maria Lopez', formsVersion: initialPractice.formsVersion, revision: initialPractice.revision, idempotencyKey: 'demo-family-booking-0001', questionnaire: encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(k => [k, 'None reported']))) });

test('family booking is off by default and saved with the practice options', () => {
  assert.equal(defaultPracticeOptions.familyBooking, false);
  assert.equal(readPracticeOptions({ familyBooking: true }).familyBooking, true);
  assert.throws(() => readPracticeOptions({ familyBooking: 'yes' }), /family booking/);
  assert.equal(publishPractice(initialPractice, initialPractice).options?.familyBooking, false);
});

test('a parent can request a visit for a child and signs with their own name', () => {
  assert.deepEqual(validateIntake(familyOn, child()), []);
  const record = createHandoff(familyOn, child());
  assert.equal(record.name, 'Sofia Lopez');
  assert.equal(record.contactName, 'Maria Lopez');
  assert.equal(record.contactRelationship, 'parent');
  assert.ok(signedByExpectedPerson(record));
  assert.ok(validateIntake(familyOn, { ...child(), signature: 'Sofia Lopez' }).includes('consentError'));
});

test('requests for someone else are refused while the practice has it off, or with missing contact details', () => {
  assert.ok(validateIntake(initialPractice, child()).includes('contactError'));
  for (const bad of [{ contactName: 'Maria' }, { contactRelationship: '' as const }, { contactRelationship: 'neighbor' as any }, { contactName: 'Sofia Lopez', signature: 'Sofia Lopez' }]) {
    assert.ok(validateIntake(familyOn, { ...child(), ...bad }).includes('contactError'), JSON.stringify(bad));
  }
  assert.ok(validateIntake(familyOn, { ...child(), bookingFor: 'neighbor' as any }).includes('invalid'));
  assert.equal(correctionStep(['contactError']), 1);
});

test('booking for yourself is unchanged and drops any stale contact details', () => {
  const self = { ...child(), bookingFor: 'self' as const, name: 'Maria Lopez', dob: '1985-01-01', signature: 'Maria Lopez' };
  assert.deepEqual(validateIntake(initialPractice, self), []);
  const cleaned = relevantIntake(self);
  assert.equal(cleaned.contactName, '');
  assert.equal(cleaned.contactRelationship, '');
});

test('relationship and family booking text exists in every patient language', () => {
  for (const language of languages) for (const key of [...relationships, 'whoFor', 'forMe', 'forOther', 'contactName', 'relationship', 'patientName', 'patientDob', 'yourPhone', 'yourEmail', 'signatureOther', 'onBehalfNote', 'requestedBy', 'contactError'] as const) assert.ok(t(language, key).length > 1, `${language}.${key}`);
});
