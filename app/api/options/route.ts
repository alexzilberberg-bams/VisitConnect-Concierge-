import { getDatabase, getRuntimeBindings, practiceOrFallback, PRACTICE_NOT_SEEDED, TENANT_ID, type D1DatabaseLike } from '../../../lib/server/platform';
import { authorizeStaff } from '../../../lib/server/staff-access';
import { logError } from '../../../lib/server/log';
import { liveScheduling } from '../../../lib/server/scheduling-source';
import { bookRecordInAthena } from '../../../lib/staff-athena-booking';
import { readBrowserJson, RequestBoundaryError } from '../../../lib/request-boundary';
import type { Practice } from '../../../lib/demo';
import { setOptOut, textFormsLink, textSummary } from '../../../lib/server/text-messages';
import { contactFor, messagePlanOf, reachableChannels } from '../../../lib/text-messages';
import { checkMembership, hintConfigured, hintMembershipAdapter, vcBillingMembershipAdapter, type ChainedMembershipAdapter } from '../../../lib/membership-adapters';
import { membershipsForPhone } from '../../../lib/server/memberships';
import { defaultPracticeOptions, demoEligibilityAdapter, demoMembershipAdapter, membershipInputFrom, type MembershipCheck, eligibilityInputFrom, parseAmountCents, reviewMessage, reviewRequestAllowed, stripeCheckoutForm, validPaymentDescription, type EligibilityResult, type PaymentRecord } from '../../../lib/practice-options';

export const dynamic = 'force-dynamic';
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
const PAY_WINDOW_MS = 30 * 86_400_000;
type PaymentRow = { id: string; request_id: string; amount_cents: string; description: string; status: string; provider: string; version: string; created_at: string; created_by: string; paid_at: string | null };
const payment = (r: PaymentRow): PaymentRecord => ({ id: r.id, requestId: r.request_id, amountCents: Number(r.amount_cents), description: r.description, status: r.status as PaymentRecord['status'], provider: r.provider as PaymentRecord['provider'], version: r.version, createdAt: r.created_at, createdBy: r.created_by, paidAt: r.paid_at });
async function hash(token: string) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))), b => b.toString(16).padStart(2, '0')).join(''); }
async function practiceOf(db: D1DatabaseLike): Promise<Practice | null> {
  const row = await db.prepare('SELECT profile_json FROM tenant_state WHERE tenant_id = ?').bind(TENANT_ID).first<{ profile_json: string }>();
  return practiceOrFallback(row?.profile_json);
}
const optionsOf = (p: Practice) => ({ ...defaultPracticeOptions, ...p.options });
const stripeKey = () => { const key = getRuntimeBindings().STRIPE_SECRET_KEY; return typeof key === 'string' && /^(sk|rk)_(test|live)_/.test(key) ? key : ''; };
function audit(db: D1DatabaseLike, actor: { id: string; name: string } | null, action: string, detail: string, now: string) {
  const id = crypto.randomUUID();
  return db.prepare('INSERT INTO audit_events (id, tenant_id, data_json, created_at) SELECT ?, ?, ?, ? WHERE changes() = 1').bind(id, TENANT_ID, JSON.stringify({ id, actor: actor?.name ?? 'Patient', actorId: actor?.id ?? null, actorType: actor ? 'staff' : 'pass-holder', action, detail, timestamp: now }), now);
}
const changed = (results: unknown[]) => (results[0] as { meta?: { changes?: number } })?.meta?.changes === 1;
async function requestRecord(db: D1DatabaseLike, id: unknown) {
  if (typeof id !== 'string' || !/^thin-[a-zA-Z0-9-]{16,80}$/.test(id)) return null;
  const row = await db.prepare('SELECT data_json FROM intake_requests WHERE tenant_id = ? AND id = ?').bind(TENANT_ID, id).first<{ data_json: string }>();
  return row ? JSON.parse(row.data_json) : null;
}
async function paymentsFor(db: D1DatabaseLike, requestId: string) {
  const rows = await db.prepare('SELECT * FROM payment_requests WHERE tenant_id = ? AND request_id = ? ORDER BY created_at DESC LIMIT 20').bind(TENANT_ID, requestId).all<PaymentRow>();
  return rows.results.map(payment);
}
async function passStatus(db: D1DatabaseLike, requestId: string) {
  return (await db.prepare('SELECT status FROM checkin_passes WHERE tenant_id = ? AND request_id = ?').bind(TENANT_ID, requestId).first<{ status: string }>())?.status ?? null;
}

