import { authorizeStaff as staff } from '../../../lib/server/staff-access';
import { DEPLOYMENT, getDatabase, practiceOrFallback, PRACTICE_NOT_SEEDED, resolveCurrentUser, TENANT_ID, type D1DatabaseLike } from '../../../lib/server/platform';
import { publishPractice, validateIntake, createHandoff, emptyIntake, relevantIntake, onboardingErrors, onboardingFields, coverageStatusOf, membershipStatusOf, agreementRecord, type Practice, type Intake } from '../../../lib/demo';
import { newToken, tokenHash } from '../../../lib/passwords';
import { getEligibleDoctors } from '../../../lib/scheduling';
import { readBrowserJson, RequestBoundaryError } from '../../../lib/request-boundary';
import { queuePage } from '../../../lib/queue-page';
import { clientKey, LIMITS, overLimit, sweepLimits, tooMany } from '../../../lib/server/rate-limit';
import { redactClinical, canViewClinical } from '../../../lib/clinical-redaction';
import { logAccess } from '../../../lib/server/access-log';
import { logError } from '../../../lib/server/log';
import { athenaProblem, athenaSecretsPresent, availableSlots, liveScheduling, slotKey } from '../../../lib/server/scheduling-source';
import type { BookingRecord } from '../../../lib/demo';
import { checkInTextPlanned, newMessagePlan, textsAfterBooking } from '../../../lib/server/text-messages';
import { emailAddress, reminderAt } from '../../../lib/text-messages';
import { requestForPatientLink } from '../../../lib/server/patient-link';
import { checkInOf, checkInState, verifiedCheckInOn } from '../../../lib/check-in';
import { dueAtFor, patientView, readOwnerChange, readPatientUpdate } from '../../../lib/request-tracking';

