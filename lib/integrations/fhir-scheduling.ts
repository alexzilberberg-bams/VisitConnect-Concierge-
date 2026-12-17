// FHIR R4 scheduling adapter for live availability and booking (TRIARQ or any EHR with Slot/Appointment).
// It is inert until the practice's FHIR base URL and SMART Backend Services client are configured, and it
// writes appointments only when EMR_BOOKING_WRITES is "enabled". Fetch is injected so tests need no network.
import { importJWK, SignJWT, type JWK } from 'jose';

export type FhirConfig = { baseUrl: string; tokenUrl: string; clientId: string; privateKey: string; scopes: string; writesEnabled: boolean };
export type LiveSlot = { id: string; startsAt: string; endsAt: string; emrSlotId: string };
export type BookingPatient = { name: string; dob: string; phone: string; email?: string; address?: string };
export type BookingResult = { status: 'booked'; appointmentId: string; patientId?: string; matched?: boolean } | { status: 'needs-staff'; reason: string };
type Fetch = typeof fetch;

const DEFAULT_SCOPES = 'system/Slot.read system/Patient.read system/Appointment.write';

export function fhirConfigFrom(env: Record<string, unknown>): FhirConfig | null {
  const value = (key: string) => typeof env[key] === 'string' ? (env[key] as string).trim() : '';
  const baseUrl = value('EMR_FHIR_BASE_URL').replace(/\/+$/, ''), tokenUrl = value('EMR_FHIR_TOKEN_URL'), clientId = value('EMR_FHIR_CLIENT_ID'), privateKey = value('EMR_FHIR_PRIVATE_KEY');
  if (!baseUrl || !tokenUrl || !clientId || !privateKey) return null;
  if (![baseUrl, tokenUrl].every(url => { try { return new URL(url).protocol === 'https:'; } catch { return false; } })) return null;
  return { baseUrl, tokenUrl, clientId, privateKey, scopes: value('EMR_FHIR_SCOPES') || DEFAULT_SCOPES, writesEnabled: value('EMR_BOOKING_WRITES') === 'enabled' };
}

// SMART Backend Services: sign a short-lived client assertion with the registered private key (JWK, RS384 or ES384).
export async function fetchAccessToken(config: FhirConfig, fetcher: Fetch = fetch, now = Date.now()): Promise<string> {
  const jwk = JSON.parse(config.privateKey) as JWK;
  const alg = jwk.alg || (jwk.kty === 'EC' ? 'ES384' : 'RS384');
  const key = await importJWK(jwk, alg);
  const assertion = await new SignJWT({}).setProtectedHeader({ alg, typ: 'JWT', ...(jwk.kid ? { kid: jwk.kid } : {}) })
    .setIssuer(config.clientId).setSubject(config.clientId).setAudience(config.tokenUrl)
    .setIssuedAt(Math.floor(now / 1000)).setExpirationTime(Math.floor(now / 1000) + 300).setJti(crypto.randomUUID()).sign(key);
  const body = new URLSearchParams({ grant_type: 'client_credentials', scope: config.scopes, client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: assertion });
  const response = await fetcher(config.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body });
  if (!response.ok) throw new Error(`EHR token request failed (${response.status}).`);
  const token = (await response.json() as { access_token?: unknown }).access_token;
  if (typeof token !== 'string' || !token) throw new Error('EHR token response had no access token.');
  return token;
}

type Bundle<T> = { resourceType: 'Bundle'; entry?: { resource?: T }[] };
type FhirSlot = { resourceType: 'Slot'; id?: string; start?: string; end?: string; status?: string };
type FhirPatient = { resourceType: 'Patient'; id?: string; birthDate?: string };

