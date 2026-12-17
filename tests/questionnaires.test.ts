import test from 'node:test';
import assert from 'node:assert/strict';
import { blankAnswers, encodeQuestionnaire, readQuestionnaire, questionnaireKeys, questionnaireFields, questionnaireCopy, questionnaireText, QUESTIONNAIRE_VERSION } from '../lib/questionnaires.ts';
import { emptyIntake, initialPractice, demoSlots, validateIntake, createHandoff, changeIntake, correctionStep, relevantIntake, languages } from '../lib/demo.ts';

const answers = Object.fromEntries(questionnaireKeys.map(key => [key, 'None reported']));
const valid = () => ({ ...emptyIntake(), name: 'Taylor Demo', dob: '1990-01-01', phone: '2125550142', email: 'taylor@example.com', address: '123 Fictional Street', specialtyId: 'spec-ortho', serviceId: 'svc-ortho-consult', doctorId: 'prov-411', slotId: demoSlots('prov-411')[0].id, coverage: 'insurance' as const, carrier: 'Aetna', memberId: 'DEMO-123', consent: true, signature: 'Taylor Demo', formsVersion: initialPractice.formsVersion, revision: initialPractice.revision, idempotencyKey: 'demo-questionnaires-0001', questionnaire: encodeQuestionnaire(answers) });

test('all three questionnaires are saved with the signed, versioned handoff', () => {
  const record = createHandoff(initialPractice, valid());
  assert.equal(record.signature, 'Taylor Demo');
  assert.ok(Number.isFinite(Date.parse(record.signatureAt)));
  assert.deepEqual(readQuestionnaire(record.questionnaire), { version: QUESTIONNAIRE_VERSION, answers });
  assert.deepEqual(validateIntake(initialPractice, valid()), []);
});

test('appointment requests reject missing, outdated, incomplete, unexpected or oversized answers', () => {
  for (const questionnaire of ['', 'bad json', 'null', encodeQuestionnaire(blankAnswers()), JSON.stringify({version:'old', answers}), encodeQuestionnaire({...answers, medications: ' '}), encodeQuestionnaire({...answers, allergies: 'a'.repeat(601)}), encodeQuestionnaire({...answers, unrecognized:'private extra data'}), encodeQuestionnaire({...answers, conditions: null as any})]) {
    assert.equal(readQuestionnaire(questionnaire), null);
    assert.ok(validateIntake(initialPractice, {...valid(), questionnaire}).includes('questionnaireError'));
    assert.throws(() => createHandoff(initialPractice, {...valid(), questionnaire}), /questionnaireError/);
  }
  assert.equal(correctionStep(['questionnaireError']), 4);
});

test('editing any questionnaire answer invalidates consent and requires a new signature', () => {
  const original = valid();
  for (const key of questionnaireKeys) {
    const changed = changeIntake(original, {questionnaire: encodeQuestionnaire({...answers, [key]:'Updated answer'})});
    assert.equal(changed.signature, '');
    assert.equal(changed.consent, false);
    assert.throws(() => createHandoff(initialPractice, changed), /consentError/);
    const resigned = changeIntake(changed, {consent: true, signature: original.name});
    assert.equal(readQuestionnaire(createHandoff(initialPractice, resigned).questionnaire)?.answers[key], 'Updated answer');
  }
});

test('none, unsure and declining to answer are accepted; unrelated requests omit stale health data', () => {
  for (const answer of ['None', 'Unsure', 'Prefer not to answer']) {
    assert.ok(readQuestionnaire(encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(key => [key, answer])))));
  }
  const question = {...valid(), action:'frontdesk' as const, details:'Please call me about office hours.'};
  assert.equal(createHandoff(initialPractice, question).questionnaire, '');
  assert.equal(relevantIntake({...question, questionnaire:undefined as any}).questionnaire, '');
  assert.deepEqual(validateIntake(initialPractice, {...question, questionnaire:undefined as any}), []);
});

test('patient labels, instructions, attestation and errors cover all supported languages', () => {
  for (const language of languages) {
    for (const values of [...Object.values(questionnaireFields), ...Object.values(questionnaireCopy)]) assert.ok(questionnaireText(values, language).length > 5);
  }
});
