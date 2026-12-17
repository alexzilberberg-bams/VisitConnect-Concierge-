import { getDatabase, getRuntimeBindings, practiceOrFallback, PRACTICE_NOT_SEEDED, TENANT_ID, type D1DatabaseLike } from '../../../lib/server/platform';
import { authorizeStaff } from '../../../lib/server/staff-access';
import { logError } from '../../../lib/server/log';
import { readBrowserJson, RequestBoundaryError } from '../../../lib/request-boundary';
import { defaultPracticeOptions } from '../../../lib/practice-options';
import { currentMembership, phoneKey, planPrice, stripeSubscriptionForm, type MembershipInterval } from '../../../lib/membership-billing';
import { chargeDemo, chargesFor, getMembership, listMemberships, membershipAudit, membershipsForPhone, membershipsForRequest, runDemoRenewals } from '../../../lib/server/memberships';
import type { Practice } from '../../../lib/demo';

export const dynamic = 'force-dynamic';
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
const stripeKey = () => { const key = getRuntimeBindings().STRIPE_SECRET_KEY; return typeof key === 'string' && /^(sk|rk)_(test|live)_/.test(key) ? key : ''; };
const changed = (results: unknown[]) => (results[0] as { meta?: { changes?: number } })?.meta?.changes === 1;
const PAY_WINDOW_MS = 30 * 86_400_000;
async function hash(token: string) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))), b => b.toString(16).padStart(2, '0')).join(''); }
async function practiceOf(db: D1DatabaseLike): Promise<Practice | null> {
  const row = await db.prepare('SELECT profile_json FROM tenant_state WHERE tenant_id = ?').bind(TENANT_ID).first<{ profile_json: string }>();
  return practiceOrFallback(row?.profile_json);
}
const validDob = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && v >= '1900-01-01' && v <= new Date().toISOString().slice(0, 10);
// What patients see on their pass: plan, price and status only.
const patientView = (m: { id: string; planName: string; interval: string; amountCents: number; status: string; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean; provider: string }) => ({ id: m.id, planName: m.planName, interval: m.interval, amountCents: m.amountCents, status: m.status, currentPeriodEnd: m.currentPeriodEnd, cancelAtPeriodEnd: m.cancelAtPeriodEnd, provider: m.provider });

