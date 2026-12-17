import { TENANT_ID, type D1DatabaseLike } from './platform';
import { applyCharge, demoChargeOutcome, renewalStep, type MembershipCharge, type MembershipEventUpdate, type MembershipRecord } from '../membership-billing';

// Storage for memberships billed by VC Concierge. Every write is guarded by the row's version, so two renewal runs
// (or a renewal and a staff action) cannot bill the same period twice: the loser changes nothing.
export type MembershipRow = { id: string; request_id: string | null; member_name: string; member_dob: string; member_phone: string; plan_id: string; plan_name: string; interval: string; amount_cents: string; status: string; provider: string; provider_ref: string | null; current_period_end: string | null; cancel_at_period_end: string; failed_attempts: string; last_attempt_at: string | null; version: string; created_at: string; created_by: string; updated_at: string };
export const membershipFromRow = (r: MembershipRow): MembershipRecord => ({ id: r.id, requestId: r.request_id, memberName: r.member_name, memberDob: r.member_dob, memberPhone: r.member_phone, planId: r.plan_id, planName: r.plan_name, interval: r.interval as MembershipRecord['interval'], amountCents: Number(r.amount_cents), status: r.status as MembershipRecord['status'], provider: r.provider as MembershipRecord['provider'], providerRef: r.provider_ref, currentPeriodEnd: r.current_period_end, cancelAtPeriodEnd: r.cancel_at_period_end === '1', failedAttempts: Number(r.failed_attempts), lastAttemptAt: r.last_attempt_at, version: r.version, createdAt: r.created_at, createdBy: r.created_by, updatedAt: r.updated_at });
type ChargeRow = { id: string; membership_id: string; amount_cents: string; period_start: string; period_end: string; status: string; provider: string; created_at: string };
const chargeFromRow = (r: ChargeRow): MembershipCharge => ({ id: r.id, membershipId: r.membership_id, amountCents: Number(r.amount_cents), periodStart: r.period_start, periodEnd: r.period_end, status: r.status as MembershipCharge['status'], provider: r.provider as MembershipCharge['provider'], createdAt: r.created_at });

export function membershipAudit(db: D1DatabaseLike, actor: { id: string; name: string } | null, action: string, detail: string, now: string) {
  const id = crypto.randomUUID();
  return db.prepare('INSERT INTO audit_events (id, tenant_id, data_json, created_at) SELECT ?, ?, ?, ? WHERE changes() = 1').bind(id, TENANT_ID, JSON.stringify({ id, actor: actor?.name ?? 'Billing', actorId: actor?.id ?? 'system', actorType: actor ? 'staff' : 'system', action, detail, timestamp: now }), now);
}
const changed = (results: unknown[]) => (results[0] as { meta?: { changes?: number } })?.meta?.changes === 1;

export async function getMembership(db: D1DatabaseLike, id: string) {
  const row = await db.prepare('SELECT * FROM memberships WHERE tenant_id = ? AND id = ?').bind(TENANT_ID, id).first<MembershipRow>();
  return row ? membershipFromRow(row) : null;
}
export async function listMemberships(db: D1DatabaseLike, limit = 200) {
  const rows = await db.prepare('SELECT * FROM memberships WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?').bind(TENANT_ID, limit).all<MembershipRow>();
  return rows.results.map(membershipFromRow);
}
export async function membershipsForRequest(db: D1DatabaseLike, requestId: string) {
  const rows = await db.prepare('SELECT * FROM memberships WHERE tenant_id = ? AND request_id = ? ORDER BY created_at DESC LIMIT 5').bind(TENANT_ID, requestId).all<MembershipRow>();
  return rows.results.map(membershipFromRow);
}
// Candidates for a membership check: the same phone number (last 10 digits). Name and date of birth are matched in code.
export async function membershipsForPhone(db: D1DatabaseLike, phoneDigits: string) {
  const rows = await db.prepare('SELECT * FROM memberships WHERE tenant_id = ? AND member_phone = ? ORDER BY created_at DESC LIMIT 20').bind(TENANT_ID, phoneDigits).all<MembershipRow>();
  return rows.results.map(membershipFromRow);
}
export async function chargesFor(db: D1DatabaseLike, ids: string[]) {
  if (!ids.length) return [];
  const rows = await db.prepare(`SELECT * FROM membership_charges WHERE tenant_id = ? AND membership_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at DESC LIMIT 500`).bind(TENANT_ID, ...ids).all<ChargeRow>();
  return rows.results.map(chargeFromRow);
}

