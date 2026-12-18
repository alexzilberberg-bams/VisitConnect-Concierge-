// Recurring membership billing (VC Concierge change list item 6, fallback path for practices without a billing tool).
// Pure rules shared by the server routes, the Stripe webhook and the UI.
//
// Two providers:
//  - 'demo': no card is collected. VC Concierge bills each period itself when renewals run, with predictable
//    outcomes so a practice can see every state (phone numbers ending in 9 fail; everything else succeeds).
//  - 'stripe': a Stripe subscription (Checkout mode=subscription) once STRIPE_SECRET_KEY is set. Stripe bills each
//    period and VC Concierge follows the webhook. Only the plan name, amount and our own IDs are sent to Stripe:
//    never the patient's name, date of birth, contact details or anything clinical.

export type MembershipInterval = 'month' | 'year';
// covers: what the fee pays for, in the practice's words. For a practice that also bills insurance, this should be
// services its payers don't already cover (Michael Isaacs, Dec 18: some payers count access itself as covered).
export type MembershipPlan = { id: string; name: string; monthlyCents: number; annualCents: number; covers?: string };
export const MAX_PLAN_COVERS = 300;
// Words that describe access rather than a separate service. Some payers (Independence Blue Cross, for example) count
// 24/7 phone access as a covered service, so a fee that pays for access may not be allowed for in-network practices.
const ACCESS_WORDS = /\b(24\s*\/\s*7|24 hours|after[- ]hours|same[- ]day|next[- ]day|direct (access|line|messag\w*|phone)|cell ?phone|text (your|the) doctor|phone access|access to (your|the) doctor|priority (access|scheduling|appointments?)|no wait|shorter wait)/i;
export const mentionsAccess = (text: string | undefined) => !!text && ACCESS_WORDS.test(text);
export type MembershipStatus = 'pending' | 'active' | 'past-due' | 'lapsed' | 'cancelled';
export type MembershipProvider = 'demo' | 'stripe';
export type MembershipRecord = {
  id: string; requestId: string | null; memberName: string; memberDob: string; memberPhone: string;
  planId: string; planName: string; interval: MembershipInterval; amountCents: number; status: MembershipStatus;
  provider: MembershipProvider; providerRef: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean;
  failedAttempts: number; lastAttemptAt: string | null; version: string; createdAt: string; createdBy: string; updatedAt: string;
};
export type MembershipCharge = { id: string; membershipId: string; amountCents: number; periodStart: string; periodEnd: string; status: 'paid' | 'failed'; provider: MembershipProvider; createdAt: string };

export const MAX_PLANS = 6;
export const MIN_PLAN_CENTS = 100;
export const MAX_PLAN_CENTS = 5_000_000; // $50,000, for annual executive plans
export const GRACE_DAYS = 14; // a past-due membership lapses this long after its period ended
export const MAX_FAILED_ATTEMPTS = 3;
export const RETRY_HOURS = 24; // past-due renewals are retried at most once a day
export const membershipStatusLabel: Record<MembershipStatus, string> = { pending: 'Waiting for first payment', active: 'Active', 'past-due': 'Payment past due', lapsed: 'Lapsed', cancelled: 'Cancelled' };

export const sampleMembershipPlans: MembershipPlan[] = [
  { id: 'individual', name: 'Individual', monthlyCents: 20_000, annualCents: 200_000, covers: 'Extended annual wellness assessment beyond what insurance pays for, a written personal health plan, nutrition and fitness coaching, travel medicine.' },
  { id: 'couple', name: 'Couple', monthlyCents: 35_000, annualCents: 350_000, covers: 'The Individual services for two people.' },
  { id: 'family', name: 'Family', monthlyCents: 45_000, annualCents: 450_000, covers: 'The Individual services for up to four people in one household.' },
];

const PLAN_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const cents = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && (value === 0 || (value >= MIN_PLAN_CENTS && value <= MAX_PLAN_CENTS));
// Plans are saved with the practice configuration. A price of 0 means that interval is not offered.
export function readMembershipPlans(value: unknown): MembershipPlan[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_PLANS) throw new Error(`Set up at most ${MAX_PLANS} membership plans.`);
  const plans = value.map(raw => {
    const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<MembershipPlan>;
    const name = typeof p.name === 'string' ? p.name.trim().replace(/\s+/g, ' ') : '';
    const id = typeof p.id === 'string' && p.id ? p.id : planIdFor(name);
    if (!name || name.length > 60 || !PLAN_ID.test(id)) throw new Error('Give each membership plan a name under 60 characters.');
    if (!cents(p.monthlyCents) || !cents(p.annualCents) || (!p.monthlyCents && !p.annualCents)) throw new Error(`Set a monthly or annual price for ${name} from $1 to $50,000.`);
    const covers = p.covers === undefined ? '' : typeof p.covers === 'string' ? p.covers.replace(/\s+/g, ' ').trim() : null;
    if (covers === null || covers.length > MAX_PLAN_COVERS) throw new Error(`Describe what ${name} covers in ${MAX_PLAN_COVERS} characters or fewer.`);
    return { id, name, monthlyCents: p.monthlyCents as number, annualCents: p.annualCents as number, ...(covers ? { covers } : {}) };
  });
  if (new Set(plans.map(p => p.id)).size !== plans.length) throw new Error('Each membership plan needs a different name.');
  return plans;
}
export const planIdFor = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'plan';
export function planPrice(plan: MembershipPlan, interval: MembershipInterval): number | null {
  const amount = interval === 'month' ? plan.monthlyCents : plan.annualCents;
  return amount > 0 ? amount : null;
}

