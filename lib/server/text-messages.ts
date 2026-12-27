// Sends and records patient messages, by text and email (forms link after booking, reminder before the visit).
// See lib/text-messages.ts for the message rules and the privacy limits on what a message may say.
import { DEPLOYMENT, getRuntimeBindings, practiceOrFallback, TENANT_ID, type D1DatabaseLike } from './platform';
import { newToken, tokenHash } from '../passwords';
import { logError } from './log';
import { defaultPracticeOptions } from '../practice-options';
import { isVisitKind, type VisitKind } from '../visit-kinds';
import type { BookingRecord, Handoff, Practice } from '../demo';
import { checkInOf, checkInUrl, verifiedCheckInOn, type CheckInRecord } from '../check-in';
import { addTextLink, appointmentStart, channelOfProvider, channelsOf, checkInTextBody, contactFor, contactHash, emailSubject, intakeTextBody, messagePlanOf, onboardingUrl, pauboxMessage, reachableChannels, readEmailProvider, readTextProvider, redactLink, reminderAt, reminderDecision, reminderTextBody, textLinkExpiry, twilioMessageForm, type EmailProvider, type MessageChannel, type MessagePlan, type TextKind, type TextLink, type TextProvider, type TextRecord, type TextStatus } from '../text-messages';

type BookedRecord = { id: string; action: Handoff['action']; kind: 'new' | 'existing'; language: string; phone: string; email?: string; slotId: string; onboarding?: string; textConsentAt?: string; messagePlan?: MessagePlan; textLinks?: TextLink[]; booking?: BookingRecord; checkIn?: CheckInRecord; visitKind?: string };
const kindOf = (r: BookedRecord): VisitKind => isVisitKind(r.visitKind) ? r.visitKind : 'in-person';

export const textProvider = (): TextProvider => readTextProvider(getRuntimeBindings(), DEPLOYMENT.sampleTimes);
export const emailProvider = (): EmailProvider => readEmailProvider(getRuntimeBindings(), DEPLOYMENT.sampleTimes);
export const textsEnabled = (p: Practice) => ({ ...defaultPracticeOptions, ...p.options }).textMessages;
// What a patient who agrees now will get: the practice's channels that this patient can be reached on, and its send time.
export function newMessagePlan(p: Practice, record: { phone: string; email?: string }): MessagePlan | null {
  const o = { ...defaultPracticeOptions, ...p.options };
  const channels = o.textMessages ? reachableChannels(channelsOf(o.messageChannel), record) : [];
  return channels.length ? { channels, leadMinutes: o.reminderLeadMinutes } : null;
}

function audit(db: D1DatabaseLike, action: string, detail: string, now: string) {
  const id = crypto.randomUUID();
  return db.prepare('INSERT INTO audit_events (id, tenant_id, data_json, created_at) VALUES (?, ?, ?, ?)').bind(id, TENANT_ID, JSON.stringify({ id, actor: 'VC Concierge', actorId: 'system', actorType: 'system', action, detail, timestamp: now }), now);
}

export async function optedOut(db: D1DatabaseLike, contact: string, channel: MessageChannel = 'text'): Promise<boolean> {
  return Boolean(await db.prepare('SELECT 1 AS out FROM text_opt_outs WHERE tenant_id = ? AND phone_hash = ?').bind(TENANT_ID, await contactHash(channel, contact)).first());
}
export async function setOptOut(db: D1DatabaseLike, contact: string, out: boolean, source: string, now = new Date().toISOString(), channel: MessageChannel = 'text') {
  const hash = await contactHash(channel, contact);
  await (out
    ? db.prepare('INSERT INTO text_opt_outs (tenant_id, phone_hash, source, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(tenant_id, phone_hash) DO NOTHING').bind(TENANT_ID, hash, source, now)
    : db.prepare('DELETE FROM text_opt_outs WHERE tenant_id = ? AND phone_hash = ?').bind(TENANT_ID, hash)).run();
}

// Gives the record a new private link (forms or check-in). Each has its own token, so an older link keeps working.
export async function issuePatientLink(db: D1DatabaseLike, record: BookedRecord, origin: string, now: Date, url = onboardingUrl): Promise<string> {
  const token = newToken();
  const links = addTextLink(record.textLinks, { tokenHash: tokenHash(token), expiresAt: textLinkExpiry(record.checkIn?.appointmentAt ?? appointmentStart(record.slotId), now) }, now);
  await db.prepare("UPDATE intake_requests SET data_json = json_set(data_json, '$.textLinks', json(?)) WHERE id = ? AND tenant_id = ?").bind(JSON.stringify(links), record.id, TENANT_ID).run();
  record.textLinks = links;
  return url(origin, record.id, token);
}