export async function POST(request: Request) {
  let b: Record<string, any>;
  try { b = await readBrowserJson(request); } catch (e) { return json({ error: 'Invalid request.' }, e instanceof RequestBoundaryError ? e.status : 400); }
  const db = getDatabase(); if (!db) return json({ error: 'Storage unavailable.' }, 503);
  try {
    const practice = await practiceOf(db);
    if (!practice) return json({ error: PRACTICE_NOT_SEEDED }, 503);
    const options = { ...defaultPracticeOptions, ...practice.options };
    const now = new Date(), at = now.toISOString();

    // Patient side: the check-in pass token is the only credential, and it reveals only this request's memberships.
    if (b.operation === 'pass-memberships' || b.operation === 'start') {
      const token = typeof b.token === 'string' ? b.token.replace(/^VC1:/, '') : '';
      if (!/^[a-f0-9]{64}$/.test(token)) return json({ error: 'Pass unavailable.' }, 404);
      const pass = await db.prepare('SELECT request_id, status, expires_at FROM checkin_passes WHERE tenant_id = ? AND token_hash = ?').bind(TENANT_ID, await hash(token)).first<{ request_id: string; status: string; expires_at: string }>();
      if (!pass || pass.status === 'revoked' || Date.parse(pass.expires_at) + PAY_WINDOW_MS < Date.now()) return json({ error: 'Pass unavailable.' }, 404);
      const mine = (await membershipsForRequest(db, pass.request_id)).filter(m => m.status !== 'cancelled');
      if (b.operation === 'pass-memberships') return json({ memberships: mine.map(patientView), mode: stripeKey() ? 'stripe' : 'demo' });
      const target = mine.find(m => m.id === b.membershipId);
      if (!target || target.status !== 'pending' || target.provider !== 'stripe') return json({ error: 'This membership does not need a payment now.' }, 409);
      const key = stripeKey();
      if (!key) return json({ error: 'Card payments are not set up. Please pay at the front desk.' }, 409);
      const origin = new URL(request.url).origin;
      const response = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': `${target.id}-${target.version}` }, body: stripeSubscriptionForm(target, practice.name, `${origin}/pass`, TENANT_ID) });
      const session = await response.json() as { id?: string; url?: string };
      if (!response.ok || !session.url) return json({ error: 'Payments are temporarily unavailable. Please try again or pay at the front desk.' }, 502);
      return json({ checkoutUrl: session.url });
    }

    const viewOnly = b.operation === 'list' || b.operation === 'for-request';
    const user = await authorizeStaff(db, request, viewOnly ? 'view' : 'change-status');
    if (!user) return json({ error: 'Sign in with staff access.' }, 403);
    if (options.billingModel === 'insurance') return json({ error: 'This practice does not use memberships. Change Billing in Practice setup first.' }, 409);
    const canBill = user.permissions.includes('change-status');

    if (b.operation === 'list') {
      // No scheduler runs in the demo Worker yet, so due demo renewals are billed when staff open this list.
      const renewals = canBill ? await runDemoRenewals(db, now, user) : null;
      const memberships = await listMemberships(db);
      const charges = await chargesFor(db, memberships.map(m => m.id));
      return json({ memberships, charges, plans: options.membershipPlans, stripe: Boolean(stripeKey()), renewals });
    }
    if (b.operation === 'for-request') {
      if (typeof b.requestId !== 'string' || b.requestId.length > 100) return json({ error: 'Invalid request.' }, 400);
      return json({ memberships: await membershipsForRequest(db, b.requestId), plans: options.membershipPlans, stripe: Boolean(stripeKey()) });
    }
    if (b.operation === 'run-renewals') return json({ renewals: await runDemoRenewals(db, now, user) });

    if (b.operation === 'enroll') {
      if (typeof b.membershipId !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(b.membershipId)) return json({ error: 'Invalid membership reference. Reload and retry.' }, 422);
      const id = `mem-${b.membershipId}`;
      const existing = await getMembership(db, id);
      if (existing) return json({ membership: existing }); // the same enrollment sent twice
      const plan = options.membershipPlans.find(p => p.id === b.planId);
      if (!plan) return json({ error: options.membershipPlans.length ? 'Choose a membership plan.' : 'Add membership plans in Practice setup first.' }, 422);
      const interval: MembershipInterval = b.interval === 'year' ? 'year' : 'month';
      const amountCents = planPrice(plan, interval);
      if (amountCents === null) return json({ error: `${plan.name} is not offered ${interval === 'year' ? 'yearly' : 'monthly'}.` }, 422);
      let who: { name: string; dob: string; phone: string }, requestId: string | null = null;
      if (b.requestId !== undefined) {
        if (typeof b.requestId !== 'string' || !/^thin-[a-zA-Z0-9-]{16,80}$/.test(b.requestId)) return json({ error: 'Request not found.' }, 404);
        const row = await db.prepare('SELECT data_json FROM intake_requests WHERE tenant_id = ? AND id = ?').bind(TENANT_ID, b.requestId).first<{ data_json: string }>();
        if (!row) return json({ error: 'Request not found.' }, 404);
        const r = JSON.parse(row.data_json);
        if (r.action !== 'schedule') return json({ error: 'Memberships start from appointment requests.' }, 409);
        who = { name: r.name, dob: r.dob, phone: r.phone }; requestId = b.requestId;
      } else {
        who = { name: typeof b.name === 'string' ? b.name.trim().replace(/\s+/g, ' ') : '', dob: b.dob, phone: typeof b.phone === 'string' ? b.phone : '' };
      }
      if (who.name.length < 2 || who.name.length > 100 || !validDob(who.dob) || phoneKey(who.phone).length !== 10) return json({ error: 'Enter the member\'s full name, date of birth and 10-digit phone number.' }, 422);
      const current = currentMembership(await membershipsForPhone(db, phoneKey(who.phone)), who);
      if (current && ['pending', 'active', 'past-due'].includes(current.status)) return json({ error: `This person already has a ${current.planName} membership (${current.status}). Cancel it before starting another.` }, 409);
      const provider = stripeKey() ? 'stripe' : 'demo';
      await db.batch([
        db.prepare("INSERT INTO memberships (id, tenant_id, request_id, member_name, member_dob, member_phone, plan_id, plan_name, interval, amount_cents, status, provider, version, created_at, created_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING").bind(id, TENANT_ID, requestId, who.name, who.dob, phoneKey(who.phone), plan.id, plan.name, interval, String(amountCents), provider, crypto.randomUUID(), at, user.name, at),
        membershipAudit(db, user, 'Membership started', `${id} · ${plan.name} · ${interval}${requestId ? ` · ${requestId}` : ''}`, at),
      ]);
      let m = await getMembership(db, id);
      // Demo billing takes the first payment at once. With Stripe, the patient starts the subscription from their pass.
      if (m && provider === 'demo') { await chargeDemo(db, m, now, user); m = await getMembership(db, id); }
      return json({ membership: m }, 201);
    }

    const m = typeof b.membershipId === 'string' ? await getMembership(db, b.membershipId) : null;
    if (!m) return json({ error: 'Membership not found.' }, 404);
    if (typeof b.expectedVersion !== 'string' || b.expectedVersion !== m.version) return json({ error: 'This membership changed. Refresh and check its status.' }, 409);

    if (b.operation === 'cancel') {
      if (m.status === 'cancelled' || m.status === 'lapsed') return json({ error: 'This membership has already ended.' }, 409);
      // Not yet paid: end it now. Paid: it stays active until the end of the period already paid for.
      const immediate = m.status === 'pending' || !m.currentPeriodEnd;
      if (!immediate && m.provider === 'stripe' && m.providerRef) {
        const key = stripeKey();
        if (!key) return json({ error: 'Stripe is not configured on this server, so this subscription cannot be changed here. Cancel it in Stripe.' }, 409);
        const response = await fetch(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(m.providerRef)}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ cancel_at_period_end: 'true' }) });
        if (!response.ok) return json({ error: 'Stripe did not accept the cancellation. Try again or cancel it in Stripe.' }, 502);
      }
      const results = await db.batch([
        db.prepare(`UPDATE memberships SET ${immediate ? "status = 'cancelled'" : "cancel_at_period_end = '1'"}, version = ?, updated_at = ? WHERE tenant_id = ? AND id = ? AND version = ?`).bind(crypto.randomUUID(), at, TENANT_ID, m.id, m.version),
        membershipAudit(db, user, immediate ? 'Membership cancelled before first payment' : 'Membership set to end at period end', `${m.id} · ${m.planName}`, at),
      ]);
      if (!changed(results)) return json({ error: 'This membership changed. Refresh and check its status.' }, 409);
      return json({ membership: await getMembership(db, m.id) });
    }
    if (b.operation === 'bill-now') {
      // Demo only: take the next payment now (or retry a failed one), to show renewals and failures without waiting.
      if (m.provider !== 'demo') return json({ error: 'Stripe bills this membership on its own schedule.' }, 409);
      if (!['pending', 'active', 'past-due'].includes(m.status) || m.cancelAtPeriodEnd) return json({ error: 'This membership is not being billed.' }, 409);
      const r = await chargeDemo(db, m, now, user);
      if (!r.changed) return json({ error: 'This membership changed. Refresh and check its status.' }, 409);
      return json({ membership: await getMembership(db, m.id), outcome: r.outcome });
    }
    return json({ error: 'Unknown operation.' }, 400);
  } catch (e) { logError('memberships', e); return json({ error: 'Unable to complete this action. Please try again.' }, 500); }
}