export const dynamic = 'force-dynamic';
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
async function practice(db: D1DatabaseLike): Promise<Practice | null> {
  const row = await db.prepare('SELECT profile_json AS profile FROM tenant_state WHERE tenant_id = ?').bind(TENANT_ID).first<{ profile: string }>();
  return practiceOrFallback(row?.profile);
}
function audit(db: D1DatabaseLike, id: string, actor: string, action: string, detail: string, now: string, actorId: string | null) {
  // Always placed immediately after the corresponding mutation in the same D1 transaction.
  return db.prepare('INSERT INTO audit_events (id, tenant_id, data_json, created_at) SELECT ?, ?, ?, ? WHERE changes() = 1').bind(id, TENANT_ID, JSON.stringify({ id, actor, actorId, actorType: actorId === null ? 'unverified-patient' : actorId === 'system' ? 'system' : actorId === 'local-demo-staff' ? 'local-demo' : 'staff', action, detail, timestamp: now }), now);
}
const changed = (results: unknown[]) => (results[0] as { meta?: { changes?: number } })?.meta?.changes === 1;
// The onboarding link's token is stored only as a hash and never shown to staff.
const withoutSecrets = ({ onboardingTokenHash: _hash, textLinks: _links, statusTokenHash: _status, ...record }: Record<string, unknown>) => record;
// The patient's tracking link (request ID + token) is stored only as a hash too. A repeated receipt gets a fresh token.
async function statusToken(db: D1DatabaseLike, id: string): Promise<string> {
  const token = newToken();
  await db.prepare("UPDATE intake_requests SET data_json = json_set(data_json, '$.statusTokenHash', ?) WHERE id = ? AND tenant_id = ?").bind(tokenHash(token), id, TENANT_ID).run();
  return token;
}
// A booked appointment whose onboarding is still open gets a fresh link token on each confirmed receipt.
async function onboardingToken(db: D1DatabaseLike, id: string): Promise<string> {
  const token = newToken();
  await db.prepare("UPDATE intake_requests SET data_json = json_set(data_json, '$.onboardingTokenHash', ?) WHERE id = ? AND tenant_id = ? AND json_extract(data_json, '$.onboarding') = 'pending'").bind(tokenHash(token), id, TENANT_ID).run();
  return token;
}
async function staffReceipt(db: D1DatabaseLike, id: string, user?: { role: string; permissions?: string[] }) {
  const [saved, events, counts] = await Promise.all([
    db.prepare('SELECT data_json AS data FROM intake_requests WHERE id = ? AND tenant_id = ?').bind(id, TENANT_ID).first<{ data: string }>(),
    db.prepare('SELECT data_json AS data FROM audit_events WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100').bind(TENANT_ID).all<{ data: string }>(),
    queueCounts(db),
  ]);
  if (!saved) return json({ error: 'Request not found.' }, 404);
  return json({ ok: true, ...(user ? { user } : {}), request: redactClinical(withoutSecrets(JSON.parse(saved.data)), !user || canViewClinical(user.permissions)), counts, audit: events.results.map(r => JSON.parse(r.data)) });
}
async function queueCounts(db: D1DatabaseLike) {
  return await db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending, COALESCE(SUM(CASE WHEN status = 'in-review' THEN 1 ELSE 0 END), 0) AS inReview FROM intake_requests WHERE tenant_id = ?").bind(TENANT_ID).first<{ total: number; pending: number; inReview: number }>();
}
async function savedReceipt(db: D1DatabaseLike, d: Intake): Promise<Response | null> {
  if (!d || typeof d.idempotencyKey !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(d.idempotencyKey)) return null;
  const old = await db.prepare('SELECT data_json AS data FROM intake_requests WHERE id = ? AND tenant_id = ?').bind(`thin-${d.idempotencyKey}`, TENANT_ID).first<{ data: string }>();
  if (!old) return null;
  const saved = JSON.parse(old.data);
  const previous = relevantIntake(saved);
  const incoming = relevantIntake(d);
  if (Object.keys(emptyIntake()).some(k => previous[k as keyof Intake] !== incoming[k as keyof Intake])) return json({ errors: ['duplicateError'] }, 409);
  return json({ requestId: saved.id, status: saved.status, writeMode: 'disabled', booked: saved.booking?.mode === 'instant', onboarding: saved.onboarding, statusToken: await statusToken(db, saved.id), ...(saved.onboarding === 'pending' ? { onboardingToken: await onboardingToken(db, saved.id) } : {}) });
}
export async function GET(request: Request) {
  const db = getDatabase();
  if (!db) return json({ error: 'Storage unavailable. Requests cannot be saved.' }, 503);
  try {
    const p = await practice(db);
    if (!p) return json({ error: PRACTICE_NOT_SEEDED, mode: DEPLOYMENT.mode, sampleTimes: DEPLOYMENT.sampleTimes }, 503);
    if (new URL(request.url).searchParams.get('view') !== 'staff') return json({ practice: p, mode: DEPLOYMENT.mode, sampleTimes: DEPLOYMENT.sampleTimes });
    const user = await staff(db, request, 'view');
    if (!user) return json({ error: 'Staff access is required.' }, 403);
    const query = new URL(request.url).searchParams;
    if (query.has('requestId')) {
      const id = query.get('requestId')!;
      if (!/^thin-[a-zA-Z0-9-]{16,80}$/.test(id)) return json({ error: 'Invalid request reference.' }, 400);
      await logAccess(db, user, 'Viewed request', id);
      return await staffReceipt(db, id, user);
    }
    let page;
    try { page = queuePage(new URL(request.url)); } catch { return json({ error: 'Invalid queue page. Refresh the queue.' }, 400); }
    const { cursor, limit } = page;
    const requestQuery = cursor
      ? db.prepare('SELECT id, created_at AS createdAt, data_json AS data FROM intake_requests WHERE tenant_id = ? AND (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT ?').bind(TENANT_ID, cursor.createdAt, cursor.createdAt, cursor.id, limit + 1)
      : db.prepare('SELECT id, created_at AS createdAt, data_json AS data FROM intake_requests WHERE tenant_id = ? ORDER BY created_at DESC, id DESC LIMIT ?').bind(TENANT_ID, limit + 1);
    const [requests, events, counts] = await Promise.all([
      requestQuery.all<{ id: string; createdAt: string; data: string }>(),
      db.prepare('SELECT data_json AS data FROM audit_events WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100').bind(TENANT_ID).all<{ data: string }>(),
      queueCounts(db),
    ]);
    const rows = requests.results.slice(0, limit);
    const last = rows[rows.length - 1];
    await logAccess(db, user, 'Viewed request queue', `${rows.length} requests · ${rows.map(r => r.id).join(',')}`);
    const nextCursor = requests.results.length > limit && last ? JSON.stringify({ createdAt: last.createdAt, id: last.id }) : null;
    return json({ practice: p, mode: DEPLOYMENT.mode, sampleTimes: DEPLOYMENT.sampleTimes, requests: rows.map(r => redactClinical(withoutSecrets(JSON.parse(r.data)), canViewClinical(user.permissions))), nextCursor, counts, audit: events.results.map(r => JSON.parse(r.data)), user });
  } catch (e) { logError('demo.get', e); return json({ error: 'Storage is not ready. Please try again after setup.' }, 503); }
}
// The plan for a check-in link that is still to be sent. Once its time has come, the page shows the link instead.
function checkInMessagePending(p: Practice, saved: any) {
  const plan = checkInTextPlanned(p, saved), start = checkInOf(saved)?.appointmentAt;
  return plan && start && Date.parse(reminderAt(start, plan.leadMinutes)) > Date.now() ? plan : null;
}
export async function POST(request: Request) {
  let body: any;
  try { body = await readBrowserJson(request); } catch (error) {
    if (error instanceof RequestBoundaryError) return json({ error: error.message }, error.status);
    return json({ errors: ['invalid'] }, 400);
  }
  const db = getDatabase();
  if (!db) return json({ error: 'Storage unavailable. Nothing was submitted.' }, 503);
  try {
    // Patient-facing operations are anonymous, so they are limited per address and (for submissions) overall.
    if (body.operation === 'availability' || body.operation === 'submit' || body.operation === 'track') {
      await sweepLimits(db);
      const ip = clientKey(request, import.meta.env.DEV), rule = body.operation === 'submit' ? LIMITS.submitPerIp : LIMITS.availabilityPerIp;
      if (ip && await overLimit(db, `${TENANT_ID}:${body.operation}:${ip}`, rule.limit, rule.windowMs)) return tooMany(rule.windowMs / 1000);
      if (body.operation === 'submit' && await overLimit(db, `${TENANT_ID}:submit:all`, LIMITS.submitGlobal.limit, LIMITS.submitGlobal.windowMs)) return tooMany(LIMITS.submitGlobal.windowMs / 1000, 'This service is busy. Please call the office or try again later.');
    }
    const p = await practice(db);
    if (!p) return json({ error: PRACTICE_NOT_SEEDED }, 503);
    if (body.operation === 'availability') {
      const d = body.intake;
      if (!d || !getEligibleDoctors(p.scheduling, d.kind, d.specialtyId, d.serviceId).some(x => x.id === d.doctorId)) return json({ errors: ['eligibilityError'] }, 422);
      if (d.revision !== p.revision) return json({ errors: ['configChanged'] }, 409);
      // A real practice shows EMR times only; generated times are offered only where sampleTimes is on (fictional data).
      const live = liveScheduling(p);
      // athenahealth switched on but not usable: say "please call" rather than quietly showing sample times.
      const problem = athenaProblem(p);
      if (problem) { logError('availability', new Error(problem)); return json({ errors: ['schedulingOffline'] }, 503); }
      if (!DEPLOYMENT.sampleTimes && !live) return json({ errors: ['schedulingOffline'] }, 503);
      let inventory;
      try { inventory = await availableSlots(db, p, d.doctorId, d.serviceId, live); }
      catch (e) { logError('availability', e); return json({ errors: ['schedulingOffline'] }, 503); }
      const { slots, source } = inventory;
      return json({ slots: slots.map(({ id, startsAt }) => ({ id, startsAt })), source, writeMode: 'disabled' });
    }
    if (body.operation === 'submit') {
      const d = body.intake as Intake;
      const receipt = await savedReceipt(db, d);
      if (receipt) return receipt;
      if (!d || typeof d !== 'object') return json({ errors: ['invalid'] }, 422);
      const live = liveScheduling(p);
      if (d.action === 'schedule' && athenaProblem(p)) { logError('submit', new Error(athenaProblem(p)!)); return json({ errors: ['schedulingOffline'] }, 503); }
      if (!DEPLOYMENT.sampleTimes && d.action === 'schedule' && !live) return json({ errors: ['schedulingOffline'] }, 503);
      let inventory: Awaited<ReturnType<typeof availableSlots>> | null = null;
      try { inventory = d.action === 'schedule' && typeof d.doctorId === 'string' && typeof d.serviceId === 'string' ? await availableSlots(db, p, d.doctorId, d.serviceId, live) : null; }
      catch (e) { logError('submit.availability', e); return json({ errors: ['schedulingOffline'] }, 503); }
      const errors = validateIntake(p, d, undefined, inventory?.slots);
      // A time that just disappeared because another patient booked it is "taken", not "invalid".
      if (errors.length === 1 && errors[0] === 'slotError' && typeof d.slotId === 'string' && await db.prepare('SELECT 1 AS held FROM booked_slots WHERE slot_key = ?').bind(slotKey(d.slotId)).first()) return json({ errors: ['slotTaken'] }, 409);
      if (errors.length) return json({ errors }, 422);
      const instant = d.action === 'schedule' && p.options?.bookingMode === 'instant';
      const handoff = createHandoff(p, d, undefined, inventory?.slots);
      const record = instant ? { ...handoff, booking: { mode: 'instant', slotId: handoff.slotId, bookedAt: handoff.createdAt, emr: { status: live ? 'needs-staff' : 'not-connected', ...(live ? (live.vendor === 'athena' ? { vendor: 'athena' as const, reason: 'Waiting for staff to book it in athenahealth (use the Book in athenahealth button).' } : { reason: 'EHR booking in progress.' }) : {}) } } satisfies BookingRecord } : handoff;
      const token = handoff.onboarding === 'pending' ? newToken() : '';
      if (token) Object.assign(record, { onboardingTokenHash: tokenHash(token) });
      // Messages (forms link, reminder) only with the patient's agreement, given on the review step. Existing patients
      // are not asked for an email address when booking, so they give it there if the practice sends email.
      if (body.textConsent === true && record.action === 'schedule') {
        const email = record.email || emailAddress(typeof body.messageEmail === 'string' ? body.messageEmail : '') || '';
        const messagePlan = newMessagePlan(p, { phone: record.phone, email });
        if (messagePlan) Object.assign(record, { textConsentAt: record.createdAt, messagePlan, ...(messagePlan.channels.includes('email') ? { email } : {}) });
      }
      // Every request has a due time and a private tracking link for the patient.
      const trackToken = newToken();
      Object.assign(record, { dueAt: dueAtFor(record.action, record.createdAt), statusTokenHash: tokenHash(trackToken) });
      const statements = [
        db.prepare("INSERT INTO intake_requests (id, tenant_id, data_json, status, priority, assignee, created_at, updated_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE COALESCE((SELECT json_extract(profile_json, '$.revision') FROM tenant_state WHERE tenant_id = ?), ?) = ? ON CONFLICT(id) DO NOTHING").bind(record.id, TENANT_ID, JSON.stringify(record), 'pending', 'routine', record.assignee, record.createdAt, record.createdAt, TENANT_ID, p.revision, p.revision),
        audit(db, `audit-${record.id}`, 'Patient', instant ? 'Appointment booked (instant booking)' : 'Request submitted', `${record.id} · ${record.action} · identity requires staff verification · ${instant ? (live ? 'EHR booking attempted' : 'held in VC Concierge; EHR not connected') : 'EMR writes disabled'}`, record.createdAt, null),
      ];
      // The slot hold runs only if the request row was inserted, so a failed revision check holds nothing.
      if (instant) statements.push(db.prepare('INSERT INTO booked_slots (slot_key, tenant_id, request_id, created_at) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM intake_requests WHERE id = ? AND tenant_id = ? AND created_at = ?)').bind(slotKey(record.slotId), TENANT_ID, record.id, record.createdAt, record.id, TENANT_ID, record.createdAt));
      let results: unknown[];
      try { results = await db.batch(statements); } catch (e) {
        // The whole batch rolls back when another patient already holds this slot.
        if (instant && /UNIQUE|constraint/i.test(String((e as Error)?.message))) return (await savedReceipt(db, d)) ?? json({ errors: ['slotTaken'] }, 409);
        throw e;
      }
      if (!changed(results)) return (await savedReceipt(db, d)) ?? json({ errors: ['configChanged'] }, 409);
      // athenahealth's sandbox can take two minutes to accept a booking, so the patient is not kept waiting: staff
      // finish it with the Book in athenahealth button. Other EHRs are booked right away.
      if (instant && live && live.vendor !== 'athena') {
        const slot = inventory!.slots.find(s => s.id === record.slotId)!;
        let emr: BookingRecord['emr'];
        try {
          emr = slot.emrSlotId && record.mapping ? { vendor: live.vendor, ...await live.bookAppointment({ slot: { id: slot.id, startsAt: slot.startsAt, endsAt: slot.endsAt || new Date(Date.parse(slot.startsAt) + 1800_000).toISOString(), emrSlotId: slot.emrSlotId }, providerEmrId: record.mapping.providerEmrId, serviceEmrId: record.mapping.appointmentTypeEmrId, patient: { name: record.name, dob: record.dob, phone: record.phone, email: record.email, address: record.address }, idempotencyKey: record.id }) } : { status: 'needs-staff', reason: 'This time has no EHR slot reference. Book it manually.' };
        } catch (e) { emr = { status: 'needs-staff', reason: `EHR booking failed: ${(e as Error).message} Book it manually.` }; }
        const now = new Date().toISOString();
        await db.batch([
          db.prepare("UPDATE intake_requests SET data_json = json_set(data_json, '$.booking.emr', json(?), '$.writeMode', ?), updated_at = ? WHERE id = ? AND tenant_id = ?").bind(JSON.stringify(emr), emr.status === 'booked' ? 'ehr-booked' : 'disabled', now, record.id, TENANT_ID),
          audit(db, `audit-emr-${record.id}`, 'VC Concierge', emr.status === 'booked' ? 'Appointment written to EHR' : 'EHR booking needs staff', `${record.id} · ${emr.status === 'booked' ? emr.appointmentId : emr.reason}`, now, 'system'),
        ]);
      }
      const texts = await textsAfterBooking(db, p, record as Parameters<typeof textsAfterBooking>[2], new URL(request.url).origin);
      return json({ requestId: record.id, status: 'pending', writeMode: 'disabled', booked: instant, onboarding: handoff.onboarding, statusToken: trackToken, ...(token ? { onboardingToken: token } : {}), texts }, 201);
    }
    // Onboarding after booking: the patient's link (request ID + token) opens coverage, questionnaires and consent.
    if (body.operation === 'onboardingStart' || body.operation === 'onboard') {
      const saved = await requestForPatientLink(db, body.requestId, body.token);
      if (!saved) return json({ errors: ['onboardingLinkError'] }, 404);
      if (body.operation === 'onboardingStart') return json({ onboarding: saved.onboarding, ...(verifiedCheckInOn(p) ? { checkIn: checkInState(saved), checkInText: checkInMessagePending(p, saved) } : {}), booking: { language: saved.language, kind: saved.kind, bookingFor: saved.bookingFor, name: saved.name, contactName: saved.contactName, specialtyId: saved.specialtyId, serviceId: saved.serviceId, doctorId: saved.doctorId, slotId: saved.slotId, appointment: saved.appointment } });
      if (saved.onboarding !== 'pending') return json({ onboarding: saved.onboarding });
      const patch = body.onboarding && typeof body.onboarding === 'object' ? Object.fromEntries([...onboardingFields, 'formsVersion'].map(k => [k, body.onboarding[k]])) as Partial<Intake> : {};
      const errors = onboardingErrors(p, saved as Intake, patch);
      if (errors.length) return json({ errors }, 422);
      const now = new Date().toISOString();
      const done = relevantIntake({ ...saved, ...patch, action: 'schedule' } as Intake);
      const { presentedTokenHash, ...stored } = saved;
      const completed = { ...stored, ...Object.fromEntries([...onboardingFields, 'carrier', 'memberId', 'referral', 'formsVersion'].map(k => [k, done[k as keyof Intake]])), onboarding: 'complete', onboardingCompletedAt: now, signatureAt: now, coverageStatus: coverageStatusOf(done), membershipStatus: membershipStatusOf(done), membershipAgreement: agreementRecord(p, done, now) };
      // The link keeps working afterwards, but only to show that onboarding is complete.
      const results = await db.batch([
        db.prepare("UPDATE intake_requests SET data_json = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND json_extract(data_json, '$.onboarding') = 'pending' AND (json_extract(data_json, '$.onboardingTokenHash') = ? OR instr(COALESCE(json_extract(data_json, '$.textLinks'), ''), ?) > 0)").bind(JSON.stringify(completed), now, saved.id, TENANT_ID, presentedTokenHash, presentedTokenHash),
        audit(db, `audit-onboarding-${saved.id}`, 'Patient', 'Onboarding completed', `${saved.id} · coverage, questionnaires and consent added after booking`, now, null),
      ]);
      if (!changed(results)) return json({ errors: ['onboardingLinkError'] }, 409);
      return json({ onboarding: 'complete', requestId: saved.id });
    }
    // The patient's tracking page: request ID + private token, rate-limited like availability. Shows status only.
    if (body.operation === 'track') {
      if (typeof body.requestId !== 'string' || !/^thin-[a-zA-Z0-9-]{16,80}$/.test(body.requestId) || typeof body.token !== 'string' || !/^[a-f0-9]{64}$/.test(body.token)) return json({ errors: ['trackingLinkError'] }, 404);
      const row = await db.prepare('SELECT data_json AS data FROM intake_requests WHERE id = ? AND tenant_id = ?').bind(body.requestId, TENANT_ID).first<{ data: string }>();
      const saved = row ? JSON.parse(row.data) : null;
      if (!saved || !saved.statusTokenHash || saved.statusTokenHash !== tokenHash(body.token)) return json({ errors: ['trackingLinkError'] }, 404);
      // Each check is a question the front desk didn't have to answer by phone (counted for Results).
      await db.prepare("UPDATE intake_requests SET data_json = json_set(data_json, '$.statusViews', COALESCE(json_extract(data_json, '$.statusViews'), 0) + 1) WHERE id = ? AND tenant_id = ? AND json_extract(data_json, '$.statusTokenHash') = ?").bind(body.requestId, TENANT_ID, saved.statusTokenHash).run();
      return json({ request: patientView({ ...saved, practiceName: p.name }), frontDeskPhone: p.frontDeskPhone || '' });
    }
    // Owner and the patient-visible update. Changing them sends nothing to the patient and writes nothing to the EMR.
    if (body.operation === 'handle') {
      const user = await staff(db, request, 'change-status');
      if (!user) return json({ error: 'Staff access required.' }, 403);
      if (typeof body.id !== 'string' || !/^thin-[a-zA-Z0-9-]{16,80}$/.test(body.id)) return json({ error: 'Invalid request reference.' }, 400);
      const owner = body.owner === undefined ? undefined : readOwnerChange(body.owner);
      const update = body.patientUpdate === undefined ? undefined : readPatientUpdate(body.patientUpdate);
      if (owner === null) return json({ error: 'Choose to take the request or hand it back to the team.' }, 422);
      if (update === null) return json({ error: 'Keep the patient update to 280 characters.' }, 422);
      if (owner === undefined && update === undefined) return json({ error: 'Nothing to change.' }, 422);
      const now = new Date().toISOString();
      const sets: string[] = []; const values: unknown[] = []; const done: string[] = [];
      if (owner !== undefined) { sets.push("'$.owner'", 'json(?)'); values.push(owner === 'me' ? JSON.stringify({ id: user.id, name: user.name, at: now }) : 'null'); done.push(owner === 'me' ? `owner ${user.name}` : 'owner cleared'); }
      if (update !== undefined) { sets.push("'$.patientUpdate'", 'json(?)'); values.push(update ? JSON.stringify({ text: update, at: now, by: user.name }) : 'null'); done.push(update ? 'patient update posted' : 'patient update cleared'); }
      const results = await db.batch([
        db.prepare(`UPDATE intake_requests SET data_json = json_set(data_json, ${sets.join(', ')}), updated_at = ? WHERE id = ? AND tenant_id = ?`).bind(...values, now, body.id, TENANT_ID),
        audit(db, `audit-${crypto.randomUUID()}`, user.name, 'Request handling updated', `${body.id} · ${done.join(' · ')} · no message sent or EMR write`, now, user.id),
      ]);
      if (!changed(results)) return json({ error: 'Request not found.' }, 404);
      return await staffReceipt(db, body.id, user);
    }
    // A fresh status link for a patient who lost theirs (or called in). Staff pass it on themselves; the old link stops working.
    if (body.operation === 'statusLink') {
      const user = await staff(db, request, 'change-status');
      if (!user) return json({ error: 'Staff access required.' }, 403);
      if (typeof body.id !== 'string' || !/^thin-[a-zA-Z0-9-]{16,80}$/.test(body.id)) return json({ error: 'Invalid request reference.' }, 400);
      const token = newToken(), now = new Date().toISOString();
      const results = await db.batch([
        db.prepare("UPDATE intake_requests SET data_json = json_set(data_json, '$.statusTokenHash', ?), updated_at = ? WHERE id = ? AND tenant_id = ?").bind(tokenHash(token), now, body.id, TENANT_ID),
        audit(db, `audit-${crypto.randomUUID()}`, user.name, 'Patient status link replaced', `${body.id} · previous link no longer works · nothing sent`, now, user.id),
      ]);
      if (!changed(results)) return json({ error: 'Request not found.' }, 404);
      return json({ requestId: body.id, statusToken: token });
    }
    if (body.operation === 'publish') {
      const user = await staff(db, request, 'publish');
      if (!user) return json({ error: 'Practice administrator access required.' }, 403);
      if (body.practice?.revision !== p.revision) return json({ errors: ['configChanged'] }, 409);
      let next: Practice;
      try { next = publishPractice(body.practice, p); } catch (e) { return json({ error: (e as Error).message }, 422); }
      if (next.options?.athenaScheduling && !athenaSecretsPresent()) return json({ error: 'athenahealth scheduling needs the ATHENA_CLIENT_ID and ATHENA_CLIENT_SECRET Worker secrets set first.' }, 422);
      if (!DEPLOYMENT.sampleTimes && next.options?.bookingMode === 'instant' && !liveScheduling(next)) return json({ error: 'Instant booking needs the EMR schedule connected first.' }, 422);
      const now = new Date().toISOString();
      const results = await db.batch([
        db.prepare("INSERT INTO tenant_state (tenant_id, profile_json, steps_json, published_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(tenant_id) DO UPDATE SET profile_json=excluded.profile_json, published_at=excluded.published_at, updated_at=excluded.updated_at WHERE json_extract(tenant_state.profile_json, '$.revision') = ?").bind(TENANT_ID, JSON.stringify(next), '[]', now, now, p.revision),
        audit(db, `audit-${crypto.randomUUID()}`, user.name, 'Practice published', next.revision, now, user.id),
      ]);
      if (!changed(results)) return json({ errors: ['configChanged'] }, 409);
      return json({ practice: next });
    }
    if (body.operation === 'note') {
      const user = await staff(db, request, 'add-notes');
      if (!user) return json({ error: 'Staff access required.' }, 403);
      if (typeof body.id !== 'string' || typeof body.noteId !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(body.noteId) || typeof body.text !== 'string' || !body.text.trim() || body.text.length > 2000) return json({ error: 'Enter a note of 1–2,000 characters.' }, 422);
      const note = { id: body.noteId, text: body.text.trim(), actorId: user.id, actor: user.name, createdAt: new Date().toISOString() };
      const results = await db.batch([
        db.prepare("UPDATE intake_requests SET data_json = json_insert(json_set(data_json, '$.staffNotes', json(COALESCE(json_extract(data_json, '$.staffNotes'), '[]'))), '$.staffNotes[#]', json(?)), updated_at = ? WHERE id = ? AND tenant_id = ? AND COALESCE(json_array_length(data_json, '$.staffNotes'), 0) < 50 AND NOT EXISTS (SELECT 1 FROM json_each(data_json, '$.staffNotes') WHERE json_extract(value, '$.id') = ?)").bind(JSON.stringify(note), note.createdAt, body.id, TENANT_ID, note.id),
        audit(db, `audit-note-${body.id}-${note.id}`, user.name, 'Staff note added', `${body.id} · internal note · no message sent or EMR write`, note.createdAt, user.id),
      ]);
      if (!changed(results)) {
        const existing = await db.prepare('SELECT data_json AS data FROM intake_requests WHERE id = ? AND tenant_id = ?').bind(body.id, TENANT_ID).first<{ data: string }>();
        if (!existing) return json({ error: 'Request not found.' }, 404);
        const notes = JSON.parse(existing.data).staffNotes || [];
        const old = notes.find((n: { id: string }) => n.id === note.id);
        if (!old) return json({ error: 'This demo request has reached its 50-note limit.' }, 422);
        if (old.text !== note.text || old.actorId !== note.actorId) return json({ error: 'This note reference was already used. Reload and add a new note.' }, 409);
      }
      return await staffReceipt(db, body.id, user);
    }
    if (body.operation === 'status') {
      const user = await staff(db, request, 'change-status');
      if (!user) return json({ error: 'Staff access required.' }, 403);
      if (!['pending', 'in-review', 'completed'].includes(body.status) || !['pending', 'in-review', 'completed'].includes(body.expectedStatus) || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0 || typeof body.id !== 'string') return json({ error: 'Invalid status or request version. Refresh the queue.' }, 422);
      const now = new Date().toISOString();
      const results = await db.batch([
        db.prepare("UPDATE intake_requests SET status = ?, data_json = json_set(data_json, '$.status', ?, '$.workflowVersion', COALESCE(json_extract(data_json, '$.workflowVersion'), 0) + 1, '$.completedAt', CASE WHEN ? = 'completed' THEN ? ELSE NULL END), updated_at = ? WHERE id = ? AND tenant_id = ? AND status = ? AND status != ? AND COALESCE(json_extract(data_json, '$.workflowVersion'), 0) = ?").bind(body.status, body.status, body.status, now, now, body.id, TENANT_ID, body.expectedStatus, body.status, body.expectedVersion),
        audit(db, `audit-${crypto.randomUUID()}`, user.name, 'Staff status updated', `${body.id} · ${body.status} · no EMR write`, now, user.id),
      ]);
      if (!changed(results)) {
        const existing = await db.prepare('SELECT status FROM intake_requests WHERE id = ? AND tenant_id = ?').bind(body.id, TENANT_ID).first<{ status: string }>();
        if (!existing) return json({ error: 'Request not found.' }, 404);
        if (existing.status !== body.status) return json({ error: 'This request was changed by another staff member. Reload this request before updating its status.' }, 409);
      }
      return await staffReceipt(db, body.id, user);
    }
    return json({ error: 'Unknown operation.' }, 400);
  } catch (e) { logError('demo.post', e); return json({ error: 'The request could not be saved. Please retry; no booking has been made.' }, 503); }
}

