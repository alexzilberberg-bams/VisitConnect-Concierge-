import test from 'node:test';
import assert from 'node:assert/strict';
import { nextVisitActions, readEtaMinutes, readVisitAddress, telehealthReadyOpen, validTelehealthUrl, visitKindOf } from '../lib/visit-kinds.ts';
import { readPracticeOptions } from '../lib/practice-options.ts';
import { createHandoff, emptyIntake, publishPractice, type Practice } from '../lib/demo.ts';
import { conciergeDemoPractice } from '../lib/concierge-demo.ts';
import { encodeQuestionnaire, questionnaireKeys } from '../lib/questionnaires.ts';

test('a service is in person unless set or named as telehealth or a house call', () => {
  assert.equal(visitKindOf({ name: 'Follow-up visit' }), 'in-person');
  assert.equal(visitKindOf({ name: 'Telehealth visit (video or phone)' }), 'telehealth');
  assert.equal(visitKindOf({ name: 'Video check-in' }), 'telehealth');
  assert.equal(visitKindOf({ name: 'House call' }), 'house-call');
  assert.equal(visitKindOf({ name: 'Telehealth visit', visitKind: 'in-person' }), 'in-person');
  assert.equal(visitKindOf({ name: 'Follow-up', visitKind: 'bogus' }), 'in-person');
  assert.equal(visitKindOf(null), 'in-person');
});

test('the video link must be an https address without sign-in details', () => {
  assert.ok(validTelehealthUrl(''));
  assert.ok(validTelehealthUrl('https://doxy.me/dr-example'));
  assert.ok(!validTelehealthUrl('http://doxy.me/dr-example'));
  assert.ok(!validTelehealthUrl('javascript:alert(1)'));
  assert.ok(!validTelehealthUrl('https://user:pw@zoom.us/j/1'));
  assert.ok(!validTelehealthUrl('https://localhost/room'));
  assert.ok(!validTelehealthUrl('https://zoom.us/' + 'x'.repeat(300)));
  assert.equal(readPracticeOptions({ telehealthUrl: ' https://zoom.us/j/123 ' }).telehealthUrl, 'https://zoom.us/j/123');
  assert.throws(() => readPracticeOptions({ telehealthUrl: 'zoom.us/j/1' }), /https/);
  assert.equal(readPracticeOptions({}).telehealthUrl, '');
});

test('house calls need an address; travel time is 1 to 240 minutes', () => {
  assert.equal(readVisitAddress('in-person', undefined), '');
  assert.equal(readVisitAddress('telehealth', 'anything'), '');
  assert.equal(readVisitAddress('house-call', '  12 Fictional Lane,\n Boca Raton FL 33432 '), '12 Fictional Lane, Boca Raton FL 33432');
  assert.equal(readVisitAddress('house-call', 'short'), null);
  assert.equal(readVisitAddress('house-call', 42), null);
  assert.equal(readEtaMinutes(20), 20);
  assert.equal(readEtaMinutes('35'), 35);
  assert.equal(readEtaMinutes(0), null);
  assert.equal(readEtaMinutes(241), null);
  assert.equal(readEtaMinutes(2.5), null);
});

test('staff steps follow the visit kind', () => {
  assert.deepEqual(nextVisitActions('in-person', 'active'), []);
  assert.deepEqual(nextVisitActions('telehealth', 'active'), ['mark-arrived']);
  assert.deepEqual(nextVisitActions('house-call', 'active'), ['en-route', 'mark-arrived']);
  assert.deepEqual(nextVisitActions('house-call', 'en-route'), ['mark-arrived']);
  assert.deepEqual(nextVisitActions('house-call', 'arrived'), []);
  assert.deepEqual(nextVisitActions('telehealth', 'revoked'), []);
});

test('telehealth patients can check in from 30 minutes before until the pass expires', () => {
  const at = '2026-12-20T15:00:00.000Z', expires = '2026-12-21T03:00:00.000Z';
  assert.ok(!telehealthReadyOpen(at, expires, Date.parse('2026-12-20T14:29:00Z')));
  assert.ok(telehealthReadyOpen(at, expires, Date.parse('2026-12-20T14:31:00Z')));
  assert.ok(telehealthReadyOpen(at, expires, Date.parse('2026-12-20T16:00:00Z')));
  assert.ok(!telehealthReadyOpen(at, expires, Date.parse('2026-12-21T03:00:00Z')));
});

test('practice editors set where each service happens, and requests keep it', () => {
  const p = conciergeDemoPractice;
  const edited = structuredClone(p);
  const followup = edited.scheduling.specialties[0].services.find(s => s.id === 'hl-demo-followup')!;
  followup.visitKind = 'telehealth';
  const published = publishPractice(edited, p);
  assert.equal(published.scheduling.specialties[0].services.find(s => s.id === 'hl-demo-followup')!.visitKind, 'telehealth');
  const bad = structuredClone(p);
  (bad.scheduling.specialties[0].services[0] as { visitKind: string }).visitKind = 'drive-through';
  assert.throws(() => publishPractice(bad, p), /in person, telehealth or house call/);
  // The demo practice marks its telehealth and house-call services.
  const kinds = Object.fromEntries(p.scheduling.specialties[0].services.map(s => [s.id, visitKindOf(s)]));
  assert.equal(kinds['hl-demo-telehealth'], 'telehealth');
  assert.equal(kinds['hl-demo-house-call'], 'house-call');
  assert.equal(kinds['hl-demo-annual'], 'in-person');
  assert.match(p.options!.telehealthUrl, /^https:\/\/video\.example\.com\//);
});

test('a handoff records the visit kind for appointments only', () => {
  const now = new Date('2026-12-17T12:00:00Z');
  const p: Practice = { ...conciergeDemoPractice, options: { ...conciergeDemoPractice.options!, membershipAgreement: '', specialtyTemplate: '' } };
  const base = { ...emptyIntake(), name: 'Jordan Fictional', dob: '1980-02-02', phone: '5615550142', email: 'jordan@example.com', address: '12 Fictional Lane, Boca Raton FL', kind: 'existing' as const, specialtyId: 'hl-demo-concierge', serviceId: 'hl-demo-house-call', doctorId: 'hl-demo-marsh', revision: p.revision, idempotencyKey: 'v1234567-1234-1234-1234-123456789012' };
  const slots = [{ id: `hl-demo-marsh|2026-12-18T15:00:00.000Z`, startsAt: '2026-12-18T15:00:00.000Z' }];
  const forms = { questionnaire: encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(key => [key, 'None reported']))), consent: true, signature: 'Jordan Fictional', formsVersion: p.formsVersion, membership: 'member' as const, coverage: 'self-pay' as const };
  const handoff = createHandoff(p, { ...base, ...forms, slotId: slots[0].id }, now, slots);
  assert.equal(handoff.visitKind, 'house-call');
  const question = createHandoff(p, { ...base, consent: true, signature: 'Jordan Fictional', formsVersion: p.formsVersion, action: 'frontdesk', details: 'Do you do house calls on weekends?', serviceId: '', doctorId: '', specialtyId: '', idempotencyKey: 'v2234567-1234-1234-1234-123456789012' }, now);
  assert.equal(question.visitKind, null);
});
