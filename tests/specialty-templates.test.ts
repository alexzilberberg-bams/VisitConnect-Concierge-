import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeQuestionnaire, questionnaireKeys, readQuestionnaire, draftSpecialtyAnswers } from '../lib/questionnaires.ts';
import { emptyIntake, initialPractice, demoSlots, validateIntake, publishPractice, type Practice } from '../lib/demo.ts';
import { defaultPracticeOptions, readPracticeOptions } from '../lib/practice-options.ts';
import { languages } from '../lib/demo.ts';
import { matchTemplateServices, specialtyTemplateIds, specialtyTemplates, starterScheduling, suggestedReferralServices } from '../lib/specialty-templates.ts';
import { getEligibleDoctors } from '../lib/scheduling.ts';

const general = Object.fromEntries(questionnaireKeys.map(key => [key, 'None reported']));
const cardioAnswers = Object.fromEntries(specialtyTemplates.cardiology.questions.map(q => [q.key, 'None']));
const withTemplate = (template: 'cardiology'): Practice => ({ ...initialPractice, options: { ...defaultPracticeOptions, billingModel: 'insurance', specialtyTemplate: template } });
const intake = (questionnaire: string) => ({ ...emptyIntake(), name: 'Taylor Demo', dob: '1990-01-01', phone: '2125550142', email: 'taylor@example.com', address: '123 Fictional Street', specialtyId: 'spec-cardio', serviceId: 'svc-cardio-consult', doctorId: 'prov-204', slotId: demoSlots('prov-204')[0].id, coverage: 'insurance' as const, carrier: 'Aetna', memberId: 'DEMO-123', referral: 'Dr. Referring', consent: true, signature: 'Taylor Demo', formsVersion: initialPractice.formsVersion, revision: initialPractice.revision, idempotencyKey: 'demo-specialty-template-0001', questionnaire });

test('starter setup is off by default and only accepts known templates', () => {
  assert.equal(defaultPracticeOptions.specialtyTemplate, '');
  assert.equal(publishPractice(initialPractice, initialPractice).options?.specialtyTemplate, '');
  assert.equal(readPracticeOptions({ specialtyTemplate: 'cardiology' }).specialtyTemplate, 'cardiology');
  assert.throws(() => readPracticeOptions({ specialtyTemplate: 'neurology' }), /specialty starter/);
});

test('every template has complete question text in all five patient languages', () => {
  for (const id of specialtyTemplateIds) {
    const t = specialtyTemplates[id];
    assert.equal(t.sectionTitle.length, languages.length);
    assert.ok(t.questions.length >= 3 && t.services.length >= 4, id);
    for (const q of t.questions) assert.ok(q.text.every(text => text.trim().length > 10), `${id}.${q.key}`);
    assert.equal(new Set(t.questions.map(q => q.key)).size, t.questions.length);
  }
});

test('with a template on, appointment requests must include its answers; with it off, they must not', () => {
  const plain = encodeQuestionnaire(general);
  const cardio = encodeQuestionnaire(general, { template: 'cardiology', answers: cardioAnswers });
  assert.deepEqual(validateIntake(initialPractice, intake(plain)), []);
  assert.ok(validateIntake(initialPractice, intake(cardio)).includes('questionnaireError'));
  const practice = withTemplate('cardiology');
  assert.deepEqual(validateIntake(practice, intake(cardio)), []);
  assert.ok(validateIntake(practice, intake(plain)).includes('questionnaireError'));
  assert.ok(validateIntake(practice, intake(encodeQuestionnaire(general, { template: 'cardiology', answers: { ...cardioAnswers, device: ' ' } }))).includes('questionnaireError'));
  assert.ok(validateIntake(practice, intake(encodeQuestionnaire(general, { template: 'cardiology', answers: { ...cardioAnswers, extra: 'x' } }))).includes('questionnaireError'));
  assert.ok(validateIntake(practice, intake(encodeQuestionnaire(general, { template: 'dermatology', answers: cardioAnswers }))).includes('questionnaireError'));
});

test('saved records keep their specialty answers for staff and the forms PDF', () => {
  const saved = readQuestionnaire(encodeQuestionnaire(general, { template: 'cardiology', answers: cardioAnswers }));
  assert.deepEqual(saved?.specialty, { template: 'cardiology', answers: cardioAnswers });
  assert.deepEqual(draftSpecialtyAnswers(encodeQuestionnaire(general, { template: 'cardiology', answers: cardioAnswers }), 'dermatology'), Object.fromEntries(specialtyTemplates.dermatology.questions.map(q => [q.key, ''])));
});

test('template services are matched to the practice’s EMR-mapped services by name', () => {
  const matches = matchTemplateServices(initialPractice.scheduling, specialtyTemplates.cardiology);
  assert.equal(matches.find(m => m.service.key === 'stress')?.practiceServiceId, 'svc-stress');
  assert.equal(matches.find(m => m.service.key === 'echo')?.practiceServiceId, null);
  assert.ok(suggestedReferralServices(initialPractice.scheduling, specialtyTemplates.cardiology).length > 0);
});

test('starter scheduling for a new practice hides services until they are mapped to the EMR', () => {
  const config = starterScheduling('gastroenterology', [{ name: 'Dr. Test One', emrId: '901' }, { name: 'Dr. Test Two', emrId: '902', acceptsNewPatients: false }], { consult: '55' });
  const consult = config.specialties[0].services.find(s => s.id.endsWith('-consult'))!;
  assert.equal(consult.emrId, '55');
  assert.equal(consult.visible, true);
  assert.ok(config.specialties[0].services.filter(s => s !== consult).every(s => !s.visible && s.emrId.startsWith('UNMAPPED-')));
  assert.deepEqual(getEligibleDoctors(config, 'new', config.specialties[0].id, consult.id).map(d => d.name), ['Dr. Test One']);
  assert.throws(() => starterScheduling('cardiology', []), /at least one doctor/);
});

test('the concierge template covers membership primary care', () => {
  const template = specialtyTemplates.concierge;
  assert.equal(specialtyTemplateIds[0], 'concierge');
  for (const key of ['meet', 'annual', 'same-day', 'telehealth', 'house-call']) assert.ok(template.services.some(s => s.key === key), key);
  assert.ok(template.services.every(s => !s.referralSuggested));
  assert.ok(template.practiceProvides.some(item => /membership agreement/i.test(item)));
  const scheduling = starterScheduling('concierge', [{ name: 'Dr. Fictional Concierge', emrId: '1934' }], { annual: '2' });
  assert.equal(scheduling.specialties[0].services.length, template.services.length);
  assert.deepEqual(scheduling.specialties[0].services.filter(s => s.visible).map(s => s.name), ['Annual comprehensive physical']);
});
