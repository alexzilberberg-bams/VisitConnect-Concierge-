import test from 'node:test';
import assert from 'node:assert/strict';
import { redactClinical, canViewClinical } from '../lib/clinical-redaction.ts';
import { defaultPolicy, permissionsFor, validatePolicy } from '../lib/staff-permissions.ts';

const record = { id: 'thin-1', action: 'refill', name: 'Pat Example', dob: '2000-01-01', questionnaire: '{"answers":{"conditions":"fictional"}}', medication: 'Fictional medicine', details: 'note' };

test('records pass through unchanged for clinical viewers', () => {
  assert.equal(redactClinical(record, true), record);
});

test('health history and requested medication are removed for other roles, identity stays', () => {
  const out = redactClinical(record, false);
  assert.equal(out.questionnaire, '');
  assert.equal(out.medication, '');
  assert.equal(out.clinicalRestricted, true);
  assert.equal(out.name, 'Pat Example');
  assert.equal(out.details, 'note', 'a non-clinical message is left alone');
  assert.equal(record.questionnaire.length > 0, true, 'the original record is not mutated');
});

test('a message to the clinician is hidden, a front-desk message is not', () => {
  assert.equal(redactClinical({ ...record, action: 'doctorQuestion', details: 'Is my chest pain normal?' }, false).details, '');
  assert.equal(redactClinical({ action: 'frontdesk', details: 'Need parking help', questionnaire: '', medication: '' }, false).details, 'Need parking help');
});

test('requests with nothing clinical are not flagged', () => {
  const plain = { action: 'schedule', questionnaire: '', medication: '', details: '' };
  assert.equal(redactClinical(plain, false), plain);
});

test('staff and supervisors hold view-clinical by default, viewers do not, and a policy can withdraw it from staff', () => {
  assert.equal(canViewClinical(permissionsFor('supervisor', defaultPolicy)), true);
  assert.equal(canViewClinical(permissionsFor('staff', defaultPolicy)), true);
  assert.equal(canViewClinical(permissionsFor('scheduler', defaultPolicy)), true);
  assert.equal(canViewClinical(permissionsFor('viewer', defaultPolicy)), false);
  const withdrawn = validatePolicy({ ...defaultPolicy, staff: ['view', 'add-notes'] });
  assert.equal(canViewClinical(permissionsFor('clinical-triage', withdrawn)), false);
  assert.equal(canViewClinical(permissionsFor('supervisor', withdrawn)), true);
  const stripped = validatePolicy({ supervisor: ['view', 'manage-team'], staff: ['view'] });
  assert.equal(canViewClinical(permissionsFor('supervisor', stripped)), true, 'older stored policies keep supervisor clinical access');
});
