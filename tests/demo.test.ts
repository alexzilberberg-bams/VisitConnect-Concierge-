import { encodeQuestionnaire, questionnaireKeys } from '../lib/questionnaires.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialPractice, emptyIntake, demoSlots, publishPractice, validateIntake, createHandoff, languages, phoneLink, changeIntake, correctionStep, composeAddress, type Intake } from '../lib/demo.ts';
import { getEligibleDoctors } from '../lib/scheduling.ts';
import { t } from '../lib/i18n.ts';
const now = new Date('2026-09-09T12:00:00Z');
test('editing a signed request requires renewed consent before handoff', () => {
  const signed = valid();
  for (const patch of [{ phone: '555-555-0199' }, { memberId: 'UPDATED' }, { language: 'es' }, { details: 'A revised question' }, { formsVersion: '2' }] as Partial<Intake>[]) {
    const revised = changeIntake(signed, patch);
    assert.equal(revised.consent, false);
    assert.equal(revised.signature, '');
    assert.ok(validateIntake(initialPractice, revised, now).includes('consentError'));
    assert.equal(correctionStep(['consentError']), 4);
  }
  const revised = changeIntake(signed, { phone: '555-555-0199' });
  assert.throws(() => createHandoff(initialPractice, revised, now), /consentError/);
  const resigned = changeIntake(changeIntake(revised, { consent: true }), { signature: signed.name });
  assert.deepEqual(validateIntake(initialPractice, resigned, now), []);
  assert.equal(createHandoff(initialPractice, resigned, now).phone, '555-555-0199');
  assert.equal(signed.consent, true);
});
test('unchanged fields retain consent, withdrawing consent clears the signature', () => {
  const signed = valid();
  assert.deepEqual(changeIntake(signed, { phone: signed.phone }), signed);
  assert.equal(changeIntake(signed, { consent: false }).signature, '');
  assert.equal(changeIntake(signed, { phone: '555-555-0199', consent: true, signature: signed.name }).consent, false);
});
test('patient callback numbers follow the same dialing rules as office contact numbers', () => {
  for (const phone of ['(555) 555-0101', '+1 (555) 555-0101', ' 555-555-0101 ', '+123456789012345']) {
    const d = { ...valid(), phone };
    assert.ok(phoneLink(phone));
    assert.ok(!validateIntake(initialPractice, d, now).includes('identityError'));
    assert.equal(createHandoff(initialPractice, d, now).phone, phone);
  }
  for (const phone of ['123456789', '1234567890123456', '5555550101 ext 9', '5555550101;123', '+1+5555550101', 'javascript:5555550101']) {
    assert.equal(phoneLink(phone), null);
    assert.ok(validateIntake(initialPractice, { ...valid(), phone }, now).includes('identityError'));
  }
});
function valid() { return { ...emptyIntake(), questionnaire: encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(key => [key, 'None reported']))), name: 'Alex Morgan', dob: '1985-04-12', phone: '555-555-0101', email: 'alex@example.com', address: '123 Demo Street', specialtyId: 'spec-ortho', serviceId: 'svc-ortho-consult', doctorId: 'prov-411', slotId: demoSlots('prov-411',now)[0].id, coverage: 'insurance' as const, carrier: 'Aetna', memberId: 'ABC123', consent: true, signature: 'Alex Morgan', formsVersion: '1', revision: initialPractice.revision, idempotencyKey: 'a1234567-1234-1234-1234-123456789012' }; }
test('complete new-patient intake creates a staff handoff with EMR writes disabled', () => { const r = createHandoff(initialPractice, valid(), now); assert.equal(r.status,'pending'); assert.equal(r.writeMode,'disabled'); assert.equal(r.identityStatus,'staff-verification-required'); assert.equal(r.mapping?.providerEmrId,'411'); assert.equal(r.assignee,'Scheduling team'); });
test('practice publication cannot override imported EMR restrictions or mappings', () => { const edit = structuredClone(initialPractice); edit.scheduling.doctors[3].emrNewPatientEligibility='allowed'; edit.scheduling.doctors[3].practiceNewPatients=true; edit.scheduling.doctors[3].emrId='tampered'; const p = publishPractice(edit, initialPractice); assert.equal(p.scheduling.doctors[3].practiceNewPatients,false); assert.equal(p.scheduling.doctors[3].emrId,'407'); assert.ok(!getEligibleDoctors(p.scheduling,'new','spec-ortho','svc-ortho-consult').some(d=>d.id==='prov-407')); });
test('hidden specialties and invalid patient types cannot bypass eligibility', () => { const p = structuredClone(initialPractice); p.scheduling.specialties[3].visible=false; assert.deepEqual(getEligibleDoctors(p.scheduling,'new','spec-ortho','svc-ortho-consult'),[]); assert.deepEqual(getEligibleDoctors(initialPractice.scheduling,'invalid' as any,'spec-ortho','svc-ortho-consult'),[]); });
test('unpublished edits do not change active configuration and stale clients must reload', () => { const edit=structuredClone(initialPractice); edit.selfPay=false; assert.equal(initialPractice.selfPay,true); const p=publishPractice(edit,initialPractice); assert.ok(validateIntake(p,valid(),now).includes('configChanged')); });
test('rejects forged, expired and other-provider appointment times', () => { for(const slotId of ['slot-1','prov-411|2020-01-01T15:00:00.000Z',demoSlots('prov-407',now)[0].id]) assert.ok(validateIntake(initialPractice,{...valid(),slotId},now).includes('slotError')); });
test('rejects impossible birth dates, malformed payloads and forged consent', () => { for(const dob of ['2025-02-30','2099-01-01']) assert.ok(validateIntake(initialPractice,{...valid(),dob},now).includes('identityError')); for(const raw of [null,{},[],{...valid(),name:{}}]) assert.deepEqual(validateIntake(initialPractice,raw,now),['invalid']); assert.ok(validateIntake(initialPractice,{...valid(),signature:'Someone Else'},now).includes('consentError')); });
test('insurance, self-pay and service referral gates use published policy', () => { const p=structuredClone(initialPractice); p.selfPay=false; p.referralServices=['svc-ortho-consult']; assert.ok(validateIntake(p,{...valid(),coverage:'self-pay'},now).includes('coverageError')); assert.ok(validateIntake(p,valid(),now).includes('referralError')); assert.deepEqual(validateIntake(p,{...valid(),referral:'Dr Demo / REF-123'},now),[]); assert.ok(validateIntake(p,{...valid(),carrier:'Not accepted'},now).includes('coverageError')); });
test('existing-only doctor is allowed for existing patients after intake collection', () => { const d={...valid(),kind:'existing' as const,doctorId:'prov-407',slotId:demoSlots('prov-407',now)[0].id}; assert.deepEqual(validateIntake(initialPractice,d,now),[]); assert.equal(createHandoff(initialPractice,d,now).identityStatus,'staff-verification-required'); });
test('refill, referral and records require details and route to staff', () => { for(const action of ['refill','referral','records'] as const) { const d={...valid(),kind:'existing' as const,action,medication:'Demo medicine 5 mg',pharmacy:'Demo Pharmacy',destination:'Demo specialist / 555-555-0102',details:'Demo request, January to March'}; assert.deepEqual(validateIntake(initialPractice,d,now),[]); const r=createHandoff(initialPractice,d,now); assert.equal(r.mapping,null); assert.equal(r.writeMode,'disabled'); assert.equal(r.assignee,action==='records'?'Records team':'Clinical team'); assert.ok(validateIntake(initialPractice,{...d,kind:'new'},now).includes('existingRequired')); } });
test('all supported languages translate critical patient outcomes and errors', () => { for(const language of languages) for(const key of ['submitted','confirmation','consentText','identityError','configChanged','coverageError','signature'] as const) assert.ok(t(language,key).length>5); assert.notEqual(t('ru','confirmation'),t('en','confirmation')); });
test('demo slots are future business days and provider-bound', () => { const slots=demoSlots('prov-411',now); assert.equal(new Set(slots.map(s=>s.id)).size,6); for(const s of slots) { assert.ok(new Date(s.startsAt)>now); assert.ok(![0,6].includes(new Date(s.startsAt).getUTCDay())); assert.ok(s.id.startsWith('prov-411|')); } });
test('front-desk questions support new patients without scheduling or registration gates', () => {
  const d = { ...valid(), action: 'frontdesk' as const, details: 'Can the front desk call me about office hours?', email: '', address: '', specialtyId: '', serviceId: '', doctorId: '', slotId: '', coverage: '' as const, carrier: '', memberId: '' };
  assert.deepEqual(validateIntake(initialPractice,d,now),[]);
  const r = createHandoff(initialPractice,d,now); assert.equal(r.assignee,'Front desk'); assert.equal(r.mapping,null); assert.equal(r.coverageStatus,'not-applicable');
  assert.ok(validateIntake(initialPractice,{...d,details:''},now).includes('questionError'));
});
test('doctor questions require an existing patient and visible doctor then route to that clinical team', () => {
  const d = { ...valid(), kind:'existing' as const, action:'doctorQuestion' as const, doctorId:'prov-407', slotId:'', details:'I have a non-urgent follow-up question.' };
  const r=createHandoff(initialPractice,d,now); assert.equal(r.assignee,'Clinical team · Dr. Daniel Brooks'); assert.equal(r.mapping,null); assert.equal(r.writeMode,'disabled');
  assert.ok(validateIntake(initialPractice,{...d,kind:'new'},now).includes('existingRequired'));
  assert.ok(validateIntake(initialPractice,{...d,doctorId:'missing'},now).includes('doctorError'));
  const p=structuredClone(initialPractice); p.scheduling.doctors[3].visible=false;
  assert.ok(validateIntake(p,d,now).includes('doctorError'));
});
test('practice-owned phone is optional, validated and published without unsafe dial URLs', () => {
  assert.equal(phoneLink(initialPractice.frontDeskPhone),null);
  assert.equal(phoneLink('+1 (212) 555-0100'),'tel:+12125550100');
  assert.equal(phoneLink('javascript:alert(1)'),null);
  const p=publishPractice({...initialPractice,frontDeskPhone:'+1 (212) 555-0100'},initialPractice);
  assert.equal(p.frontDeskPhone,'+1 (212) 555-0100');
  assert.throws(()=>publishPractice({...initialPractice,frontDeskPhone:'911'},initialPractice));
});
test('emergency and contact copy is present in every supported language',()=>{for(const lang of languages){assert.ok(t(lang,'emergency').includes('911'));assert.ok(t(lang,'questionReceived').includes('911'));for(const key of ['emergencyNote','callFrontDesk','frontdesk','doctorQuestion','phoneUnavailable'] as const)assert.ok(t(lang,key).length>5);}});


