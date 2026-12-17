// Runs one fictional patient appointment request end to end against a hosted demo.
// Refuses to run unless the site reports sample times (fictional-data demo), so it never writes to a real practice.
// Usage (from the repository root): node --experimental-strip-types scripts/hosted-demo-check.mjs https://vc-concierge-demo.example.workers.dev
import assert from 'node:assert/strict';
import { emptyIntake } from '../lib/demo.ts';
import { encodeQuestionnaire, questionnaireKeys } from '../lib/questionnaires.ts';
import { specialtyTemplates } from '../lib/specialty-templates.ts';

const origin = new URL(process.argv[2] ?? '').origin;
async function call(operation, data, expected) {
  const response = await fetch(`${origin}/api/demo`, operation ? { method: 'POST', headers: { 'Content-Type': 'application/json', origin }, body: JSON.stringify({ operation, ...data }) } : {});
  const json = await response.json();
  assert.equal(response.status, expected, `${operation ?? 'load'} → ${response.status}: ${JSON.stringify(json)}`);
  return json;
}

const loaded = await call(undefined, undefined, 200);
if (loaded.sampleTimes !== true) throw new Error('This site does not use fictional sample times. Refusing to submit a test request.');
const p = loaded.practice;
const specialty = p.scheduling.specialties.find(s => s.visible);
const service = specialty.services.find(s => s.visible);
const doctor = p.scheduling.doctors.find(d => d.visible && d.practiceNewPatients && service.doctorIds.includes(d.id));
const template = p.options?.specialtyTemplate;
const specialtyAnswers = template ? { template, answers: Object.fromEntries(specialtyTemplates[template].questions.map(q => [q.key, 'None'])) } : undefined;
const intake = { ...emptyIntake(), name: 'Demo Check Patient', dob: '1985-04-12', phone: '555-555-0101', email: 'demo.check@example.com', address: '123 Fictional Street', specialtyId: specialty.id, serviceId: service.id, doctorId: doctor.id, formsVersion: p.formsVersion, revision: p.revision, idempotencyKey: crypto.randomUUID() };
const { slots, source } = await call('availability', { intake }, 200);
assert.ok(slots.length > 0, 'no appointment times offered');
// Book first with only the essentials, then finish onboarding with the link token.
const receipt = await call('submit', { intake: { ...intake, slotId: slots[0].id } }, 201);
assert.equal(receipt.onboarding, 'pending');
assert.match(receipt.onboardingToken, /^[a-f0-9]{64}$/);
const start = await call('onboardingStart', { requestId: receipt.requestId, token: receipt.onboardingToken }, 200);
assert.equal(start.booking.slotId, slots[0].id);
await call('onboard', { requestId: receipt.requestId, token: receipt.onboardingToken, onboarding: { coverage: 'self-pay' } }, 422);
const done = await call('onboard', { requestId: receipt.requestId, token: receipt.onboardingToken, onboarding: { coverage: 'self-pay', questionnaire: encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(key => [key, 'None reported'])), specialtyAnswers), consent: true, signature: 'Demo Check Patient', formsVersion: p.formsVersion } }, 200);
assert.equal(done.onboarding, 'complete');
assert.equal((await call('onboard', { requestId: receipt.requestId, token: receipt.onboardingToken, onboarding: {} }, 200)).onboarding, 'complete');
await call('onboardingStart', { requestId: receipt.requestId, token: '0'.repeat(64) }, 404);
console.log(`OK: ${p.name} · ${service.name} with ${doctor.name} · ${slots.length} ${source} times · ${receipt.booked ? 'booked' : 'requested'} ${receipt.requestId}, onboarding completed after booking.`);