export async function POST(request: Request) {
  let b: Record<string, any>;
  try { b = await readBrowserJson(request); } catch (e) { return json({ error: 'Invalid request.' }, e instanceof RequestBoundaryError ? e.status : 400); }
  const db = getDatabase(); if (!db) return json({ error: 'Storage unavailable.' }, 503);
  try {
    const practice = await practiceOf(db);
    if (!practice) return json({ error: PRACTICE_NOT_SEEDED }, 503);
    const options = optionsOf(practice), now = new Date().toISOString();
    // Patient side: the check-in pass token is the only credential, and it reveals only this request's payments.
    if (b.operation === 'pass-options' || b.operation === 'pay') {
      const token = typeof b.token === 'string' ? b.token.replace(/^VC1:/, '') : '';
      if (!/^[a-f0-9]{64}$/.test(token)) return json({ error: 'Pass unavailable.' }, 404);
      const pass = await db.prepare('SELECT request_id, status, expires_at FROM checkin_passes WHERE tenant_id = ? AND token_hash = ?').bind(TENANT_ID, await hash(token)).first<{ request_id: string; status: string; expires_at: string }>();
      if (!pass || pass.status === 'revoked' || Date.parse(pass.expires_at) + PAY_WINDOW_MS < Date.now()) return json({ error: 'Pass unavailable.' }, 404);
      const payments = (await paymentsFor(db, pass.request_id)).filter(p => p.status !== 'cancelled');
      if (b.operation === 'pass-options') return json({ practiceName: practice.name, payments, reviewUrl: pass.status === 'arrived' ? options.googleReviewUrl : '', paymentMode: stripeKey() ? 'stripe' : 'demo' });
      const target = payments.find(p => p.id === b.paymentId);
      if (!target || target.status !== 'requested') return json({ error: 'This payment is no longer due.' }, 409);
      const key = stripeKey();
      if (!key) {
        // Demo mode: no card is collected. The payment is marked paid so the practice can see the full workflow.
        const results = await db.batch([
          db.prepare("UPDATE payment_requests SET status = 'paid', provider = 'demo', paid_at = ?, version = ? WHERE tenant_id = ? AND id = ? AND status = 'requested'").bind(now, crypto.randomUUID(), TENANT_ID, target.id),
          audit(db, null, 'Payment recorded (demo, no card charged)', `${target.requestId} · ${target.id}`, now),
        ]);
        return changed(results) ? json({ paid: true, mode: 'demo' }) : json({ error: 'This payment is no longer due.' }, 409);
      }
      const origin = new URL(request.url).origin;
      const response = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': `${target.id}-${target.version}` }, body: stripeCheckoutForm(target, practice.name, `${origin}/pass`, TENANT_ID) });
      const session = await response.json() as { id?: string; url?: string };
      if (!response.ok || !session.url || !session.id) return json({ error: 'Payments are temporarily unavailable. Please try again or pay at the front desk.' }, 502);
      await db.prepare('UPDATE payment_requests SET provider_ref = ? WHERE tenant_id = ? AND id = ?').bind(session.id, TENANT_ID, target.id).run();
      return json({ checkoutUrl: session.url, mode: 'stripe' });
    }

    const viewOnly = b.operation === 'summary';
    const user = await authorizeStaff(db, request, viewOnly ? 'view' : 'change-status');
    if (!user) return json({ error: 'Sign in with staff access.' }, 403);
    if (b.operation === 'payment-cancel') {
      if (typeof b.paymentId !== 'string' || typeof b.expectedVersion !== 'string') return json({ error: 'Invalid payment.' }, 400);
      const row = await db.prepare('SELECT * FROM payment_requests WHERE tenant_id = ? AND id = ?').bind(TENANT_ID, b.paymentId).first<PaymentRow>();
      if (!row) return json({ error: 'Payment not found.' }, 404);
      const results = await db.batch([
        db.prepare("UPDATE payment_requests SET status = 'cancelled', version = ? WHERE tenant_id = ? AND id = ? AND version = ? AND status = 'requested'").bind(crypto.randomUUID(), TENANT_ID, b.paymentId, b.expectedVersion),
        audit(db, user, 'Payment request cancelled', `${row.request_id} · ${row.id}`, now),
      ]);
      if (!changed(results)) return json({ error: 'This payment changed. Refresh and check its status.' }, 409);
      return json({ payments: await paymentsFor(db, row.request_id) });
    }
    const record = await requestRecord(db, b.requestId);
    if (!record) return json({ error: 'Request not found.' }, 404);
    const status = await passStatus(db, record.id);
    if (viewOnly) return json({ options: { ...options, stripe: Boolean(stripeKey()), eligibilityAdapter: demoEligibilityAdapter.id }, payments: await paymentsFor(db, record.id), passStatus: status, reviewAllowed: reviewRequestAllowed(record, status, options.googleReviewUrl), reviewRequestedAt: record.reviewRequestedAt ?? null, eligibility: record.eligibility ?? null, membershipCheck: record.membershipCheck ?? null, booking: record.booking ?? null, texts: record.action === 'schedule' && options.textMessages ? await textSummary(db, record) : null });

    if (b.operation === 'athena-book') {
      const emr = record.booking?.emr;
      if (record.booking?.mode !== 'instant' || !emr) return json({ error: 'This request was not booked by the patient.' }, 409);
      if (emr.status === 'booked') return json({ emr });
      if (!practice.options?.athenaScheduling || !practice.options?.athenaBooking) return json({ error: 'Turn on booking into athenahealth in Practice setup first.' }, 409);
      // Staff wait for this call, so it may run longer than the patient-facing limits.
      const live = liveScheduling(practice, { bookingTimeoutMs: 240_000 });
      if (!live || live.vendor !== 'athena') return json({ error: 'athenahealth is not connected. Check the athenahealth keys on this server.' }, 409);
      let result;
      try { result = await bookRecordInAthena(live, record); }
      catch (e) { result = { status: 'needs-staff' as const, reason: `athenahealth booking failed: ${(e as Error).message} athenahealth may still be saving it. Wait a few minutes, then press Book in athenahealth again: it checks first and will not book twice.` }; }
      const next = { vendor: 'athena', ...result };
      await db.batch([
        db.prepare("UPDATE intake_requests SET data_json = json_set(data_json, '$.booking.emr', json(?), '$.writeMode', ?), updated_at = ? WHERE tenant_id = ? AND id = ?").bind(JSON.stringify(next), result.status === 'booked' ? 'ehr-booked' : 'disabled', now, TENANT_ID, record.id),
        audit(db, user, result.status === 'booked' ? 'Appointment booked in athenahealth' : 'athenahealth booking needs staff', `${record.id} · ${result.status === 'booked' ? `appointment ${result.appointmentId}` : result.reason}`, now),
      ]);
      return json({ emr: next });
    }
    // Patient messages: resend the forms link, or record that the patient asked (by phone or in person) to stop or restart texts.
    if (b.operation === 'text-forms-link') {
      if (!options.textMessages) return json({ error: 'Turn on patient messages in Practice setup first.' }, 409);
      if (record.action !== 'schedule' || record.onboarding !== 'pending') return json({ error: 'This patient has no forms left to finish.' }, 409);
      if (!record.textConsentAt) return json({ error: 'The patient did not agree to messages when booking.' }, 409);
      const recent = await db.prepare("SELECT COUNT(DISTINCT created_at) AS count FROM text_messages WHERE tenant_id = ? AND request_id = ? AND kind = 'intake' AND created_at > ?").bind(TENANT_ID, record.id, new Date(Date.now() - 86_400_000).toISOString()).first<{ count: number }>();
      if (Number(recent?.count) >= 3) return json({ error: 'The forms link was already sent 3 times today.' }, 429);
      return json({ messages: await textFormsLink(db, practice, record, new URL(request.url).origin) });
    }
    if (b.operation === 'text-opt-out' || b.operation === 'text-opt-in') {
      const channels = reachableChannels(messagePlanOf(record)?.channels ?? [], record);
      if (!channels.length) return json({ error: 'This request has no mobile number or email address to send to.' }, 409);
      const out = b.operation === 'text-opt-out';
      for (const channel of channels) await setOptOut(db, contactFor(channel, record)!, out, `staff:${user.id}`, now, channel);
      const auditId = crypto.randomUUID();
      await db.prepare('INSERT INTO audit_events (id, tenant_id, data_json, created_at) VALUES (?, ?, ?, ?)').bind(auditId, TENANT_ID, JSON.stringify({ id: auditId, actor: user.name, actorId: user.id, actorType: 'staff', action: out ? 'Messages stopped at patient request' : 'Messages restarted at patient request', detail: `${record.id} · recorded by staff`, timestamp: now }), now).run();
      return json({ optedOut: out });
    }
    if (b.operation === 'review-request') {
      if (!reviewRequestAllowed(record, status, options.googleReviewUrl)) return json({ error: options.googleReviewUrl ? 'Review requests open after the patient checks in or staff complete the visit.' : 'Add the practice Google review link in Practice setup first.' }, 409);
      await db.batch([
        db.prepare("UPDATE intake_requests SET data_json = json_set(data_json, '$.reviewRequestedAt', ?, '$.reviewRequestedBy', ?), updated_at = ? WHERE tenant_id = ? AND id = ?").bind(now, user.name, now, TENANT_ID, record.id),
        audit(db, user, 'Google review requested', `${record.id} · link shared with patient by staff`, now),
      ]);
      return json({ message: reviewMessage(practice.name, options.googleReviewUrl), url: options.googleReviewUrl, reviewRequestedAt: now });
    }
    if (b.operation === 'payment-request') {
      if (!options.paymentsEnabled) return json({ error: 'Turn on patient payments in Practice setup first.' }, 409);
      if (record.action !== 'schedule') return json({ error: 'Payments can be requested for appointment requests only.' }, 409);
      const amountCents = parseAmountCents(b.amount);
      if (amountCents === null) return json({ error: 'Enter an amount from $1.00 to $5,000.00.' }, 422);
      if (!validPaymentDescription(b.description)) return json({ error: 'Choose what the payment is for.' }, 422);
      if (typeof b.paymentId !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(b.paymentId)) return json({ error: 'Invalid payment reference. Reload and retry.' }, 422);
      const open = await db.prepare("SELECT COUNT(*) AS count FROM payment_requests WHERE tenant_id = ? AND request_id = ? AND status = 'requested'").bind(TENANT_ID, record.id).first<{ count: number }>();
      if (Number(open?.count) >= 5) return json({ error: 'This request already has 5 open payments. Cancel one first.' }, 409);
      const id = `pay-${b.paymentId}`;
      await db.batch([
        db.prepare("INSERT INTO payment_requests (id, tenant_id, request_id, amount_cents, description, status, provider, version, created_at, created_by) VALUES (?, ?, ?, ?, ?, 'requested', ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING").bind(id, TENANT_ID, record.id, String(amountCents), b.description, stripeKey() ? 'stripe' : 'demo', crypto.randomUUID(), now, user.name),
        audit(db, user, 'Payment requested', `${record.id} · ${id} · ${b.description}`, now),
      ]);
      return json({ payments: await paymentsFor(db, record.id) });
    }
    if (b.operation === 'membership-check') {
      if (options.billingModel === 'insurance') return json({ error: 'This practice does not use memberships. Change Billing in Practice setup first.' }, 409);
      const input = membershipInputFrom(record);
      if (!input) return json({ error: record.membership === 'joining' ? 'This patient wants to join, so there is no membership to check yet.' : 'This request has no membership to check.' }, 409);
      // Hint Health when its key is set, then VC Concierge's own membership billing, then the demo answer.
      const hint = hintConfigured(getRuntimeBindings());
      const chain: ChainedMembershipAdapter[] = [...(hint ? [hintMembershipAdapter(hint)] : []), vcBillingMembershipAdapter(phone => membershipsForPhone(db, phone))];
      const { adapter: _adapter, ...answer } = await checkMembership(chain, input, demoMembershipAdapter);
      const membershipCheck: MembershipCheck = { ...answer, checkedAt: now, checkedBy: user.name };
      await db.batch([
        db.prepare("UPDATE intake_requests SET data_json = json_set(data_json, '$.membershipCheck', json(?)), updated_at = ? WHERE tenant_id = ? AND id = ?").bind(JSON.stringify(membershipCheck), now, TENANT_ID, record.id),
        audit(db, user, 'Membership checked', `${record.id} · ${membershipCheck.status} · ${membershipCheck.source === 'demo' ? 'demo result, not from billing system' : 'billing system'}`, now),
      ]);
      return json({ membershipCheck });
    }
    if (b.operation === 'eligibility') {
      if (!options.eligibilityChecks) return json({ error: 'Turn on eligibility checks in Practice setup first.' }, 409);
      const input = eligibilityInputFrom(record);
      if (!input) return json({ error: 'This request has no insurance details to check.' }, 409);
      const answer = await demoEligibilityAdapter.check(input);
      const eligibility: EligibilityResult = { ...answer, checkedAt: now, checkedBy: user.name };
      await db.batch([
        db.prepare("UPDATE intake_requests SET data_json = json_set(data_json, '$.eligibility', json(?)), updated_at = ? WHERE tenant_id = ? AND id = ?").bind(JSON.stringify(eligibility), now, TENANT_ID, record.id),
        audit(db, user, 'Eligibility checked', `${record.id} · ${eligibility.status} · ${eligibility.source === 'demo' ? 'demo result, not from insurer' : 'clearinghouse'}`, now),
      ]);
      return json({ eligibility });
    }
    return json({ error: 'Unknown operation.' }, 400);
  } catch (e) { logError('options', e); return json({ error: 'Unable to complete this action. Please try again.' }, 500); }
}
