// Pure rules for the practice options that close the gaps in the competitor feature matrix:
// Google review requests, patient payments, insurance eligibility checks and booking mode.
// Server routes and the UI both use these, so the same limits apply on each side.

import { DEFAULT_REMINDER_LEAD, messageChannelOptions, reminderLeadOptions, type MessageChannelOption } from './text-messages.ts';
import { isSpecialtyTemplateId, type SpecialtyTemplateId } from './specialty-templates.ts';
import { MAX_TELEHEALTH_URL, validTelehealthUrl } from './visit-kinds.ts';
import { readMembershipPlans, type MembershipPlan } from './membership-billing.ts';

export type BookingMode = 'request' | 'instant';
// specialtyTemplate '' means off: patients see only the general questionnaire.
// familyBooking: a parent, guardian or other family member can make the request for the patient.
// practiceType 'veterinary' asks for the owner and the pet; 'medical' (the default) covers medical and dental.
export type PracticeType = 'medical' | 'veterinary';
// How the practice is paid. 'hybrid' (the VC Concierge default): patients pay a membership fee and visits may also be
// billed to insurance. 'membership': membership only, no insurance at booking. 'insurance': a conventional practice.
export type BillingModel = 'insurance' | 'hybrid' | 'membership';
export const MAX_AGREEMENT_CHARS = 12000;

// Practice branding on patient pages ----------------------------------------
// The logo is stored as a data URL so pages load it from VC Concierge itself (the CSP allows only same-origin and
// data images). SVG is refused because it can carry script.
export const MAX_LOGO_CHARS = 140_000; // about 100 KB of image once base64 encoded
export function validLogo(value: string): boolean {
  return value === '' || (value.length <= MAX_LOGO_CHARS && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value));
}
const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
const luminance = (hex: string) => [0, 1, 2].map(i => channel(hex, i)).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
// White button text on the brand color must meet WCAG AA contrast (4.5:1).
export const whiteTextContrast = (hex: string) => 1.05 / (luminance(hex) + 0.05);
export function validBrandColor(value: string): boolean {
  return value === '' || (/^#[0-9a-fA-F]{6}$/.test(value) && whiteTextContrast(value) >= 4.5);
}
const mix = (hex: string, toward: number, amount: number) => '#' + [0, 1, 2].map(i => Math.round((channel(hex, i) * (1 - amount) + toward * amount) * 255).toString(16).padStart(2, '0')).join('');
// The three shades the patient pages use: buttons and marks, hover and active text, and soft backgrounds.
export function brandPalette(hex: string): { brand: string; dark: string; soft: string } | null {
  if (!hex || !validBrandColor(hex)) return null;
  const brand = hex.toLowerCase();
  return { brand, dark: mix(brand, 0, 0.18), soft: mix(brand, 1, 0.92) };
}
export const billingModels: readonly BillingModel[] = ['hybrid', 'membership', 'insurance'];
export type PracticeOptions = { practiceType: PracticeType; billingModel: BillingModel; membershipAgreement: string; brandColor: string; logoDataUrl: string; googleReviewUrl: string; paymentsEnabled: boolean; eligibilityChecks: boolean; bookingMode: BookingMode; specialtyTemplate: SpecialtyTemplateId | ''; familyBooking: boolean; athenaScheduling: boolean; athenaDepartmentId: string; athenaBooking: boolean; textMessages: boolean; messageChannel: MessageChannelOption; reminderLeadMinutes: number; verifiedCheckIn: boolean; telehealthUrl: string; membershipPlans: MembershipPlan[]; memberLine: string };
// verifiedCheckIn: patients confirm their details from a check-in link before they get a QR code (off by default).
// textMessages: send booked patients a link to their forms and a reminder before the visit (off by default).
// messageChannel and reminderLeadMinutes: how those messages are sent, and how long before the visit the reminder goes.
// athenaScheduling: read each doctor's open times from athenahealth (sandbox for now). athenaBooking: also book
// them back into athenahealth and match or create the patient's chart. Both are off by default.
export const defaultPracticeOptions: PracticeOptions = { practiceType: 'medical', billingModel: 'hybrid', membershipAgreement: '', brandColor: '', logoDataUrl: '', googleReviewUrl: '', paymentsEnabled: false, eligibilityChecks: false, bookingMode: 'request', specialtyTemplate: '', familyBooking: false, athenaScheduling: false, athenaDepartmentId: '', athenaBooking: false, textMessages: false, messageChannel: 'text', reminderLeadMinutes: DEFAULT_REMINDER_LEAD, verifiedCheckIn: false, telehealthUrl: '', membershipPlans: [], memberLine: '' };

const reviewHosts = ['g.page', 'www.google.com', 'google.com', 'search.google.com', 'maps.google.com', 'maps.app.goo.gl', 'g.co'];
// Only Google review destinations are accepted, so a published practice cannot send patients to an arbitrary site.
export function validReviewUrl(value: string): boolean {
  if (!value) return true;
  if (value.length > 500) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && reviewHosts.includes(url.hostname.toLowerCase());
  } catch { return false; }
}

