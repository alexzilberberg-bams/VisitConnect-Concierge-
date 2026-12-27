import { getDatabase, getRuntimeBindings, TENANT_ID } from '../../../../lib/server/platform';
import { setOptOut } from '../../../../lib/server/text-messages';
import { e164, textKeyword, verifyTwilioSignature } from '../../../../lib/text-messages';

export const dynamic = 'force-dynamic';
const twiml = (status = 200) => new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', { status, headers: { 'Content-Type': 'text/xml', 'Cache-Control': 'no-store' } });

// Twilio posts patients' replies here. Only correctly signed requests are read. STOP (and the other carrier
// keywords) stops VC Concierge texting that number; START restarts it. Twilio sends the standard confirmation
// replies itself, so this answers with an empty response. Message text is never stored.
export async function POST(request: Request) {
  const bindings = getRuntimeBindings();
  const token = typeof bindings.TWILIO_AUTH_TOKEN === 'string' ? bindings.TWILIO_AUTH_TOKEN : '';
  if (!token) return twiml(503);
  const raw = await request.text();
  if (raw.length > 20_000) return twiml(413);
  const params = Object.fromEntries(new URLSearchParams(raw));
  // Twilio signs the exact webhook address it was given; set TWILIO_WEBHOOK_URL if a proxy changes it.
  const url = typeof bindings.TWILIO_WEBHOOK_URL === 'string' && bindings.TWILIO_WEBHOOK_URL ? bindings.TWILIO_WEBHOOK_URL : request.url;
  if (!await verifyTwilioSignature(url, params, request.headers.get('x-twilio-signature'), token)) return twiml(403);
  const phone = e164(params.From), keyword = textKeyword(params.Body);
  const db = getDatabase();
  if (!db || !phone || (keyword !== 'stop' && keyword !== 'start')) return twiml();
  const now = new Date().toISOString(), id = crypto.randomUUID();
  await setOptOut(db, phone, keyword === 'stop', 'patient-reply', now);
  await db.prepare('INSERT INTO audit_events (id, tenant_id, data_json, created_at) VALUES (?, ?, ?, ?)').bind(id, TENANT_ID, JSON.stringify({ id, actor: 'Patient', actorId: null, actorType: 'unverified-patient', action: keyword === 'stop' ? 'Patient replied STOP to texts' : 'Patient replied START to texts', detail: 'number kept only as a one-way hash', timestamp: now }), now).run();
  return twiml();
}
