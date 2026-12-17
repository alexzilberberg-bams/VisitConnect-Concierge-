import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readDeployment, DEMO_TENANT_ID } from '../lib/deployment.ts';
import { buildPilotPractice, readPilotInput, seedSql, supervisorSql, wranglerEnvBlock } from '../lib/pilot-setup.ts';
import { publishPractice, validateIntake } from '../lib/demo.ts';
import { getEligibleDoctors } from '../lib/scheduling.ts';

const example = JSON.parse(readFileSync(new URL('../deploy/pilot.example.json', import.meta.url), 'utf8'));

test('without PRACTICE_ID the app is the local demo; with it, one isolated practice', () => {
  assert.deepEqual(readDeployment({}), { tenantId: DEMO_TENANT_ID, mode: 'demo', sampleTimes: true });
  assert.deepEqual(readDeployment({ PRACTICE_ID: 'lakeside-cardiology' }), { tenantId: 'practice-lakeside-cardiology', mode: 'pilot', sampleTimes: false });
  assert.deepEqual(readDeployment({ PRACTICE_ID: 'demo', DEMO_TIMES: 'fictional-only' }), { tenantId: 'practice-demo', mode: 'pilot', sampleTimes: true });
  assert.throws(() => readDeployment({ PRACTICE_ID: 'demo', DEMO_TIMES: 'true' }), /DEMO_TIMES/);
  for (const bad of ['UPPER', 'a', 'has space', 'x'.repeat(61), DEMO_TENANT_ID, 42]) assert.throws(() => readDeployment({ PRACTICE_ID: bad }), /PRACTICE_ID/, String(bad));
});

test('the example pilot file builds a practice that publishes and validates like any other', () => {
  const input = readPilotInput(example);
  const { tenantId, practice } = buildPilotPractice(input);
  assert.equal(tenantId, 'practice-example-cardiology');
  assert.equal(practice.options?.specialtyTemplate, '');
  assert.ok(practice.referralServices.includes('tpl-cardiology-consult'));
  assert.doesNotThrow(() => publishPractice(practice, practice));
  const visible = practice.scheduling.specialties[0].services.filter(s => s.visible).map(s => s.id);
  assert.deepEqual(visible, ['tpl-cardiology-consult', 'tpl-cardiology-followup']);
  assert.equal(getEligibleDoctors(practice.scheduling, 'new', 'tpl-cardiology', 'tpl-cardiology-consult').length, 1);
  assert.ok(Array.isArray(validateIntake(practice, {})));
});

test('pilot input is checked before anything is generated', () => {
  assert.throws(() => readPilotInput({ ...example, practiceId: 'Bad Id' }), /practiceId/);
  assert.throws(() => readPilotInput({ ...example, publicOrigin: 'http://book.example.com' }), /publicOrigin/);
  assert.throws(() => readPilotInput({ ...example, publicOrigin: 'https://book.example.com/app' }), /publicOrigin/);
  assert.throws(() => readPilotInput({ ...example, template: 'neurology' }), /template/);
  assert.throws(() => readPilotInput({ ...example, doctors: [] }), /doctors/);
  assert.throws(() => readPilotInput({ ...example, serviceEmrIds: { mri: '1' } }), /unknown service mri/);
  assert.throws(() => readPilotInput({ ...example, firstSupervisor: { name: 'A', email: 'nope', username: 'ab' } }), /firstSupervisor/);
});

test('seed SQL never overwrites a published profile and escapes quotes', () => {
  const input = readPilotInput({ ...example, name: "O'Neil Heart Center" });
  const { tenantId, practice } = buildPilotPractice(input);
  const seed = seedSql(tenantId, practice, '2026-11-24T00:00:00.000Z');
  assert.match(seed, /ON CONFLICT\(tenant_id\) DO NOTHING/);
  assert.match(seed, /O''Neil Heart Center/);
  const sup = supervisorSql(tenantId, input.firstSupervisor!, 'scrypt-16384-8-5$x$y');
  assert.match(sup, /WHERE NOT EXISTS \(SELECT 1 FROM staff_accounts WHERE tenant_id = 'practice-example-cardiology'\)/);
  assert.doesNotMatch(sup, /REPLACE|password'/i);
});

test('each pilot gets its own Worker and database, reachable only on its custom domain', () => {
  const block = wranglerEnvBlock(readPilotInput(example))['pilot-example-cardiology'];
  assert.equal(block.workers_dev, false);
  assert.equal(block.preview_urls, false);
  assert.deepEqual(block.routes, [{ pattern: 'book.example-cardiology.com', custom_domain: true }]);
  assert.equal(block.vars.PRACTICE_ID, 'example-cardiology');
  assert.equal(block.d1_databases[0].database_name, 'visitconnect-example-cardiology');
  assert.ok(!JSON.stringify(block).match(/SECRET|KEY/));
});
