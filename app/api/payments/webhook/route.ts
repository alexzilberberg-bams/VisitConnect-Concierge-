import { getDatabase, getRuntimeBindings, TENANT_ID } from '../../../../lib/server/platform';
import { verifyStripeSignature } from '../../../../lib/practice-options';
import { membershipEventUpdate } from '../../../../lib/membership-billing';
import { applyMembershipEvent } from '../../../../lib/server/memberships';

export const dynamic = 'force-dynamic';
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

// Stripe calls this after Checkout. Only a correctly signed checkout.session.completed event marks a payment paid.
export async function POST(request: Request) {
  const secret = getRuntimeBindings().STRIPE_WEBHOOK_SECRET;
  if (typeof secret !== 'string' || !secret) return json({ error: 'Payments webhook is not configured.' }, 503);
  const payload = await request.text();
  if (payload.length > 200_000 || !await verifyStripeSignature(payload, request.headers.get('stripe-signature'), secret)) return json({ error: 'Invalid signature.' }, 400);
  let event: { type?: string; data?: { object?: { id?: string; payment_status?: string; metadata?: Record<string, string> } } };
  try { event = JSON.parse(payload); } catch { return json({ error: 'Invalid payload.' }, 400); }
  // Membership subscriptions: first checkout, each invoice, and subscription changes (lib/membership-billing.ts).
  const membership = membershipEventUpdate(event as Parameters<typeof membershipEventUpdate>[0]);
  if (membership) {
    const db = getDatabase(); if (!db) return json({ error: 'Storage unavailable.' }, 503);
    await applyMembershipEvent(db, membership, new Date().toISOString());
    return json({ received: true });
  }
  const session = event.data?.object;
  if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type || '') || session?.payment_status !== 'paid') return json({ received: true });
  const paymentId = session.metadata?.payment_id, tenantId = session.metadata?.tenant_id;
  if (!paymentId || tenantId !== TENANT_ID) return json({ received: true });
  const db = getDatabase(); if (!db) return json({ error: 'Storage unavailable.' }, 503);
  const now = new Date().toISOString(), id = crypto.randomUUID();
  await db.batch([
    db.prepare("UPDATE payment_requests SET status = 'paid', provider = 'stripe', provider_ref = ?, paid_at = ?, version = ? WHERE tenant_id = ? AND id = ? AND status IN ('requested', 'cancelled')").bind(session.id ?? null, now, crypto.randomUUID(), TENANT_ID, paymentId),
    db.prepare('INSERT INTO audit_events (id, tenant_id, data_json, created_at) SELECT ?, ?, ?, ? WHERE changes() = 1').bind(id, TENANT_ID, JSON.stringify({ id, actor: 'Stripe', actorId: 'system', actorType: 'system', action: 'Payment received', detail: paymentId, timestamp: now }), now),
  ]);
  return json({ received: true });
}
