import { encodeQuestionnaire, questionnaireKeys } from '../lib/questionnaires.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { backOnRhythmPractice as p } from '../lib/back-on-rhythm.ts';
import { emptyIntake, demoSlots, createHandoff, publishPractice } from '../lib/demo.ts';

test('Back on Rhythm consultation creates a guarded TRIARQ demo handoff', () => {
  const doctor = p.scheduling.doctors[0];
  const d = { ...emptyIntake(), membership: 'member' as const, questionnaire: encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(key => [key, 'None reported']))), name: 'Taylor Demo', dob: '1990-01-01', phone: '2125550142', email: 'taylor@example.com', address: '123 Fictional Street', specialtyId: 'bor-demo-ep', serviceId: 'bor-demo-consult', doctorId: doctor.id, slotId: demoSlots(doctor.id)[0].id, coverage: 'self-pay' as const, consent: true, signature: 'Taylor Demo', formsVersion: p.formsVersion, revision: p.revision, idempotencyKey: 'demo-bor-test-0001' };
  const handoff = createHandoff(p, d);
  assert.equal(handoff.emr, 'TRIARQ'); assert.equal(handoff.writeMode, 'disabled');
  assert.ok(handoff.mapping?.providerEmrId.startsWith('DEMO-UNMAPPED'));
  assert.equal(p.scheduling.doctors.length, 4);
  assert.ok(!p.scheduling.specialties.some(s => s.name === 'Orthopedics'));
  assert.equal(publishPractice({ ...p, emrVendor: 'Athena' }, p).emrVendor, 'TRIARQ');
});