export function readPracticeOptions(input: unknown, previous: Partial<PracticeOptions> = {}): PracticeOptions {
  const p = (input && typeof input === 'object' ? input : {}) as Partial<PracticeOptions>;
  const base = { ...defaultPracticeOptions, ...previous };
  const googleReviewUrl = p.googleReviewUrl === undefined ? base.googleReviewUrl : p.googleReviewUrl;
  if (typeof googleReviewUrl !== 'string' || !validReviewUrl(googleReviewUrl.trim())) throw new Error('Enter a Google review link that starts with https:// (for example https://g.page/r/...).');
  const bool = (key: 'paymentsEnabled' | 'eligibilityChecks' | 'familyBooking' | 'athenaScheduling' | 'athenaBooking' | 'textMessages' | 'verifiedCheckIn') => {
    const value = p[key] === undefined ? base[key] : p[key];
    if (typeof value !== 'boolean') throw new Error('Check the payment, eligibility, family booking, text message and check-in settings.');
    return value;
  };
  const bookingMode = p.bookingMode === undefined ? base.bookingMode : p.bookingMode;
  if (bookingMode !== 'request' && bookingMode !== 'instant') throw new Error('Choose request or instant booking.');
  const specialtyTemplate = p.specialtyTemplate === undefined ? base.specialtyTemplate : p.specialtyTemplate;
  if (specialtyTemplate !== '' && !isSpecialtyTemplateId(specialtyTemplate)) throw new Error('Choose a specialty starter setup or Off.');
  const messageChannel = p.messageChannel === undefined ? base.messageChannel : p.messageChannel;
  if (!messageChannelOptions.includes(messageChannel)) throw new Error('Choose text message, email or both for patient messages.');
  const reminderLeadMinutes = p.reminderLeadMinutes === undefined ? base.reminderLeadMinutes : p.reminderLeadMinutes;
  if (!reminderLeadOptions.includes(reminderLeadMinutes)) throw new Error('Choose when the reminder is sent from the list.');
  const practiceType = p.practiceType === undefined ? base.practiceType : p.practiceType;
  if (practiceType !== 'medical' && practiceType !== 'veterinary') throw new Error('Choose medical or veterinary practice type.');
  const billingModel = p.billingModel === undefined ? base.billingModel : p.billingModel;
  if (!billingModels.includes(billingModel)) throw new Error('Choose hybrid, membership only or insurance billing.');
  // The practice's own agreement text, reviewed by its attorney. People who want to join accept it before signing.
  const membershipAgreement = p.membershipAgreement === undefined ? base.membershipAgreement : p.membershipAgreement;
  if (typeof membershipAgreement !== 'string' || membershipAgreement.length > MAX_AGREEMENT_CHARS) throw new Error(`Keep the membership agreement under ${MAX_AGREEMENT_CHARS.toLocaleString('en-US')} characters.`);
  const brandColor = p.brandColor === undefined ? base.brandColor : p.brandColor;
  if (typeof brandColor !== 'string' || !validBrandColor(brandColor.trim())) throw new Error('Choose a brand color dark enough for white text, as #RRGGBB.');
  const logoDataUrl = p.logoDataUrl === undefined ? base.logoDataUrl : p.logoDataUrl;
  if (typeof logoDataUrl !== 'string' || !validLogo(logoDataUrl)) throw new Error('Use a PNG, JPEG or WebP logo under 100 KB.');
  const athenaDepartmentId = p.athenaDepartmentId === undefined ? base.athenaDepartmentId : p.athenaDepartmentId;
  if (typeof athenaDepartmentId !== 'string' || !/^\d{0,10}$/.test(athenaDepartmentId.trim())) throw new Error('The athenahealth department ID is a number, such as 1.');
  // The practice's own video room, shown on telehealth passes.
  const telehealthUrl = p.telehealthUrl === undefined ? base.telehealthUrl : p.telehealthUrl;
  if (typeof telehealthUrl !== 'string' || !validTelehealthUrl(telehealthUrl.trim())) throw new Error(`Enter the video visit link as an https:// address under ${MAX_TELEHEALTH_URL} characters.`);
  // Membership tiers and prices billed by VC Concierge (lib/membership-billing.ts).
  const membershipPlans = readMembershipPlans(p.membershipPlans === undefined ? base.membershipPlans : p.membershipPlans);
  // Members' direct phone or text line, shown beside the request buttons so the form never replaces direct access.
  const memberLine = p.memberLine === undefined ? (base.memberLine ?? '') : p.memberLine;
  if (typeof memberLine !== 'string' || (memberLine.trim() && !/^\+?\d{10,15}$/.test(memberLine.replace(/[\s().-]/g, '')))) throw new Error('Enter a valid member direct line, including area code, or leave it blank.');
  const athenaScheduling = bool('athenaScheduling');
  if (athenaScheduling && !athenaDepartmentId.trim()) throw new Error('Enter the athenahealth department ID to turn on athenahealth scheduling.');
  return { practiceType, billingModel, membershipAgreement: billingModel === 'insurance' ? '' : membershipAgreement.trim(), brandColor: brandColor.trim().toLowerCase(), logoDataUrl, googleReviewUrl: googleReviewUrl.trim(), paymentsEnabled: bool('paymentsEnabled'), eligibilityChecks: bool('eligibilityChecks'), bookingMode, specialtyTemplate, familyBooking: bool('familyBooking'), athenaScheduling, athenaDepartmentId: athenaDepartmentId.trim(), athenaBooking: athenaScheduling && bool('athenaBooking'), textMessages: bool('textMessages'), messageChannel, reminderLeadMinutes, verifiedCheckIn: bool('verifiedCheckIn'), telehealthUrl: telehealthUrl.trim(), membershipPlans: billingModel === 'insurance' ? [] : membershipPlans, memberLine: billingModel === 'insurance' ? '' : memberLine.trim() };
}

