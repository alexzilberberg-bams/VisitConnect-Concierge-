import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeQuestionnaire, questionnaireKeys, readQuestionnaire, fieldLabels, vetQuestionnaireFields, VET_QUESTIONNAIRE_VERSION, QUESTIONNAIRE_VERSION } from '../lib/questionnaires.ts';
import { emptyIntake, initialPractice, demoSlots, validateIntake, createHandoff, relevantIntake, signedByExpectedPerson, petSpeciesList, languages, type Practice } from '../lib/demo.ts';
import { defaultPracticeOptions, readPracticeOptions } from '../lib/practice-options.ts';
import { specialtyTemplates } from '../lib/specialty-templates.ts';
import { t } from '../lib/i18n.ts';

const general = Object.fromEntries(questionnaireKeys.map(k => [k, 'None reported']));
const vetPractice: Practice = { ...initialPractice, options: { ...defaultPracticeOptions, billingModel: 'insurance', practiceType: 'veterinary' } };
const petVisit = () => ({ ...emptyIntake(), bookingFor: 'other' as const, contactRelationship: 'owner' as const, contactName: 'Jordan Rivera', name: 'Biscuit', petSpecies: 'dog' as const, petBreed: 'Beagle', dob: '2020-03-01', phone: '2125550142', email: 'jordan@example.com', address: '123 Fictional Street', specialtyId: 'spec-primary-care', serviceId: 'svc-sick', doctorId: 'prov-101', slotId: demoSlots('prov-101')[0].id, coverage: 'self-pay' as const, consent: true, signature: 'Jordan Rivera', formsVersion: initialPractice.formsVersion, revision: initialPractice.revision, idempotencyKey: 'demo-vet-visit-000001', questionnaire: encodeQuestionnaire(general, undefined, VET_QUESTIONNAIRE_VERSION) });

test('practice type defaults to medical and only accepts medical or veterinary', () => {
  assert.equal(defaultPracticeOptions.practiceType, 'medical');
  assert.equal(readPracticeOptions({ practiceType: 'veterinary' }).practiceType, 'veterinary');
  assert.throws(() => readPracticeOptions({ practiceType: 'dental' }), /practice type/);
});

test('a veterinary request records the owner and the pet, and the owner signs', () => {
  assert.deepEqual(validateIntake(vetPractice, petVisit()), []);
  const record = createHandoff(vetPractice, petVisit());
  assert.equal(record.name, 'Biscuit');
  assert.equal(record.contactName, 'Jordan Rivera');
  assert.equal(record.petSpecies, 'dog');
  assert.ok(signedByExpectedPerson(record));
  assert.equal(readQuestionnaire(record.questionnaire)?.version, VET_QUESTIONNAIRE_VERSION);
});

test('veterinary requests need the owner, the type of animal and the pet questionnaire', () => {
  for (const bad of [{ contactName: 'Jordan' }, { petSpecies: '' as const }, { petSpecies: 'dragon' as any }, { contactRelationship: 'parent' as const }, { bookingFor: 'self' as const }]) assert.ok(validateIntake(vetPractice, { ...petVisit(), ...bad }).includes('petError'), JSON.stringify(bad));
  assert.ok(validateIntake(vetPractice, { ...petVisit(), questionnaire: encodeQuestionnaire(general) }).includes('questionnaireError'));
  assert.ok(validateIntake(vetPractice, { ...petVisit(), signature: 'Biscuit' }).includes('consentError'));
  assert.ok(validateIntake(vetPractice, { ...petVisit(), name: '' }).includes('identityError'));
});

test('medical practices reject pet details and the pet questionnaire', () => {
  const human = { ...petVisit(), bookingFor: 'self' as const, contactName: '', contactRelationship: '' as const, petSpecies: '' as const, petBreed: '', name: 'Jordan Rivera', questionnaire: encodeQuestionnaire(general) };
  assert.deepEqual(validateIntake(initialPractice, human), []);
  assert.ok(validateIntake(initialPractice, { ...human, petSpecies: 'cat' as const }).includes('invalid'));
  assert.ok(validateIntake(initialPractice, { ...human, questionnaire: encodeQuestionnaire(general, undefined, VET_QUESTIONNAIRE_VERSION) }).includes('questionnaireError'));
  assert.equal(relevantIntake({ ...human, petSpecies: 'cat' as const, petBreed: 'x' }).petSpecies, '');
});

test('pet wording, dental and veterinary templates exist in every patient language', () => {
  assert.notEqual(fieldLabels(VET_QUESTIONNAIRE_VERSION).visitGoals, fieldLabels(QUESTIONNAIRE_VERSION).visitGoals);
  for (const values of Object.values(vetQuestionnaireFields)) assert.equal(values.length, languages.length);
  for (const id of ['dental', 'veterinary'] as const) for (const q of specialtyTemplates[id].questions) assert.ok(q.text.every(x => x.length > 10), `${id}.${q.key}`);
  for (const language of languages) for (const key of [...petSpeciesList, 'owner', 'ownerName', 'ownerPhone', 'ownerEmail', 'petName', 'petDob', 'species', 'breed', 'pet', 'petError'] as const) assert.ok(t(language, key).length > 1, `${language}.${key}`);
});