async function deliverText(provider: TextProvider, to: string, body: string): Promise<{ status: TextStatus; ref: string | null; error: string | null; optedOut?: boolean }> {
  if (provider.mode === 'simulated') return { status: 'simulated', ref: null, error: null };
  try {
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${provider.accountSid}/Messages.json`, {
      method: 'POST', body: twilioMessageForm(provider, to, body),
      headers: { Authorization: `Basic ${btoa(`${provider.accountSid}:${provider.authToken}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
    });
    const result = await response.json().catch(() => ({})) as { sid?: string; code?: number; message?: string };
    if (response.ok && result.sid) return { status: 'sent', ref: result.sid, error: null };
    // 21610: the number replied STOP to this sender. Twilio blocks it, and so do we.
    return { status: result.code === 21610 ? 'opted-out' : 'failed', ref: null, error: `Twilio ${result.code ?? response.status}`, optedOut: result.code === 21610 };
  } catch (e) { return { status: 'failed', ref: null, error: (e as Error).name === 'TimeoutError' ? 'Text provider timed out' : 'Text provider unreachable' }; }
}

// The message ID makes a repeated call safe: Paubox sends one email per key.
async function deliverEmail(provider: EmailProvider, id: string, practiceName: string, to: string, subject: string, body: string): Promise<{ status: TextStatus; ref: string | null; error: string | null }> {
  if (provider.mode === 'simulated-email') return { status: 'simulated', ref: null, error: null };
  try {
    const response = await fetch('https://api.paubox.com/v1/email/messages', {
      method: 'POST', body: JSON.stringify(pauboxMessage(provider.from, practiceName, to, subject, body)),
      headers: { Authorization: `Bearer ${provider.apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': id },
      signal: AbortSignal.timeout(10_000),
    });
    const result = await response.json().catch(() => ({})) as { sourceTrackingId?: string };
    return response.ok && result.sourceTrackingId ? { status: 'sent', ref: result.sourceTrackingId, error: null } : { status: 'failed', ref: null, error: `Paubox ${response.status}` };
  } catch (e) { return { status: 'failed', ref: null, error: (e as Error).name === 'TimeoutError' ? 'Email provider timed out' : 'Email provider unreachable' }; }
}

async function sendOne(db: D1DatabaseLike, practiceName: string, record: BookedRecord, kind: TextKind, channel: MessageChannel, body: string, now: Date): Promise<TextRecord> {
  const to = contactFor(channel, record), at = now.toISOString(), text = textProvider(), email = emailProvider();
  const id = `${channel === 'text' ? 'txt' : 'eml'}-${crypto.randomUUID()}`;
  const outcome = !to ? { status: 'failed' as const, ref: null, error: channel === 'text' ? 'No mobile number on file' : 'No email address on file' }
    : await optedOut(db, to, channel) ? { status: 'opted-out' as const, ref: null, error: null }
    : channel === 'text' ? await deliverText(text, to, body)
    : await deliverEmail(email, id, practiceName, to, emailSubject(record.language, practiceName, kind), body);
  if (to && 'optedOut' in outcome && outcome.optedOut) await setOptOut(db, to, true, 'carrier', at);
  const provider = channel === 'text' ? text.mode : email.mode;
  const saved: TextRecord = { id, kind, channel, status: outcome.status, provider, body: redactLink(body), error: outcome.error, createdAt: at };
  const label = { simulated: 'simulated, not sent', sent: 'sent', failed: 'failed', 'opted-out': 'not sent, patient opted out' }[outcome.status];
  await db.batch([
    db.prepare('INSERT INTO text_messages (id, tenant_id, request_id, kind, status, provider, provider_ref, body, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(id, TENANT_ID, record.id, kind, saved.status, provider, outcome.ref, saved.body, saved.error, at),
    audit(db, `${{ intake: 'Forms link', reminder: 'Reminder', 'check-in': 'Check-in link' }[kind]} ${channel === 'text' ? 'texted' : 'emailed'}`, `${record.id} · ${label}${saved.error ? ` · ${saved.error}` : ''}`, at),
  ]);
  return saved;
}
// Sends one message on every channel the patient agreed to. They share a time, so they count as one send.
export async function sendMessages(db: D1DatabaseLike, practice: Practice, record: BookedRecord, kind: TextKind, body: (channel: MessageChannel) => string, now = new Date()): Promise<TextRecord[]> {
  const sent: TextRecord[] = [];
  for (const channel of messagePlanOf(record)?.channels ?? []) sent.push(await sendOne(db, practice.name, record, kind, channel, body(channel), now));
  return sent;
}
// One status for the send as a whole: it worked if any channel worked.
export const overallStatus = (sent: TextRecord[]): TextStatus => (['sent', 'simulated', 'opted-out'] as const).find(s => sent.some(m => m.status === s)) ?? 'failed';

export async function textFormsLink(db: D1DatabaseLike, practice: Practice, record: BookedRecord, origin: string, now = new Date()) {
  const link = await issuePatientLink(db, record, origin, now);
  return sendMessages(db, practice, record, 'intake', channel => intakeTextBody(record.language, practice.name, record.kind, link, channel), now);
}
export async function textCheckInLink(db: D1DatabaseLike, practice: Practice, record: BookedRecord, origin: string, now = new Date()) {
  const link = await issuePatientLink(db, record, origin, now, checkInUrl);
  return sendMessages(db, practice, record, 'check-in', channel => checkInTextBody(record.language, practice.name, link, { channel, visitKind: kindOf(record) }), now);
}

// With check-in before the QR code on, this patient's check-in link goes out with the reminder.
export function checkInTextPlanned(practice: Practice, record: BookedRecord): MessagePlan | null {
  const plan = messagePlanOf(record);
  return plan && verifiedCheckInOn(practice) && textsEnabled(practice) && reachableChannels(plan.channels, record).length ? plan : null;
}
// Staff confirmed or moved a requested time: schedule its reminder. The same time is never scheduled twice.
export async function scheduleCheckInText(db: D1DatabaseLike, practice: Practice, record: BookedRecord, origin: string, now = new Date()): Promise<boolean> {
  const start = checkInOf(record)?.appointmentAt, plan = checkInTextPlanned(practice, record);
  if (!start || !plan) return false;
  await db.prepare("INSERT INTO text_reminders (request_id, tenant_id, remind_at, appointment_at, origin, status, updated_at) VALUES (?, ?, ?, ?, ?, 'scheduled', ?) ON CONFLICT(request_id) DO UPDATE SET remind_at = excluded.remind_at, appointment_at = excluded.appointment_at, status = 'scheduled', updated_at = excluded.updated_at WHERE text_reminders.appointment_at <> excluded.appointment_at").bind(record.id, TENANT_ID, reminderAt(start, plan.leadMinutes), start, origin, now.toISOString()).run();
  return true;
}

// After a booking: send the forms link if they are still open, and schedule the reminder for a booked time.
// Never throws: a text problem must not undo or hide a booking.
export async function textsAfterBooking(db: D1DatabaseLike, practice: Practice, record: BookedRecord, origin: string, now = new Date()): Promise<{ formsTexted: boolean; reminder: boolean; plan: MessagePlan | null; soon: boolean }> {
  const plan = textsEnabled(practice) && record.action === 'schedule' ? messagePlanOf(record) : null;
  // soon: the visit is closer than the practice's send time, so the reminder goes out with the next run of the job.
  const result = { formsTexted: false, reminder: false, plan, soon: false };
  if (!plan) return result;
  try {
    const start = appointmentStart(record.slotId);
    if (record.booking?.mode === 'instant' && start && Date.parse(start) > now.getTime()) {
      await db.prepare("INSERT INTO text_reminders (request_id, tenant_id, remind_at, appointment_at, origin, status, updated_at) VALUES (?, ?, ?, ?, ?, 'scheduled', ?) ON CONFLICT(request_id) DO NOTHING").bind(record.id, TENANT_ID, reminderAt(start, plan.leadMinutes), start, origin, now.toISOString()).run();
      result.reminder = true;
      result.soon = Date.parse(reminderAt(start, plan.leadMinutes)) <= now.getTime();
    }
    if (record.onboarding === 'pending') result.formsTexted = overallStatus(await textFormsLink(db, practice, record, origin, now)) !== 'failed';
  } catch (e) { logError('texts.afterBooking', e); }
  return result;
}

// Run by the Worker's scheduled job (every 5 minutes). Claims each due reminder before sending, so two
// overlapping runs cannot text the same patient twice.
export async function sendDueReminders(db: D1DatabaseLike, now = new Date()): Promise<{ sent: number; skipped: number }> {
  const counts = { sent: 0, skipped: 0 };
  const row = await db.prepare('SELECT profile_json AS profile FROM tenant_state WHERE tenant_id = ?').bind(TENANT_ID).first<{ profile: string }>();
  const practice = practiceOrFallback(row?.profile);
  // Nothing to do (and no reminder table needed) while the practice has texts off.
  if (!practice || !textsEnabled(practice)) return counts;
  const due = await db.prepare("SELECT request_id AS requestId, remind_at AS remindAt, appointment_at AS appointmentAt, origin FROM text_reminders WHERE tenant_id = ? AND status = 'scheduled' AND remind_at <= ? ORDER BY remind_at LIMIT 25").bind(TENANT_ID, now.toISOString()).all<{ requestId: string; remindAt: string; appointmentAt: string; origin: string }>();
  for (const r of due.results) {
    const finish = (status: string) => db.prepare('UPDATE text_reminders SET status = ?, updated_at = ? WHERE tenant_id = ? AND request_id = ?').bind(status, new Date().toISOString(), TENANT_ID, r.requestId).run();
    const claim = await db.prepare("UPDATE text_reminders SET status = 'sending', updated_at = ? WHERE tenant_id = ? AND request_id = ? AND status = 'scheduled'").bind(now.toISOString(), TENANT_ID, r.requestId).run() as { meta?: { changes?: number } };
    if (claim?.meta?.changes !== 1) continue;
    try {
      const saved = await db.prepare('SELECT data_json AS data FROM intake_requests WHERE tenant_id = ? AND id = ?').bind(TENANT_ID, r.requestId).first<{ data: string }>();
      const record = saved ? JSON.parse(saved.data) as BookedRecord : null;
      // The appointment moved or the practice turned texts off: no reminder for a time we no longer hold.
      if (!record || !practice || !textsEnabled(practice) || (record.checkIn?.appointmentAt ?? appointmentStart(record.slotId)) !== r.appointmentAt) { await finish('cancelled'); counts.skipped++; continue; }
      if (reminderDecision(r, now) === 'late') { await finish('late'); counts.skipped++; continue; }
      const formsOpen = record.onboarding === 'pending';
      const checkIn = verifiedCheckInOn(practice) && checkInOf(record)?.status === 'waiting';
      const link = checkIn ? await issuePatientLink(db, record, r.origin, now, checkInUrl) : formsOpen ? await issuePatientLink(db, record, r.origin, now) : undefined;
      const status = overallStatus(await sendMessages(db, practice, record, 'reminder', channel => reminderTextBody(record.language, practice.name, r.appointmentAt, formsOpen, { link, checkIn, channel, now, visitKind: kindOf(record) }), now));
      await finish(status);
      if (status === 'sent' || status === 'simulated') counts.sent++; else counts.skipped++;
    } catch (e) { logError('texts.reminder', e); await finish('failed'); counts.skipped++; }
  }
  return counts;
}

export async function textSummary(db: D1DatabaseLike, record: BookedRecord) {
  const plan = messagePlanOf(record), channels = plan ? reachableChannels(plan.channels, record) : [];
  const [messages, reminder, out] = await Promise.all([
    db.prepare('SELECT id, kind, status, provider, body, error, created_at AS createdAt FROM text_messages WHERE tenant_id = ? AND request_id = ? ORDER BY created_at DESC LIMIT 20').bind(TENANT_ID, record.id).all<Omit<TextRecord, 'channel'>>(),
    db.prepare('SELECT remind_at AS remindAt, status FROM text_reminders WHERE tenant_id = ? AND request_id = ?').bind(TENANT_ID, record.id).first<{ remindAt: string; status: string }>(),
    Promise.all(channels.map(async channel => await optedOut(db, contactFor(channel, record)!, channel) ? channel : null)),
  ]);
  const text = textProvider(), email = emailProvider(), stopped = out.filter(c => c !== null);
  const notes = { text: text.mode === 'simulated' ? text.reason : 'Texts are sent through Twilio.', email: email.mode === 'simulated-email' ? email.reason : 'Emails are sent through Paubox.' };
  return { consent: Boolean(plan), consentAt: record.textConsentAt ?? null, plan, reachable: channels, stopped, optedOut: channels.length > 0 && stopped.length === channels.length, messages: messages.results.map((m): TextRecord => ({ ...m, channel: channelOfProvider(m.provider) })), reminder: reminder ?? null, providerNote: (plan?.channels ?? []).map(c => notes[c]).join(' ') };
}
