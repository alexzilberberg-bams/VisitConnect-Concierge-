// athenahealth (athenaOne) scheduling adapter: open appointment slots, booking, and patient match or create.
// Sandbox only for now: requests go to athenahealth's Preview environment, because real patient data needs a
// Cloudflare BAA first. It is inert until the client ID and secret are set as Worker secrets AND the practice
// turns "athenahealth scheduling" on in Practice setup. Fetch is injected so tests need no network.
import type { BookingPatient, BookingResult, LiveSlot } from './fhir-scheduling';

export const ATHENA_PREVIEW_URL = 'https://api.preview.platform.athenahealth.com';
export const ATHENA_SANDBOX_PRACTICE_ID = '195900';
const SCOPE = 'athena/service/Athenanet.MDP.*';

export type AthenaConfig = { baseUrl: string; clientId: string; clientSecret: string; practiceId: string; departmentId: string; writesEnabled: boolean; timeZone?: string; timeoutMs?: number; bookingTimeoutMs?: number };
// The sandbox can take minutes to answer. A patient should not wait that long: after this, availability shows
// "please call" and a booking goes to staff (who check athenahealth, since a slow booking may still have landed).
export const ATHENA_TIMEOUT_MS = 15_000;
// Booking is worth waiting for longer than a list of times: the sandbox can take 20 seconds or more to register a chart.
export const ATHENA_BOOKING_TIMEOUT_MS = 45_000;
async function timed(fetcher: Fetch, url: string, init: RequestInit, ms: number): Promise<Response> {
  try { return await fetcher(url, { ...init, signal: AbortSignal.timeout(ms) }); }
  catch (e) { if ((e as Error)?.name === 'TimeoutError' || (e as Error)?.name === 'AbortError') throw new Error(`athenahealth did not answer within ${Math.round(ms / 1000)} seconds. Check athenahealth before rebooking.`); throw e; }
}
type Fetch = typeof fetch;
type AthenaOptions = { athenaScheduling?: boolean; athenaDepartmentId?: string; athenaBooking?: boolean };

export function athenaConfigFrom(env: Record<string, unknown>, options: AthenaOptions | undefined, overrides: { bookingTimeoutMs?: number } = {}): AthenaConfig | null {
  const value = (key: string) => typeof env[key] === 'string' ? (env[key] as string).trim() : '';
  if (!options?.athenaScheduling) return null;
  const clientId = value('ATHENA_CLIENT_ID'), clientSecret = value('ATHENA_CLIENT_SECRET');
  const practiceId = value('ATHENA_PRACTICE_ID') || ATHENA_SANDBOX_PRACTICE_ID;
  const departmentId = (options.athenaDepartmentId || '').trim();
  if (!clientId || !clientSecret || !/^\d{1,10}$/.test(practiceId) || !/^\d{1,10}$/.test(departmentId)) return null;
  return { baseUrl: ATHENA_PREVIEW_URL, clientId, clientSecret, practiceId, departmentId, writesEnabled: options.athenaBooking === true, timeZone: value('ATHENA_TIME_ZONE') || undefined, ...overrides };
}