test('handoffs save only details relevant to the final request and omit unknown fields', () => {
  const stale = { ...valid(), medication: 'Unused medication', pharmacy: 'Unused pharmacy', destination: 'Unused recipient', details: 'My current question', extraPrivateField: 'must not persist' };
  const frontdesk = createHandoff(initialPractice, { ...stale, action: 'frontdesk' }, now);
  for (const field of ['email','address','specialtyId','serviceId','doctorId','slotId','coverage','carrier','memberId','referral','medication','pharmacy','destination'] as const) assert.equal(frontdesk[field], '', field);
  assert.equal(frontdesk.details, stale.details);
  assert.equal('extraPrivateField' in frontdesk, false);
  assert.equal(stale.memberId, 'ABC123', 'normalization must not mutate the patient draft');
  const doctor = createHandoff(initialPractice, { ...stale, kind: 'existing', action: 'doctorQuestion' }, now);
  assert.equal(doctor.doctorId, stale.doctorId);
  assert.equal(doctor.assignee, 'Clinical team · Dr. Sofia Petrov');
  const refill = createHandoff(initialPractice, { ...stale, kind: 'existing', action: 'refill' }, now);
  assert.equal(refill.medication, stale.medication); assert.equal(refill.pharmacy, stale.pharmacy);
  assert.equal(refill.details, ''); assert.equal(refill.destination, '');
  const selfPay = createHandoff(initialPractice, { ...stale, coverage: 'self-pay' }, now);
  assert.equal(selfPay.memberId, ''); assert.equal(selfPay.carrier, ''); assert.equal(selfPay.details, '');
  assert.equal(selfPay.email, stale.email);
});