// One demo billing attempt for a membership's next period (or its first payment).
export async function chargeDemo(db: D1DatabaseLike, m: MembershipRecord, now: Date, actor: { id: string; name: string } | null) {
  const outcome = demoChargeOutcome(m.memberPhone);
  const { change, periodStart, periodEnd } = applyCharge(m, outcome, now);
  const at = now.toISOString();
  // The charge ID is fixed per period and attempt count, so a repeated run cannot record the same attempt twice.
  const ref = `demo-${m.id}-${periodStart}-${m.failedAttempts}`;
  const results = await db.batch([
    db.prepare('UPDATE memberships SET status = ?, current_period_end = ?, failed_attempts = ?, last_attempt_at = ?, version = ?, updated_at = ? WHERE tenant_id = ? AND id = ? AND version = ?').bind(change.status, change.currentPeriodEnd, String(change.failedAttempts), change.lastAttemptAt, crypto.randomUUID(), at, TENANT_ID, m.id, m.version),
    db.prepare('INSERT INTO membership_charges (id, tenant_id, membership_id, amount_cents, period_start, period_end, status, provider, provider_ref, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1').bind(crypto.randomUUID(), TENANT_ID, m.id, String(m.amountCents), periodStart, periodEnd, outcome, 'demo', ref, at),
    membershipAudit(db, actor, outcome === 'paid' ? 'Membership payment recorded (demo, no card charged)' : 'Membership payment failed (demo)', `${m.id} · ${m.planName} · ${m.interval}`, at),
  ]);
  return { changed: changed(results), outcome, status: change.status };
}

// Bills every demo membership whose period has ended, ends cancelled ones and lapses those past the grace period.
// There is no scheduler in the demo Worker yet, so this runs when staff open Memberships or press Run renewals.
export async function runDemoRenewals(db: D1DatabaseLike, now: Date, actor: { id: string; name: string } | null) {
  const rows = await db.prepare("SELECT * FROM memberships WHERE tenant_id = ? AND provider = 'demo' AND status IN ('active', 'past-due') AND current_period_end <= ? ORDER BY current_period_end LIMIT 50").bind(TENANT_ID, now.toISOString()).all<MembershipRow>();
  const summary = { charged: 0, failed: 0, ended: 0, lapsed: 0 };
  for (const m of rows.results.map(membershipFromRow)) {
    const step = renewalStep(m, now);
    if (step === 'charge') { const r = await chargeDemo(db, m, now, actor); if (r.changed) summary[r.outcome === 'paid' ? 'charged' : 'failed']++; continue; }
    if (step === 'end' || step === 'lapse') {
      const at = now.toISOString(), status = step === 'end' ? 'cancelled' : 'lapsed';
      const results = await db.batch([
        db.prepare('UPDATE memberships SET status = ?, version = ?, updated_at = ? WHERE tenant_id = ? AND id = ? AND version = ?').bind(status, crypto.randomUUID(), at, TENANT_ID, m.id, m.version),
        membershipAudit(db, actor, step === 'end' ? 'Membership ended at period end (cancelled)' : 'Membership lapsed after failed payments', `${m.id} · ${m.planName}`, at),
      ]);
      if (changed(results)) summary[step === 'end' ? 'ended' : 'lapsed']++;
    }
  }
  return summary;
}

// Applies a verified Stripe webhook event. Charges are recorded once per invoice.
export async function applyMembershipEvent(db: D1DatabaseLike, u: MembershipEventUpdate, now: string) {
  if (u.tenantId !== TENANT_ID) return false;
  const m = await getMembership(db, u.membershipId);
  if (!m || m.provider !== 'stripe') return false;
  const sets: string[] = [], values: unknown[] = [];
  const set = (column: string, value: unknown) => { sets.push(`${column} = ?`); values.push(value); };
  // A late "past due" never overrides a cancellation; a payment re-activates anything but a cancelled membership.
  if (u.status && !(m.status === 'cancelled' && u.status !== 'cancelled')) set('status', u.status);
  if (u.providerRef) set('provider_ref', u.providerRef);
  if (u.currentPeriodEnd) set('current_period_end', u.currentPeriodEnd);
  if (u.cancelAtPeriodEnd !== undefined) set('cancel_at_period_end', u.cancelAtPeriodEnd ? '1' : '0');
  if (u.charge?.status === 'paid') set('failed_attempts', '0');
  if (u.charge?.status === 'failed') set('failed_attempts', String(m.failedAttempts + 1));
  set('version', crypto.randomUUID()); set('updated_at', now);
  const statements = [db.prepare(`UPDATE memberships SET ${sets.join(', ')} WHERE tenant_id = ? AND id = ?`).bind(...values, TENANT_ID, m.id)];
  if (u.charge && u.charge.ref && u.charge.periodStart && u.charge.periodEnd) statements.push(db.prepare("INSERT INTO membership_charges (id, tenant_id, membership_id, amount_cents, period_start, period_end, status, provider, provider_ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'stripe', ?, ?) ON CONFLICT DO NOTHING").bind(crypto.randomUUID(), TENANT_ID, m.id, String(u.charge.amountCents), u.charge.periodStart, u.charge.periodEnd, u.charge.status, `${u.charge.ref}-${u.charge.status}`, now));
  statements.push(membershipAudit(db, null, u.charge ? (u.charge.status === 'paid' ? 'Membership payment received (Stripe)' : 'Membership payment failed (Stripe)') : 'Membership updated by Stripe', `${m.id} · ${u.status ?? m.status}`, now));
  await db.batch(statements);
  return true;
}
