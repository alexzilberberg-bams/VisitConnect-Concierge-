// Check-in before the QR code: when a practice turns on verifiedCheckIn, the patient opens a check-in link,
// confirms or corrects their details, and only then gets the QR code (or, for telehealth and house calls, the visit
// pass, which has no QR code). Pure rules shared by the server and the UI;
// app/api/check-in/route.ts stores the result and issues the pass.
import { insuranceOffered, phoneLink, type Handoff, type Intake, type Practice } from './demo.ts';
import { readVisitAddress, type VisitKind } from './visit-kinds.ts';

// Stored on the request. appointmentAt is a confirmed time: the slot the patient booked, or the time staff confirmed.
// updated lists the fields the patient corrected, so staff know what to change in the EHR.
export type CheckInRecord = { status: 'waiting' | 'verified'; appointmentAt: string; verifiedAt?: string; verifiedBy?: 'patient' | 'staff'; staffName?: string; updated?: string[] };
export type CheckInState = 'unconfirmed' | 'waiting' | 'verified';
type Bookable = Pick<Handoff, 'action'> & Partial<Pick<Handoff, 'booking' | 'checkIn'>>;

export const verifiedCheckInOn = (p: Practice | null | undefined) => Boolean(p?.options?.verifiedCheckIn);

// An instantly booked time counts as confirmed. A requested time has no check-in until staff confirm it.
export function checkInOf(r: Bookable): CheckInRecord | null {
  if (r.action !== 'schedule') return null;
  if (r.checkIn) return r.checkIn;
  const start = r.booking?.mode === 'instant' ? r.booking.slotId.split('|')[1] : undefined;
  return start && Number.isFinite(Date.parse(start)) ? { status: 'waiting', appointmentAt: new Date(start).toISOString() } : null;
}
export const checkInState = (r: Bookable): CheckInState => checkInOf(r)?.status ?? 'unconfirmed';

// Online check-in closes two hours after the appointment starts, when links from text messages expire too.
export const CHECK_IN_GRACE_MS = 2 * 3_600_000;
export const checkInClosed = (c: CheckInRecord, now = new Date()) => now.getTime() > Date.parse(c.appointmentAt) + CHECK_IN_GRACE_MS;

// Opening the link is not enough to see saved details: the person also enters the patient's date of birth.
// A pet's birth date is often a guess, so owners enter the last four digits of their phone number instead.
export type ChallengeKind = 'dob' | 'phone4';
export const challengeKind = (r: Pick<Intake, 'contactRelationship'>): ChallengeKind => r.contactRelationship === 'owner' ? 'phone4' : 'dob';
export function challengePassed(r: Pick<Intake, 'contactRelationship' | 'dob' | 'phone'>, answer: unknown): boolean {
  if (typeof answer !== 'string' || !answer) return false;
  return challengeKind(r) === 'dob' ? answer === r.dob : /^\d{4}$/.test(answer) && answer === r.phone.replace(/\D/g, '').slice(-4);
}

export const checkInFields = ['phone', 'email', 'address', 'coverage', 'carrier', 'memberId', 'referral'] as const;
export type CheckInField = typeof checkInFields[number];
export type CheckInDetails = Pick<Intake, CheckInField>;
export const checkInFieldLabels: Record<CheckInField, string> = { phone: 'phone', email: 'email', address: 'address', coverage: 'payment method', carrier: 'insurance plan', memberId: 'member ID', referral: 'referral' };
export const checkInDetails = (r: CheckInDetails): CheckInDetails => ({ phone: r.phone, email: r.email, address: r.address, coverage: r.coverage, carrier: r.carrier, memberId: r.memberId, referral: r.referral });

// Name and date of birth are not editable here: they identify the patient, and the signature must match the name.
// A house call goes to the address confirmed here, so it is always required then.
export function readCheckInDetails(p: Practice, r: Pick<Intake, 'kind' | 'serviceId'>, input: unknown, visitKind: VisitKind = 'in-person'): { details: CheckInDetails; errors: string[] } {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const text = (key: CheckInField) => typeof raw[key] === 'string' ? (raw[key] as string).trim() : '';
  const details = checkInDetails(Object.fromEntries(checkInFields.map(key => [key, text(key)])) as unknown as CheckInDetails);
  if (!insuranceOffered(p)) details.coverage = '';
  if (details.coverage !== 'insurance') Object.assign(details, { carrier: '', memberId: '', referral: '' });
  const errors: string[] = [];
  if (checkInFields.some(key => details[key].length > 500)) errors.push('invalid');
  // New patients register with an email and address. Existing patients may leave them blank.
  const required = r.kind === 'new';
  const emailOk = details.email ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email) : !required;
  const houseCall = visitKind === 'house-call';
  if (houseCall) details.address = readVisitAddress(visitKind, details.address) ?? '';
  const addressOk = details.address ? details.address.length >= 8 : !required && !houseCall;
  if (!phoneLink(details.phone) || !emailOk || !addressOk) errors.push('contactDetailsError');
  // Membership-only practices never ask how a visit is paid.
  if (insuranceOffered(p) && (details.coverage === 'self-pay' ? !p.selfPay : details.coverage !== 'insurance' || !p.carriers.includes(details.carrier) || !details.memberId)) errors.push('coverageError');
  if (details.coverage === 'insurance' && p.referralServices.includes(r.serviceId) && !details.referral) errors.push('referralError');
  return { details, errors };
}
export const updatedFields = (before: CheckInDetails, after: CheckInDetails): CheckInField[] => checkInFields.filter(key => (before[key] ?? '') !== after[key]);

// The token follows "#", so browsers never send it in a page request.
export const checkInUrl = (origin: string, requestId: string, token: string) => `${origin}/verify#${encodeURIComponent(requestId)}.${token}`;