// Payments ---------------------------------------------------------------
export type PaymentStatus = 'requested' | 'paid' | 'cancelled';
export type PaymentProvider = 'demo' | 'stripe';
export type PaymentRecord = { id: string; requestId: string; amountCents: number; description: string; status: PaymentStatus; provider: PaymentProvider; version: string; createdAt: string; createdBy: string; paidAt: string | null };
export const MIN_PAYMENT_CENTS = 100;
export const MAX_PAYMENT_CENTS = 500_000;

export function parseAmountCents(value: unknown): number | null {
  if (typeof value === 'number') value = String(value);
  if (typeof value !== 'string') return null;
  const match = value.trim().replace(/^\$/, '').replace(/,/g, '').match(/^(\d{1,5})(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] || '0').padEnd(2, '0'));
  return cents >= MIN_PAYMENT_CENTS && cents <= MAX_PAYMENT_CENTS ? cents : null;
}
// Descriptions go to the payment processor, so they must not carry clinical details.
const paymentDescriptions = ['Copay', 'Visit balance', 'Self-pay visit', 'Membership fee', 'Membership renewal', 'Non-covered service', 'Deposit', 'Other balance'] as const;
export type PaymentDescription = typeof paymentDescriptions[number];
export const paymentDescriptionOptions = paymentDescriptions;
export function validPaymentDescription(value: unknown): value is PaymentDescription {
  return typeof value === 'string' && (paymentDescriptions as readonly string[]).includes(value);
}
export const formatCents = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