// Calendar arithmetic: monthly memberships renew on the same day of the month, clamped to short months.
export function addInterval(iso: string, interval: MembershipInterval, count = 1): string {
  const d = new Date(iso);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear() + (interval === 'year' ? count : 0), d.getUTCMonth() + (interval === 'month' ? count : 0), 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString();
}

export type ChargeOutcome = 'paid' | 'failed';
export type MembershipChange = Pick<MembershipRecord, 'status' | 'currentPeriodEnd' | 'failedAttempts' | 'lastAttemptAt'>;
// The result of one billing attempt for the next period.
export function applyCharge(m: Pick<MembershipRecord, 'status' | 'currentPeriodEnd' | 'interval' | 'failedAttempts'>, outcome: ChargeOutcome, now: Date): { change: MembershipChange; periodStart: string; periodEnd: string } {
  const at = now.toISOString();
  // A renewal continues from the end of the paid period; a first payment or a rejoin starts today.
  const continues = m.currentPeriodEnd && (m.status === 'active' || m.status === 'past-due');
  const periodStart = continues ? m.currentPeriodEnd! : at;
  const periodEnd = addInterval(periodStart, m.interval);
  if (outcome === 'paid') return { change: { status: 'active', currentPeriodEnd: periodEnd, failedAttempts: 0, lastAttemptAt: at }, periodStart, periodEnd };
  const failedAttempts = m.failedAttempts + 1;
  const pastGrace = m.currentPeriodEnd ? now.getTime() > Date.parse(m.currentPeriodEnd) + GRACE_DAYS * 86_400_000 : false;
  const status: MembershipStatus = m.status === 'pending' ? 'pending' : failedAttempts >= MAX_FAILED_ATTEMPTS || pastGrace ? 'lapsed' : 'past-due';
  return { change: { status, currentPeriodEnd: m.currentPeriodEnd, failedAttempts, lastAttemptAt: at }, periodStart, periodEnd };
}

export type RenewalStep = 'charge' | 'end' | 'lapse' | null;
// What the renewal run does with one demo membership now. Stripe memberships are billed by Stripe.
export function renewalStep(m: Pick<MembershipRecord, 'provider' | 'status' | 'currentPeriodEnd' | 'cancelAtPeriodEnd' | 'lastAttemptAt'>, now: Date): RenewalStep {
  if (m.provider !== 'demo' || !m.currentPeriodEnd || (m.status !== 'active' && m.status !== 'past-due')) return null;
  const ended = Date.parse(m.currentPeriodEnd) <= now.getTime();
  if (!ended) return null;
  if (m.cancelAtPeriodEnd) return 'end';
  if (now.getTime() > Date.parse(m.currentPeriodEnd) + GRACE_DAYS * 86_400_000) return 'lapse';
  if (m.status === 'past-due' && m.lastAttemptAt && now.getTime() - Date.parse(m.lastAttemptAt) < RETRY_HOURS * 3_600_000) return null;
  return 'charge';
}

// Demo outcomes match the demo membership check: phone numbers ending in 9 have a failing card.
export const demoChargeOutcome = (phone: string): ChargeOutcome => phone.replace(/\D/g, '').endsWith('9') ? 'failed' : 'paid';

