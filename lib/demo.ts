import type { Owner, PatientUpdate } from './request-tracking.ts';
import { defaultSchedulingConfig, getEligibleDoctors, normalizeSchedulingConfig, type SchedulingConfig } from './scheduling.ts';

import { isVisitKind, visitKindOf } from './visit-kinds.ts';
import { readQuestionnaire, QUESTIONNAIRE_VERSION, VET_QUESTIONNAIRE_VERSION } from './questionnaires.ts';
import type { CheckInRecord } from './check-in.ts';
import type { MessagePlan } from './text-messages.ts';
import { readPracticeOptions, defaultPracticeOptions, type BillingModel, type PracticeOptions, type EligibilityResult, type MembershipCheck } from './practice-options.ts';

export const languages = ['en', 'es', 'pt', 'ru', 'ht'] as const;
export type Language = typeof languages[number];
export type Practice = { revision: string; name: string; emrVendor?: 'Athena' | 'TRIARQ'; frontDeskPhone?: string; scheduling: SchedulingConfig; carriers: string[]; selfPay: boolean; referralServices: string[]; formsVersion: string; options?: PracticeOptions };
// A conventional insurance practice, used by tests of the insurance flow.
export const initialPractice: Practice = { revision: 'demo-1', name: 'Harbor Medical', frontDeskPhone: '', scheduling: defaultSchedulingConfig, carriers: ['Aetna', 'Blue Cross Blue Shield', 'Cigna', 'UnitedHealthcare', 'Medicare'], selfPay: true, referralServices: ['svc-cardio-consult'], formsVersion: '1', options: { ...defaultPracticeOptions, billingModel: 'insurance' } };
// Family booking: when bookingFor is 'other', name/dob/address are the patient's and phone/email are the
// contact person's (contactName), who signs with their own name.
export const relationships = ['parent', 'guardian', 'spouse', 'adultChild', 'caregiver', 'otherFamily'] as const;
export type Relationship = typeof relationships[number];
// Veterinary practices: the owner is the contact (relationship 'owner') and name/dob/petSpecies/petBreed describe the pet.
export const petSpeciesList = ['dog', 'cat', 'bird', 'rabbit', 'reptile', 'otherPet'] as const;
export type PetSpecies = typeof petSpeciesList[number];
export type Intake = { language: Language; kind: 'new' | 'existing'; bookingFor: 'self' | 'other'; contactName: string; contactRelationship: Relationship | 'owner' | ''; petSpecies: PetSpecies | ''; petBreed: string; action: 'schedule' | 'refill' | 'referral' | 'records' | 'frontdesk' | 'doctorQuestion'; name: string; dob: string; phone: string; email: string; address: string; specialtyId: string; serviceId: string; doctorId: string; slotId: string; coverage: 'insurance' | 'self-pay' | ''; membership: Membership; agreement: 'accepted' | ''; carrier: string; memberId: string; referral: string; medication: string; pharmacy: string; destination: string; details: string; consent: boolean; signature: string; questionnaire: string; formsVersion: string; revision: string; idempotencyKey: string };
export const emptyIntake = (): Intake => ({ language: 'en', kind: 'new', bookingFor: 'self', contactName: '', contactRelationship: '', petSpecies: '', petBreed: '', action: 'schedule', name: '', dob: '', phone: '', email: '', address: '', specialtyId: '', serviceId: '', doctorId: '', slotId: '', coverage: '', membership: '', agreement: '', carrier: '', memberId: '', referral: '', medication: '', pharmacy: '', destination: '', details: '', consent: false, signature: '', questionnaire: '', formsVersion: '', revision: '', idempotencyKey: '' });
// Membership (VC Concierge): the patient says whether they are already a member or would like to join. Staff confirm it.
export type Membership = 'member' | 'joining' | '';
export const billingModelOf = (p: Pick<Practice, 'options'>): BillingModel => p.options?.billingModel ?? defaultPracticeOptions.billingModel;
// Insurance is offered at booking unless the practice is membership only.
export const insuranceOffered = (p: Pick<Practice, 'options'>) => billingModelOf(p) !== 'membership';
export const membershipAsked = (p: Pick<Practice, 'options'>) => billingModelOf(p) !== 'insurance';
// People who want to join accept the practice's membership agreement, when the practice has published one.
export const agreementRequired = (p: Pick<Practice, 'options'>, d: { action: string; membership?: Membership }) => membershipAsked(p) && d.action === 'schedule' && d.membership === 'joining' && Boolean(p.options?.membershipAgreement?.trim());
export type AgreementRecord = { text: string; acceptedAt: string; acceptedBy: string };
// The exact text accepted is kept with the request, so a later edit of the agreement cannot change what was signed.
export const agreementRecord = (p: Pick<Practice, 'options'>, d: Pick<Intake, 'agreement' | 'signature'>, at: string): AgreementRecord | null => d.agreement === 'accepted' && p.options?.membershipAgreement ? { text: p.options.membershipAgreement, acceptedAt: at, acceptedBy: d.signature.trim() } : null;
export type AddressParts = { line1: string; line2: string; city: string; state: string; zip: string };
export const emptyAddress: AddressParts = { line1: '', line2: '', city: '', state: '', zip: '' };
export const composeAddress = (a: AddressParts): string => { const place = [a.city.trim(), [a.state.trim().toUpperCase(), a.zip.trim()].filter(Boolean).join(' ')].filter(Boolean).join(', '); return [a.line1.trim(), a.line2.trim(), place].filter(Boolean).join(', '); };
export function phoneLink(phone = ''): string | null { const normalized = phone.replace(/[\s().-]/g, ''); return /^\+?\d{10,15}$/.test(normalized) ? `tel:${normalized}` : null; }
export type Slot = { id: string; startsAt: string; endsAt?: string; emrSlotId?: string };
// US holidays when offices are usually closed, so sample times never fall on them.
export function isOfficeHoliday(day: Date): boolean {
  const y = day.getUTCFullYear(), m = day.getUTCMonth(), d = day.getUTCDate(), w = day.getUTCDay();
  const nth = (n: number) => Math.ceil(d / 7) === n;
  const last = d + 7 > new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return (m === 0 && d === 1) || (m === 6 && d === 4) || (m === 11 && (d === 24 || d === 25 || d === 31))
    || (m === 0 && w === 1 && nth(3)) || (m === 4 && w === 1 && last) || (m === 8 && w === 1 && nth(1))
    || (m === 10 && ((w === 4 && nth(4)) || (w === 5 && d >= 23 && d <= 29)));
}
export function demoSlots(doctorId: string, now = new Date()): Slot[] {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const result: Slot[] = [];
  while (result.length < 6) {
    day.setUTCDate(day.getUTCDate() + 1);
    if ([0, 6].includes(day.getUTCDay()) || isOfficeHoliday(day)) continue;
    for (const hour of [15, 18]) {
      const startsAt = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour)).toISOString();
      result.push({ id: `${doctorId}|${startsAt}`, startsAt });
    }
  }
  return result;
}
export function publishPractice(input: unknown, previous: Practice): Practice {
  if (!input || typeof input !== 'object') throw new Error('Invalid practice configuration.');
  const p = input as Practice;
  if (p.frontDeskPhone !== undefined && (typeof p.frontDeskPhone !== 'string' || (p.frontDeskPhone.trim() && !phoneLink(p.frontDeskPhone)))) throw new Error('Enter a valid front-desk phone number, including area code.');
  if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 100 || typeof p.selfPay !== 'boolean' || !Array.isArray(p.carriers) || !p.carriers.every(c => typeof c === 'string' && c.length < 100) || !Array.isArray(p.referralServices)) throw new Error('Check practice name and coverage settings.');
  // Practice editors can change presentation and restrictions, never imported EMR eligibility or mapping.
  const scheduling = structuredClone(previous.scheduling);
  for (const s of scheduling.specialties) {
    const edit = p.scheduling?.specialties?.find(x => x.id === s.id);
    if (!edit || typeof edit.name !== 'string' || !edit.name.trim() || typeof edit.visible !== 'boolean') throw new Error('Invalid specialty.');
    s.name = edit.name.trim().slice(0, 100); s.visible = edit.visible;
    for (const service of s.services) {
      const e = edit.services?.find(x => x.id === service.id);
      if (!e || typeof e.name !== 'string' || !e.name.trim() || typeof e.visible !== 'boolean') throw new Error('Invalid scheduling service.');
      service.name = e.name.trim().slice(0, 100); service.visible = e.visible;
      if (e.visitKind !== undefined) { if (!isVisitKind(e.visitKind)) throw new Error('Choose in person, telehealth or house call for each service.'); service.visitKind = e.visitKind; }
    }
  }
  for (const d of scheduling.doctors) {
    const e = p.scheduling?.doctors?.find(x => x.id === d.id);
    if (!e || typeof e.visible !== 'boolean' || typeof e.practiceNewPatients !== 'boolean') throw new Error('Invalid doctor settings.');
    d.visible = e.visible; d.practiceNewPatients = e.practiceNewPatients;
  }
  const ids = scheduling.specialties.flatMap(s => s.services.map(v => v.id));
  if (!p.referralServices.every(id => ids.includes(id))) throw new Error('Invalid referral service.');
  const options = readPracticeOptions(p.options, previous.options);
  return { emrVendor: previous.emrVendor, revision: crypto.randomUUID(), name: p.name.trim(), frontDeskPhone: p.frontDeskPhone?.trim() || '', scheduling: normalizeSchedulingConfig(scheduling), carriers: [...new Set(p.carriers.map(c => c.trim()).filter(Boolean))], selfPay: p.selfPay, referralServices: [...new Set(p.referralServices)], formsVersion: previous.formsVersion, options };
}
// The person who signs: the patient, or the family member making the request for them.
export const signerName = (r: { bookingFor?: string; contactName?: string; name: string }) => r.bookingFor === 'other' ? r.contactName ?? '' : r.name;
export const signedByExpectedPerson = (r: { bookingFor?: string; contactName?: string; name: string; signature?: string }) => typeof r.signature === 'string' && Boolean(r.signature.trim()) && r.signature.trim().toLocaleLowerCase() === signerName(r).trim().toLocaleLowerCase();
const realDob = (value: string, now: Date) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value && value <= now.toISOString().slice(0, 10) && Number(value.slice(0, 4)) >= 1900;
// availableSlots is the live or demo inventory the server just read; it defaults to generated demo times.
// Book first: an appointment request may arrive with no coverage, questionnaire or signature yet.
// The patient completes those onboarding steps after booking (see onboardingErrors).
export const onboardingFields = ['coverage', 'membership', 'agreement', 'carrier', 'memberId', 'referral', 'questionnaire', 'consent', 'signature'] as const;
export const onboardingErrorCodes = ['coverageError', 'membershipError', 'referralError', 'questionnaireError', 'agreementError', 'consentError'];
export const isBookingOnly = (d: Pick<Intake, 'action' | 'coverage' | 'questionnaire' | 'consent' | 'signature'> & { membership?: Membership; agreement?: string }) => d.action === 'schedule' && !d.coverage && !d.membership && !d.agreement && !d.questionnaire && !d.consent && !d.signature;
export function validateIntake(p: Practice, raw: unknown, now = new Date(), availableSlots?: Slot[]): string[] {
  const errors = validateFullIntake(p, raw, now, availableSlots);
  return raw && typeof raw === 'object' && isBookingOnly(raw as Intake) ? errors.filter(e => !onboardingErrorCodes.includes(e)) : errors;
}
// Errors in the onboarding steps of a booked appointment, checked against the saved booking.
export function onboardingErrors(p: Practice, booked: Intake, patch: Partial<Intake>): string[] {
  // Requests saved before membership existed have no membership field.
  const merged = { ...booked, membership: booked.membership ?? '', agreement: booked.agreement ?? '', revision: p.revision, formsVersion: patch.formsVersion ?? booked.formsVersion } as Intake;
  for (const key of onboardingFields) if (patch[key] !== undefined) (merged as Record<string, unknown>)[key] = patch[key];
  if (isBookingOnly(merged)) return ['consentError'];
  const errors = validateFullIntake(p, merged, new Date(), [{ id: booked.slotId, startsAt: booked.slotId.split('|')[1] ?? '' }]);
  if (errors.includes('invalid')) return ['invalid'];
  return errors.filter(e => onboardingErrorCodes.includes(e));
}
function validateFullIntake(p: Practice, raw: unknown, now = new Date(), availableSlots?: Slot[]): string[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['invalid'];
  const d = raw as Intake;
  const fields = Object.keys(emptyIntake()).filter(k => !['consent', 'questionnaire'].includes(k));
  if (fields.some(k => typeof d[k as keyof Intake] !== 'string' || String(d[k as keyof Intake]).length > 2000) || typeof d.consent !== 'boolean') return ['invalid'];
  if (d.questionnaire !== undefined && (typeof d.questionnaire !== 'string' || d.questionnaire.length > 7000)) return ['invalid'];
  const errors: string[] = [];
  if (!languages.includes(d.language) || !['new', 'existing'].includes(d.kind) || !['schedule', 'refill', 'referral', 'records', 'frontdesk', 'doctorQuestion'].includes(d.action)) errors.push('invalid');
  if (d.revision !== p.revision) errors.push('configChanged');
  if (!/^[a-zA-Z0-9-]{16,80}$/.test(d.idempotencyKey)) errors.push('invalid');
  const vet = p.options?.practiceType === 'veterinary';
  // A pet may have a one-word name; a person needs a full name.
  if ((vet ? !d.name.trim() || d.name.length > 100 : d.name.trim().split(/\s+/).length < 2) || !realDob(d.dob, now) || !phoneLink(d.phone)) errors.push('identityError');
  if (d.kind === 'new' && d.action !== 'frontdesk' && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email) || d.address.trim().length < 8)) errors.push('registrationError');
  if (!['self', 'other'].includes(d.bookingFor)) errors.push('invalid');
  if (vet) {
    if (d.bookingFor !== 'other' || d.contactRelationship !== 'owner' || d.contactName.trim().split(/\s+/).length < 2 || d.contactName.length > 100 || !(petSpeciesList as readonly string[]).includes(d.petSpecies) || d.petBreed.length > 100) errors.push('petError');
  } else {
    if (d.petSpecies || d.petBreed) errors.push('invalid');
    if (d.bookingFor === 'other' && (!p.options?.familyBooking || d.contactName.trim().split(/\s+/).length < 2 || d.contactName.length > 100 || !(relationships as readonly string[]).includes(d.contactRelationship) || d.contactName.trim().toLocaleLowerCase() === d.name.trim().toLocaleLowerCase())) errors.push('contactError');
  }
  if (!d.consent || !signedByExpectedPerson(d) || d.formsVersion !== p.formsVersion) errors.push('consentError');
  if (!['schedule', 'frontdesk'].includes(d.action) && d.kind !== 'existing') errors.push('existingRequired');
  if (['frontdesk', 'doctorQuestion'].includes(d.action) && d.details.trim().length < 5) errors.push('questionError');
  if (d.action === 'doctorQuestion' && !p.scheduling.doctors.some(doctor => doctor.id === d.doctorId && doctor.visible)) errors.push('doctorError');
  if (d.action === 'schedule') {
    if (!readQuestionnaire(d.questionnaire, p.options?.specialtyTemplate || '', vet ? VET_QUESTIONNAIRE_VERSION : QUESTIONNAIRE_VERSION)) errors.push('questionnaireError');
    if (!getEligibleDoctors(p.scheduling, d.kind, d.specialtyId, d.serviceId).some(x => x.id === d.doctorId)) errors.push('eligibilityError');
    if (!(availableSlots ?? demoSlots(d.doctorId, now)).some(x => x.id === d.slotId)) errors.push('slotError');
    if (!insuranceOffered(p) ? d.coverage !== '' : d.coverage === 'self-pay' ? !p.selfPay : d.coverage !== 'insurance' || !p.carriers.includes(d.carrier) || !d.memberId.trim()) errors.push('coverageError');
    if (membershipAsked(p) ? !['member', 'joining'].includes(d.membership) : d.membership !== '') errors.push('membershipError');
    if (agreementRequired(p, d) ? d.agreement !== 'accepted' : d.agreement !== '') errors.push('agreementError');
    if (d.coverage === 'insurance' && p.referralServices.includes(d.serviceId) && !d.referral.trim()) errors.push('referralError');
  }
  if (d.action !== 'schedule' && d.agreement) errors.push('invalid');
  if (d.action === 'refill' && (!d.medication.trim() || !d.pharmacy.trim())) errors.push('refillError');
  if (['referral', 'records'].includes(d.action) && (!d.destination.trim() || !d.details.trim())) errors.push('detailsError');
  return [...new Set(errors)];
}
export function relevantIntake(input: Intake): Intake {
  const d = Object.fromEntries(Object.keys(emptyIntake()).map(key => [key, key === 'questionnaire' ? input.questionnaire ?? '' : input[key as keyof Intake]])) as Intake;
  if (d.action !== 'schedule') {
    d.specialtyId = ''; d.serviceId = ''; d.slotId = ''; d.questionnaire = '';
    d.coverage = ''; d.membership = ''; d.agreement = ''; d.carrier = ''; d.memberId = ''; d.referral = '';
    if (d.action !== 'doctorQuestion') d.doctorId = '';
  } else if (d.coverage !== 'insurance') {
    d.carrier = ''; d.memberId = ''; d.referral = '';
  }
  if (d.kind !== 'new' || d.action !== 'schedule') { d.email = ''; d.address = ''; }
  if (d.bookingFor !== 'other') { d.contactName = ''; d.contactRelationship = ''; }
  if (d.contactRelationship !== 'owner') { d.petSpecies = ''; d.petBreed = ''; }
  if (d.action !== 'refill') { d.medication = ''; d.pharmacy = ''; }
  if (!['referral', 'records'].includes(d.action)) d.destination = '';
  if (!['referral', 'records', 'frontdesk', 'doctorQuestion'].includes(d.action)) d.details = '';
  return d;
}
// What staff still have to do about payment for a request.
export function coverageStatusOf(d: Pick<Intake, 'action' | 'coverage' | 'questionnaire' | 'consent' | 'signature'> & { membership?: Membership }) {
  if (d.action !== 'schedule') return 'not-applicable';
  if (isBookingOnly(d)) return 'onboarding-pending';
  return d.coverage === 'insurance' ? 'staff-review-required' : d.coverage === 'self-pay' ? 'self-pay' : 'membership-only';
}
// Patient-reported, so staff confirm a member's status before the visit.
export function membershipStatusOf(d: { action: string; membership?: Membership }) {
  return d.action !== 'schedule' || !d.membership ? 'not-applicable' : d.membership === 'member' ? 'member-reported' : 'wants-to-join';
}
export function createHandoff(p: Practice, d: Intake, now = new Date(), availableSlots?: Slot[]) {
  const errors = validateIntake(p, d, now, availableSlots);
  if (errors.length) throw new Error(errors.join(','));
  d = relevantIntake(d);
  const specialty = p.scheduling.specialties.find(s => s.id === d.specialtyId);
  const service = specialty?.services.find(s => s.id === d.serviceId);
  const doctor = p.scheduling.doctors.find(s => s.id === d.doctorId);
  return { ...d, practiceName: p.name, id: `thin-${d.idempotencyKey}`, intakeChannel: 'visitconnect' as const, createdAt: now.toISOString(), status: 'pending', assignee: d.action === 'frontdesk' ? 'Front desk' : d.action === 'doctorQuestion' ? `Clinical team · ${doctor!.name}` : d.action === 'refill' || d.action === 'referral' ? 'Clinical team' : d.action === 'records' ? 'Records team' : 'Scheduling team', identityStatus: 'staff-verification-required', coverageStatus: coverageStatusOf(d), membershipStatus: membershipStatusOf(d), membershipAgreement: agreementRecord(p, d, now.toISOString()), onboarding: d.action !== 'schedule' ? 'not-applicable' as const : isBookingOnly(d) ? 'pending' as const : 'complete' as const, writeMode: 'disabled', emr: p.emrVendor || 'Athena', mapping: d.action === 'schedule' ? { specialtyEmrId: specialty!.emrId, appointmentTypeEmrId: service!.emrId, providerEmrId: doctor!.emrId } : null, appointment: d.action === 'schedule' ? `${specialty!.name} · ${service!.name} · ${doctor!.name}` : null, visitKind: d.action === 'schedule' ? visitKindOf(service) : null, signatureAt: d.signature ? now.toISOString() : '' };
}
export type StaffNote = { id: string; text: string; actorId: string; actor: string; createdAt: string };
// Instant booking: the slot is held in VC Concierge at submission; the EHR write, when connected, is recorded here.
export type BookingRecord = { mode: 'instant'; slotId: string; bookedAt: string; emr: { status: 'not-connected' | 'booked' | 'needs-staff'; appointmentId?: string; patientId?: string; matched?: boolean; vendor?: 'athena' | 'fhir'; reason?: string } };
export type Handoff = ReturnType<typeof createHandoff> & { owner?: Owner | null; patientUpdate?: PatientUpdate | null; dueAt?: string; completedAt?: string | null; staffNotes?: StaffNote[]; workflowVersion?: number; booking?: BookingRecord; eligibility?: EligibilityResult; membershipCheck?: MembershipCheck; reviewRequestedAt?: string; reviewRequestedBy?: string; checkIn?: CheckInRecord; textConsentAt?: string; messagePlan?: MessagePlan };

// A signature belongs to the details and language the patient just reviewed.
export function changeIntake(previous: Intake, patch: Partial<Intake>): Intake {
  const next = { ...previous, ...patch };
  const revised = (Object.keys(patch) as (keyof Intake)[]).some(key =>
    !['consent', 'signature', 'idempotencyKey'].includes(key) && previous[key] !== next[key]);
  if (revised || patch.consent === false) {
    next.consent = false;
    next.signature = '';
  }
  return next;
}

// Keep correction routing aligned with the patient form, including action changes.
export function correctionStep(errors: string[]): number | null {
  const groups = [
    ['identityError', 'registrationError', 'contactError', 'petError'],
    ['eligibilityError', 'slotError', 'slotTaken', 'existingRequired', 'refillError', 'detailsError', 'questionError', 'doctorError'],
    ['coverageError', 'membershipError', 'referralError'],
    ['questionnaireError', 'agreementError', 'consentError'],
  ];
  const index = groups.findIndex(group => group.some(error => errors.includes(error)));
  return index < 0 ? null : index + 1;
}