// One token per client for the life of the Worker isolate. athenahealth tokens last an hour; we renew at 50 minutes.
const tokens = new Map<string, { token: string; until: number }>();
export async function fetchAthenaToken(config: AthenaConfig, fetcher: Fetch = fetch, now = Date.now()): Promise<string> {
  const key = `${config.baseUrl}|${config.clientId}`;
  const hit = tokens.get(key);
  if (hit && hit.until > now) return hit.token;
  const response = await timed(fetcher, `${config.baseUrl}/oauth2/v1/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope: SCOPE }),
  }, config.timeoutMs ?? ATHENA_TIMEOUT_MS);
  if (!response.ok) throw new Error(`athenahealth sign-in failed (${response.status}). Check the client ID and secret.`);
  const body = await response.json() as { access_token?: unknown; expires_in?: unknown };
  if (typeof body.access_token !== 'string' || !body.access_token) throw new Error('athenahealth sign-in returned no access token.');
  const seconds = Number(body.expires_in) > 0 ? Number(body.expires_in) : 3600;
  tokens.set(key, { token: body.access_token, until: now + Math.max(60, seconds - 600) * 1000 });
  return body.access_token;
}
export function clearAthenaTokens() { tokens.clear(); }

// athenahealth dates are MM/DD/YYYY and times are local to the department.
export const athenaDate = (d: Date, timeZone: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d).map(x => [x.type, x.value]));
  return `${p.month}/${p.day}/${p.year}`;
};
export const isoToAthenaDob = (iso: string) => { const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${m[2]}/${m[3]}/${m[1]}` : ''; };
function offsetMinutes(utcMs: number, timeZone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(utcMs)).map(x => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - utcMs) / 60_000;
}
// Converts a department-local "MM/DD/YYYY" + "HH:MM" to a UTC instant, including daylight saving changes.
export function localToUtc(date: string, time: string, timeZone: string): Date | null {
  const d = date.match(/^(\d{2})\/(\d{2})\/(\d{4})$/), t = time.match(/^(\d{1,2}):(\d{2})$/);
  if (!d || !t) return null;
  const wall = Date.UTC(+d[3], +d[1] - 1, +d[2], +t[1], +t[2]);
  let utc = wall - offsetMinutes(wall, timeZone) * 60_000;
  utc = wall - offsetMinutes(utc, timeZone) * 60_000;
  return new Date(utc);
}

type OpenAppointment = { appointmentid?: string | number; date?: string; starttime?: string; duration?: string | number; providerid?: string | number; appointmenttypeid?: string | number };
type AthenaPatient = { patientid?: string | number; dob?: string };

