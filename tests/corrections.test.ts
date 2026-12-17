import test from 'node:test';
import assert from 'node:assert/strict';
import { correctionStep, emptyIntake, initialPractice, validateIntake } from '../lib/demo.ts';

test('switching a minimal front-desk intake to scheduling returns to missing registration', () => {
  const intake = { ...emptyIntake(), revision: initialPractice.revision, formsVersion: initialPractice.formsVersion, idempotencyKey: 'demo-correction-0001', name: 'Demo Patient', dob: '1990-01-01', phone: '2125550142', action: 'schedule' as const, consent: true, signature: 'Demo Patient' };
  const errors = validateIntake(initialPractice, intake);
  assert.ok(errors.includes('registrationError'));
  assert.equal(correctionStep(errors), 1);
});
test('corrections prioritize earlier dependencies and keep refresh errors separate', () => {
  assert.equal(correctionStep(['consentError', 'referralError']), 3);
  assert.equal(correctionStep(['coverageError', 'slotError']), 2);
  assert.equal(correctionStep(['consentError']), 4);
  assert.equal(correctionStep(['configChanged']), null);
});
