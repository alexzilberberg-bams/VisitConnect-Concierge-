import test from 'node:test';
import assert from 'node:assert/strict';
import { conciergeDemoPractice as p, sampleMembershipAgreement } from '../lib/concierge-demo.ts';
import { createHandoff, demoSlots, emptyIntake, publishPractice, validateIntake } from '../lib/demo.ts';
import { encodeQuestionnaire, questionnaireKeys } from '../lib/questionnaires.ts';
import { specialtyTemplates } from '../lib/specialty-templates.ts';
import { readPracticeOptions } from '../lib/practice-options.ts';

const now = new Date('2026-12-17T12:00:00Z');

test('the demo practice is a fictional hybrid concierge practice mapped to the athenahealth sandbox', () => {
  assert.equal(p.options?.billingModel, 'hybrid');
  assert.equal(p.options?.specialtyTemplate, 'concierge');
  assert.equal(p.options?.athenaScheduling, false, 'athenahealth stays off until turned on in Practice setup');
  assert.deepEqual(p.scheduling.doctors.map(d => d.emrId), ['1934', '1932', '2137']);
  assert.ok(p.scheduling.specialties[0].services.every(s => s.emrId === '2'));
  assert.match(sampleMembershipAgreement, /not health insurance/);
  assert.match(sampleMembershipAgreement, /fictional demo text/);
  assert.deepEqual(readPracticeOptions(p.options), p.options, 'demo options pass the publish rules');
  assert.equal(publishPractice(p, p).options?.membershipAgreement, sampleMembershipAgreement);
});

test('a prospective member can book a meet-the-doctor visit and accept the sample agreement', () => {
  const doctor = p.scheduling.doctors[0];
  const answers = encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(key => [key, 'None reported'])), { template: 'concierge', answers: Object.fromEntries(specialtyTemplates.concierge.questions.map(q => [q.key, 'Prevention'])) });
  const d = { ...emptyIntake(), questionnaire: answers, name: 'Jordan Example', dob: '1970-02-03', phone: '5615550101', email: 'jordan@example.com', address: '1 Example Lane, Boca Raton, FL 33432', specialtyId: 'hl-demo-concierge', serviceId: 'hl-demo-meet', doctorId: doctor.id, slotId: demoSlots(doctor.id, now)[0].id, membership: 'joining' as const, coverage: 'self-pay' as const, consent: true, signature: 'Jordan Example', formsVersion: p.formsVersion, revision: p.revision, idempotencyKey: 'h1234567-1234-1234-1234-123456789012' };
  assert.deepEqual(validateIntake(p, d, now), ['agreementError']);
  const handoff = createHandoff(p, { ...d, agreement: 'accepted' }, now);
  assert.equal(handoff.membershipStatus, 'wants-to-join');
  assert.equal(handoff.membershipAgreement?.acceptedBy, 'Jordan Example');
  assert.equal(handoff.emr, 'Athena');
});