export function createAthenaScheduling(config: AthenaConfig, fetcher: Fetch = fetch) {
  const base = `${config.baseUrl}/v1/${config.practiceId}`;
  const request = async <T>(path: string, init: RequestInit = {}, okStatuses: number[] = [], booking = false): Promise<{ status: number; body: T | null }> => {
    const response = await timed(fetcher, `${base}${path}`, { ...init, headers: { Accept: 'application/json', Authorization: `Bearer ${await fetchAthenaToken(config, fetcher)}`, ...(init.headers || {}) } }, booking ? config.bookingTimeoutMs ?? ATHENA_BOOKING_TIMEOUT_MS : config.timeoutMs ?? ATHENA_TIMEOUT_MS);
    if (!response.ok && !okStatuses.includes(response.status)) {
      let detail = '';
      try { const e = await response.json() as { error?: string; detailedmessage?: string }; detail = e.detailedmessage || e.error || ''; } catch { /* no body */ }
      throw new Error(`athenahealth request failed (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ''}.`);
    }
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) as T : null };
  };
  // Names the step and how long it ran in any error, so a slow or failing athenahealth call can be pinpointed
  // from the saved booking note (for example "registering the patient (45.0 s): athenahealth did not answer…").
  const step = async <T>(label: string, run: () => Promise<T>): Promise<T> => {
    const started = Date.now();
    try { return await run(); }
    catch (e) { throw new Error(`${label} (${((Date.now() - started) / 1000).toFixed(1)} s): ${(e as Error).message}`); }
  };
  const form = (fields: Record<string, string>) => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(Object.entries(fields).filter(([, v]) => v !== '')) });
  let zone: string | null = config.timeZone || null;
  const timeZone = async () => {
    if (zone) return zone;
    const { body } = await request<{ timezonename?: string }[]>(`/departments/${config.departmentId}`);
    const name = Array.isArray(body) ? body[0]?.timezonename : undefined;
    zone = name && (() => { try { new Intl.DateTimeFormat('en-US', { timeZone: name }); return true; } catch { return false; } })() ? name : 'America/New_York';
    return zone;
  };

  async function findPatients(patient: BookingPatient): Promise<string[]> {
    const parts = patient.name.trim().split(/\s+/);
    const dob = isoToAthenaDob(patient.dob);
    if (!dob || parts.length < 2) return [];
    const query = new URLSearchParams({ firstname: parts[0], lastname: parts[parts.length - 1], dob });
    const { body } = await request<{ patients?: AthenaPatient[] }>(`/patients?${query}`, {}, [404], true);
    return (body?.patients || []).filter(p => p.patientid !== undefined && (!p.dob || p.dob === dob)).map(p => String(p.patientid));
  }
  // athenahealth needs at least one usable contact detail to register a chart. It silently drops numbers it
  // considers invalid (such as 555 test numbers), so the email and ZIP code from the booking form go too.
  async function createPatient(patient: BookingPatient): Promise<string | null> {
    const parts = patient.name.trim().split(/\s+/);
    const phone = patient.phone.replace(/\D/g, '').replace(/^1(\d{10})$/, '$1');
    const email = (patient.email || '').trim();
    const zip = (patient.address || '').match(/\b(\d{5})(?:-\d{4})?\s*$/)?.[1] || '';
    const fields = { departmentid: config.departmentId, firstname: parts[0], lastname: parts[parts.length - 1], dob: isoToAthenaDob(patient.dob), mobilephone: phone.length === 10 ? phone : '', email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '', zip };
    let result;
    try { result = await request<{ patientid?: string | number }[]>('/patients', form(fields), [], true); }
    catch (e) {
      if (!/\(400\)/.test((e as Error).message)) throw e;
      // A 400 here means athenahealth lacked a contact detail it accepts: retry once without the phone in case
      // the phone itself was rejected, then leave registration to staff.
      if (!fields.mobilephone || (!fields.email && !fields.zip)) return null;
      try { result = await request<{ patientid?: string | number }[]>('/patients', form({ ...fields, mobilephone: '' }), [], true); }
      catch (retry) { if (/\(400\)/.test((retry as Error).message)) return null; throw retry; }
    }
    const id = Array.isArray(result.body) ? result.body[0]?.patientid : undefined;
    return id === undefined ? null : String(id);
  }

  return {
    vendor: 'athena' as const,
    writesEnabled: config.writesEnabled,
    // Open slots for one provider and appointment type in the practice's department, labeled with VC Concierge's doctor ID.
    async listSlots(doctorId: string, providerEmrId: string, serviceEmrId: string, from: Date, days = 21): Promise<LiveSlot[]> {
      const tz = await timeZone();
      const until = new Date(from.getTime() + days * 86_400_000);
      const query = new URLSearchParams({ departmentid: config.departmentId, providerid: providerEmrId, startdate: athenaDate(from, tz), enddate: athenaDate(until, tz), ignoreschedulablepermission: 'true', limit: '200' });
      if (serviceEmrId) query.set('appointmenttypeid', serviceEmrId);
      const { body } = await request<{ appointments?: OpenAppointment[] }>(`/appointments/open?${query}`);
      const seen = new Set<string>();
      return (body?.appointments || []).flatMap(a => {
        if (a.appointmentid === undefined || !a.date || !a.starttime) return [];
        const start = localToUtc(a.date, a.starttime, tz);
        if (!start || start.getTime() <= from.getTime() || start.getTime() >= until.getTime()) return [];
        const startsAt = start.toISOString();
        if (seen.has(startsAt)) return [];
        seen.add(startsAt);
        const minutes = Number(a.duration) > 0 ? Number(a.duration) : 30;
        return [{ id: `${doctorId}|${startsAt}`, startsAt, endsAt: new Date(start.getTime() + minutes * 60_000).toISOString(), emrSlotId: String(a.appointmentid) }];
      }).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    },
    // athenahealth can finish a booking after its gateway has already timed out (a 524 or a timeout is not a
    // failure). This looks for an appointment this patient already holds at that provider and time, read-only.
    async findBooking(input: { patient: BookingPatient; providerEmrId: string; startsAt: string }): Promise<{ appointmentId: string; patientId: string } | null> {
      const tz = await timeZone();
      const start = new Date(input.startsAt);
      if (Number.isNaN(start.getTime())) return null;
      const matches = await step('searching for the patient', () => findPatients(input.patient));
      if (matches.length !== 1) return null;
      const query = new URLSearchParams({ departmentid: config.departmentId, startdate: athenaDate(new Date(start.getTime() - 86_400_000), tz), enddate: athenaDate(new Date(start.getTime() + 86_400_000), tz) });
      const { body } = await step('checking the patient\'s appointments', () => request<{ appointments?: { appointmentid?: string | number; providerid?: string | number; date?: string; starttime?: string; appointmentstatus?: string }[] }>(`/patients/${matches[0]}/appointments?${query}`, {}, [404], true));
      const found = (body?.appointments || []).find(a => a.appointmentid !== undefined && String(a.providerid) === input.providerEmrId && a.appointmentstatus !== 'x' && a.date && a.starttime && localToUtc(a.date, a.starttime, tz)?.getTime() === start.getTime());
      return found ? { appointmentId: String(found.appointmentid), patientId: matches[0] } : null;
    },
    // Matches the chart by name and date of birth, creates one when none exists, then books the open slot.
    // More than one matching chart goes to staff, because booking on the wrong chart is worse than a phone call.
    async bookAppointment(input: { slot: LiveSlot; providerEmrId: string; serviceEmrId: string; patient: BookingPatient; idempotencyKey: string }): Promise<BookingResult> {
      if (!config.writesEnabled) return { status: 'needs-staff', reason: 'Booking into athenahealth is turned off in Practice setup.' };
      if (!/^\d+$/.test(input.slot.emrSlotId)) return { status: 'needs-staff', reason: 'This time has no athenahealth slot reference. Book it manually.' };
      const matches = await step('searching for the patient', () => findPatients(input.patient));
      if (matches.length > 1) return { status: 'needs-staff', reason: 'More than one athenahealth chart matched. Book manually after verifying identity.' };
      const patientId = matches[0] ?? await step('registering the patient', () => createPatient(input.patient));
      if (!patientId) return { status: 'needs-staff', reason: 'athenahealth could not register this patient (it needs a valid phone, email or ZIP code). Register the patient, then book manually.' };
      const fields = { patientid: patientId, departmentid: config.departmentId, appointmenttypeid: input.serviceEmrId, ignoreschedulablepermission: 'true', bookingnote: `Booked by the patient through VC Concierge (${input.idempotencyKey}).` };
      try {
        const { body } = await step('booking the slot', () => request<{ appointmentid?: string | number }[]>(`/appointments/${input.slot.emrSlotId}`, { ...form(fields), method: 'PUT' }, [], true));
        const id = Array.isArray(body) ? body[0]?.appointmentid : undefined;
        return { status: 'booked', appointmentId: String(id ?? input.slot.emrSlotId), patientId, matched: matches.length === 1 };
      } catch (e) {
        // A retried booking finds the slot already taken: if it is ours, it is booked.
        const { body } = await request<{ patientid?: string | number; appointmentstatus?: string }[]>(`/appointments/${input.slot.emrSlotId}`, {}, [404], true);
        const existing = Array.isArray(body) ? body[0] : undefined;
        if (existing && String(existing.patientid) === patientId && existing.appointmentstatus !== 'x') return { status: 'booked', appointmentId: input.slot.emrSlotId, patientId, matched: matches.length === 1 };
        throw e;
      }
    },
  };
}
export type AthenaScheduling = ReturnType<typeof createAthenaScheduling>;