test('practice insurance lists tolerate blank lines without publishing blank choices', () => {
  const draft = { ...structuredClone(initialPractice), carriers: [' Aetna ', '', '  ', 'Cigna', 'Aetna', ''] };
  const published = publishPractice(draft, initialPractice);
  assert.deepEqual(published.carriers, ['Aetna', 'Cigna']);
  assert.equal(draft.carriers.length, 6);
  assert.notEqual(published.revision, initialPractice.revision);
  assert.throws(() => publishPractice({ ...draft, carriers: [null] }, initialPractice), /coverage/);
  assert.throws(() => publishPractice({ ...draft, carriers: ['x'.repeat(100)] }, initialPractice), /coverage/);
});
test('server-supplied live inventory replaces generated demo times', () => {
  const d = valid();
  const live = [{ id: `prov-411|2026-09-20T14:00:00.000Z`, startsAt: '2026-09-20T14:00:00.000Z', emrSlotId: 'fhir-1' }];
  assert.ok(validateIntake(initialPractice, d, now, live).includes('slotError'));
  assert.deepEqual(validateIntake(initialPractice, { ...d, slotId: live[0].id }, now, live), []);
  assert.ok(validateIntake(initialPractice, d, now, []).includes('slotError'));
  assert.equal(createHandoff(initialPractice, { ...d, slotId: live[0].id }, now, live).slotId, live[0].id);
});

test('home address fields combine into one mailing address', () => {
  assert.equal(composeAddress({ line1: ' 12 Ocean Ave ', line2: 'Apt 4', city: 'Boca Raton', state: 'fl', zip: '33432' }), '12 Ocean Ave, Apt 4, Boca Raton, FL 33432');
  assert.equal(composeAddress({ line1: '12 Ocean Ave', line2: '', city: 'Boca Raton', state: 'FL', zip: '33432-1234' }), '12 Ocean Ave, Boca Raton, FL 33432-1234');
  assert.equal(composeAddress({ line1: '', line2: '', city: '', state: '', zip: '' }), '');
});