export function createFhirScheduling(config: FhirConfig, fetcher: Fetch = fetch) {
  let cached: { token: string; until: number } | null = null;
  const token = async () => {
    if (cached && cached.until > Date.now()) return cached.token;
    cached = { token: await fetchAccessToken(config, fetcher), until: Date.now() + 240_000 };
    return cached.token;
  };
  const request = async <T>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T | null; location: string | null }> => {
    const response = await fetcher(`${config.baseUrl}/${path}`, { ...init, headers: { Accept: 'application/fhir+json', Authorization: `Bearer ${await token()}`, ...(init.headers || {}) } });
    if (!response.ok) throw new Error(`EHR request failed (${response.status}).`);
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) as T : null, location: response.headers.get('Location') };
  };
  return {
    writesEnabled: config.writesEnabled,
    // Free slots for one provider and appointment type, labeled with VC Concierge's own doctor ID.
    async listSlots(doctorId: string, providerEmrId: string, serviceEmrId: string, from: Date, days = 21): Promise<LiveSlot[]> {
      const until = new Date(from.getTime() + days * 86_400_000);
      const query = new URLSearchParams({ 'schedule.actor': `Practitioner/${providerEmrId}`, status: 'free', 'service-type': serviceEmrId, _count: '50', _sort: 'start' });
      query.append('start', `ge${from.toISOString()}`); query.append('start', `lt${until.toISOString()}`);
      const { body } = await request<Bundle<FhirSlot>>(`Slot?${query}`);
      return (body?.entry || []).map(e => e.resource).filter((s): s is FhirSlot => s?.resourceType === 'Slot' && s.status === 'free' && !!s.id && !!s.start && Number.isFinite(Date.parse(s.start)))
        .map(s => { const startsAt = new Date(s.start!).toISOString(); return { id: `${doctorId}|${startsAt}`, startsAt, endsAt: s.end && Number.isFinite(Date.parse(s.end)) ? new Date(s.end).toISOString() : new Date(Date.parse(startsAt) + 30 * 60_000).toISOString(), emrSlotId: s.id! }; })
        .filter(s => Date.parse(s.startsAt) > from.getTime());
    },
    // Matches exactly one chart by name and date of birth, then books the slot. Anything ambiguous goes to staff.
    async bookAppointment(input: { slot: LiveSlot; providerEmrId: string; serviceEmrId: string; patient: BookingPatient; idempotencyKey: string }): Promise<BookingResult> {
      if (!config.writesEnabled) return { status: 'needs-staff', reason: 'EHR booking writes are turned off.' };
      const parts = input.patient.name.trim().split(/\s+/);
      const query = new URLSearchParams({ family: parts[parts.length - 1], given: parts[0], birthdate: input.patient.dob });
      const patients = ((await request<Bundle<FhirPatient>>(`Patient?${query}`)).body?.entry || []).map(e => e.resource).filter((p): p is FhirPatient => p?.resourceType === 'Patient' && !!p.id && p.birthDate === input.patient.dob);
      if (patients.length !== 1) return { status: 'needs-staff', reason: patients.length ? 'More than one chart matched. Book manually after verifying identity.' : 'No chart matched. Register the patient, then book manually.' };
      const identifier = { system: 'urn:visitconnect:request', value: input.idempotencyKey };
      const appointment = {
        resourceType: 'Appointment', status: 'booked', identifier: [identifier],
        serviceType: [{ coding: [{ code: input.serviceEmrId }] }], slot: [{ reference: `Slot/${input.slot.emrSlotId}` }],
        start: input.slot.startsAt, end: input.slot.endsAt, comment: 'Booked by the patient through VC Concierge.',
        participant: [{ actor: { reference: `Patient/${patients[0].id}` }, status: 'accepted' }, { actor: { reference: `Practitioner/${input.providerEmrId}` }, status: 'accepted' }],
      };
      // If-None-Exist makes a retried booking return the existing appointment instead of creating a second one.
      const result = await request<{ id?: string }>('Appointment', { method: 'POST', headers: { 'Content-Type': 'application/fhir+json', 'If-None-Exist': `identifier=${identifier.system}|${identifier.value}`, Prefer: 'return=representation' }, body: JSON.stringify(appointment) });
      const id = result.body?.id || result.location?.match(/Appointment\/([^/]+)/)?.[1];
      return id ? { status: 'booked', appointmentId: id } : { status: 'needs-staff', reason: 'The EHR accepted the booking but returned no appointment ID. Confirm it in the EHR.' };
    },
  };
}
export type FhirScheduling = ReturnType<typeof createFhirScheduling>;