// Stripe Checkout, sent as form fields. Only the amount, a generic description and our own payment ID leave
// VC Concierge: no patient name, date of birth, contact or clinical detail is sent to the processor.
export function stripeCheckoutForm(payment: Pick<PaymentRecord, 'id' | 'amountCents' | 'description'>, practiceName: string, returnUrl: string, tenantId: string): URLSearchParams {
  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('line_items[0][quantity]', '1');
  form.set('line_items[0][price_data][currency]', 'usd');
  form.set('line_items[0][price_data][unit_amount]', String(payment.amountCents));
  form.set('line_items[0][price_data][product_data][name]', `${payment.description} · ${practiceName}`.slice(0, 120));
  form.set('client_reference_id', payment.id);
  form.set('metadata[payment_id]', payment.id);
  form.set('metadata[tenant_id]', tenantId);
  form.set('payment_intent_data[metadata][payment_id]', payment.id);
  form.set('success_url', `${returnUrl}${returnUrl.includes('?') ? '&' : '?'}payment=success`);
  form.set('cancel_url', `${returnUrl}${returnUrl.includes('?') ? '&' : '?'}payment=cancelled`);
  return form;
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
// Verifies a Stripe-Signature header (t=timestamp,v1=hmac) against the raw body.
export async function verifyStripeSignature(payload: string, header: string | null, secret: string, nowSeconds = Math.floor(Date.now() / 1000), toleranceSeconds = 300): Promise<boolean> {
  if (!header || !secret) return false;
  const parts = header.split(',').map(p => p.split('=') as [string, string]);
  const timestamp = Number(parts.find(([k]) => k === 't')?.[1]);
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!Number.isFinite(timestamp) || !signatures.length || Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${payload}`)));
  return signatures.some(signature => safeEqual(signature, expected));
}

// Insurance eligibility --------------------------------------------------
export type EligibilityResult = { status: 'active' | 'inactive' | 'unknown'; planName: string; copayCents: number | null; source: 'demo' | 'clearinghouse'; message: string; checkedAt: string; checkedBy: string };
export type EligibilityInput = { carrier: string; memberId: string; dob: string; serviceDate: string };
export interface EligibilityAdapter { id: string; live: boolean; check(input: EligibilityInput): Promise<Omit<EligibilityResult, 'checkedAt' | 'checkedBy'>> }

// Demo answers are predictable so a practice can see each outcome: member IDs ending in 0 are inactive,
// ending in 9 return no answer, and every other ID is active with a sample specialist copay.
export const demoEligibilityAdapter: EligibilityAdapter = {
  id: 'demo', live: false,
  async check({ carrier, memberId }) {
    const last = memberId.trim().slice(-1);
    if (last === '0') return { status: 'inactive', planName: carrier, copayCents: null, source: 'demo', message: 'Demo result: coverage not active on the visit date. Not from the insurer.' };
    if (last === '9') return { status: 'unknown', planName: carrier, copayCents: null, source: 'demo', message: 'Demo result: the payer did not answer. Verify by phone. Not from the insurer.' };
    return { status: 'active', planName: carrier, copayCents: 4000, source: 'demo', message: 'Demo result: active coverage, sample specialist copay. Not from the insurer.' };
  },
};
export function eligibilityInputFrom(record: { coverage?: string; carrier?: string; memberId?: string; dob?: string; slotId?: string }, now = new Date()): EligibilityInput | null {
  if (record.coverage !== 'insurance' || !record.carrier || !record.memberId?.trim() || !record.dob) return null;
  const requested = record.slotId?.split('|')[1];
  const serviceDate = requested && Number.isFinite(Date.parse(requested)) ? requested.slice(0, 10) : now.toISOString().slice(0, 10);
  return { carrier: record.carrier, memberId: record.memberId.trim(), dob: record.dob, serviceDate };
}

// Membership status (VC Concierge) ---------------------------------------
// Front desks at concierge practices check that a membership is current, not insurance coverage. A billing-system
// adapter (for example, Hint Health) can implement MembershipAdapter; until then the demo adapter answers.
// 'pending' (joined, first payment not made) and 'unknown' (billing system did not answer) come from live adapters.
export type MembershipCheckStatus = 'active' | 'past-due' | 'lapsed' | 'not-found' | 'pending' | 'unknown';
export type MembershipCheck = { status: MembershipCheckStatus; plan: string; source: 'demo' | 'billing-system'; message: string; checkedAt: string; checkedBy: string };
export type MembershipInput = { name: string; dob: string; phone: string };
export interface MembershipAdapter { id: string; live: boolean; check(input: MembershipInput): Promise<Omit<MembershipCheck, 'checkedAt' | 'checkedBy'>> }
// Demo answers are predictable so a practice can see each outcome, by the last digit of the patient's phone:
// 0 lapsed, 9 past due, 8 not found, anything else active.
export const demoMembershipAdapter: MembershipAdapter = {
  id: 'demo', live: false,
  async check({ phone }) {
    const last = phone.replace(/\D/g, '').slice(-1);
    if (last === '0') return { status: 'lapsed', plan: 'Individual membership', source: 'demo', message: 'Demo result: membership ended. Ask the patient to renew before the visit. Not from your billing system.' };
    if (last === '9') return { status: 'past-due', plan: 'Individual membership', source: 'demo', message: 'Demo result: membership payment is past due. Not from your billing system.' };
    if (last === '8') return { status: 'not-found', plan: '', source: 'demo', message: 'Demo result: no membership found for this name and date of birth. Not from your billing system.' };
    return { status: 'active', plan: 'Individual membership', source: 'demo', message: 'Demo result: membership is active. Not from your billing system.' };
  },
};
// Only patients who say they are members are checked; people who want to join have no membership yet.
export function membershipInputFrom(record: { action?: string; membership?: string; name?: string; dob?: string; phone?: string }): MembershipInput | null {
  if (record.action !== 'schedule' || record.membership !== 'member' || !record.name || !record.dob || !record.phone) return null;
  return { name: record.name, dob: record.dob, phone: record.phone };
}

// Review requests --------------------------------------------------------
// A review request is only offered for a completed in-person visit: the patient checked in, or staff completed review.
export function reviewRequestAllowed(record: { action: string; status: string }, passStatus: string | null, reviewUrl: string): boolean {
  return Boolean(reviewUrl) && record.action === 'schedule' && (passStatus === 'arrived' || record.status === 'completed');
}
export function reviewMessage(practiceName: string, reviewUrl: string): string {
  return `Thank you for visiting ${practiceName}. If you have a moment, we would appreciate a Google review: ${reviewUrl}\nPlease don't include medical details in your review.`;
}