// Identity used to find a member's record: digits of the phone number plus date of birth.
export const phoneKey = (phone: string) => phone.replace(/\D/g, '').slice(-10);
const normalName = (name: string) => name.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
export function sameMember(m: Pick<MembershipRecord, 'memberName' | 'memberDob' | 'memberPhone'>, who: { name: string; dob: string; phone: string }): boolean {
  return m.memberDob === who.dob && phoneKey(m.memberPhone) === phoneKey(who.phone) && normalName(m.memberName) === normalName(who.name);
}
// The record that answers a membership check: the newest one that is not cancelled, else the newest.
export function currentMembership<T extends Pick<MembershipRecord, 'status' | 'createdAt' | 'memberName' | 'memberDob' | 'memberPhone'>>(records: T[], who: { name: string; dob: string; phone: string }): T | null {
  const mine = records.filter(m => sameMember(m, who)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return mine.find(m => m.status !== 'cancelled') ?? mine[0] ?? null;
}

// Stripe Checkout for the first payment of a subscription, sent as form fields.
export function stripeSubscriptionForm(m: Pick<MembershipRecord, 'id' | 'planName' | 'interval' | 'amountCents'>, practiceName: string, returnUrl: string, tenantId: string): URLSearchParams {
  const form = new URLSearchParams();
  form.set('mode', 'subscription');
  form.set('line_items[0][quantity]', '1');
  form.set('line_items[0][price_data][currency]', 'usd');
  form.set('line_items[0][price_data][unit_amount]', String(m.amountCents));
  form.set('line_items[0][price_data][recurring][interval]', m.interval);
  form.set('line_items[0][price_data][product_data][name]', `${m.planName} membership · ${practiceName}`.slice(0, 120));
  form.set('client_reference_id', m.id);
  form.set('metadata[membership_id]', m.id);
  form.set('metadata[tenant_id]', tenantId);
  form.set('subscription_data[metadata][membership_id]', m.id);
  form.set('subscription_data[metadata][tenant_id]', tenantId);
  const sep = returnUrl.includes('?') ? '&' : '?';
  form.set('success_url', `${returnUrl}${sep}membership=success`);
  form.set('cancel_url', `${returnUrl}${sep}membership=cancelled`);
  return form;
}

// Webhook events that change a membership. Returns null for anything else.
type StripeObject = Record<string, any>;
export type MembershipEventUpdate = { membershipId: string; tenantId: string; status?: MembershipStatus; providerRef?: string; currentPeriodEnd?: string; cancelAtPeriodEnd?: boolean; charge?: { amountCents: number; periodStart: string; periodEnd: string; status: 'paid' | 'failed'; ref: string } };
const fromUnix = (s: unknown) => typeof s === 'number' && Number.isFinite(s) ? new Date(s * 1000).toISOString() : undefined;
function invoiceMetadata(invoice: StripeObject): Record<string, string> {
  // Older API versions put it on subscription_details; newer ones under parent.subscription_details; line items carry it too.
  return invoice.subscription_details?.metadata ?? invoice.parent?.subscription_details?.metadata ?? invoice.lines?.data?.[0]?.metadata ?? {};
}
const subscriptionStatus: Record<string, MembershipStatus> = { active: 'active', trialing: 'active', past_due: 'past-due', unpaid: 'lapsed', canceled: 'cancelled', incomplete: 'pending', incomplete_expired: 'lapsed', paused: 'lapsed' };
export function membershipEventUpdate(event: { type?: string; data?: { object?: StripeObject } }): MembershipEventUpdate | null {
  const o = event.data?.object;
  if (!o || !event.type) return null;
  if (event.type === 'checkout.session.completed' && o.mode === 'subscription') {
    const meta = o.metadata ?? {};
    if (!meta.membership_id) return null;
    return { membershipId: meta.membership_id, tenantId: meta.tenant_id, providerRef: typeof o.subscription === 'string' ? o.subscription : o.subscription?.id };
  }
  if (event.type === 'invoice.paid' || event.type === 'invoice.payment_failed') {
    const meta = invoiceMetadata(o);
    if (!meta.membership_id) return null;
    const period = o.lines?.data?.[0]?.period ?? {};
    const periodStart = fromUnix(period.start) ?? fromUnix(o.period_start)!, periodEnd = fromUnix(period.end) ?? fromUnix(o.period_end)!;
    const paid = event.type === 'invoice.paid';
    return { membershipId: meta.membership_id, tenantId: meta.tenant_id, status: paid ? 'active' : 'past-due', ...(paid && periodEnd ? { currentPeriodEnd: periodEnd } : {}), charge: { amountCents: Number(paid ? o.amount_paid : o.amount_due) || 0, periodStart, periodEnd, status: paid ? 'paid' : 'failed', ref: String(o.id ?? '') } };
  }
  if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
    const meta = o.metadata ?? {};
    if (!meta.membership_id) return null;
    const status = event.type === 'customer.subscription.deleted' ? (o.cancel_at_period_end || o.cancellation_details?.reason === 'cancellation_requested' ? 'cancelled' : 'lapsed') : subscriptionStatus[o.status];
    const end = fromUnix(o.current_period_end ?? o.items?.data?.[0]?.current_period_end);
    return { membershipId: meta.membership_id, tenantId: meta.tenant_id, providerRef: o.id, ...(status ? { status } : {}), ...(end ? { currentPeriodEnd: end } : {}), cancelAtPeriodEnd: Boolean(o.cancel_at_period_end) };
  }
  return null;
}
