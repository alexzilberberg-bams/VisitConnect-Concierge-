import { getRuntimeBindings, TENANT_ID, type D1DatabaseLike } from './platform';
import { createFhirScheduling, fhirConfigFrom, type BookingResult, type LiveSlot } from '../integrations/fhir-scheduling';
import { athenaConfigFrom, createAthenaScheduling } from '../integrations/athena-scheduling';
import { heldSlotKeys, MAX_SLOTS } from '../held-slots';
import { demoSlots, type Practice, type Slot } from '../demo';

export type LiveScheduling = {
  vendor: 'athena' | 'fhir';
  writesEnabled: boolean;
  listSlots(doctorId: string, providerEmrId: string, serviceEmrId: string, from: Date, days?: number): Promise<LiveSlot[]>;
  bookAppointment(input: { slot: LiveSlot; providerEmrId: string; serviceEmrId: string; patient: { name: string; dob: string; phone: string; email?: string; address?: string }; idempotencyKey: string }): Promise<BookingResult>;
};
// athenahealth when the practice turned it on in Practice setup and its secrets are set; otherwise the FHIR
// adapter when that is configured; otherwise none, and the practice falls back to demo times or "please call".
export function liveScheduling(practice?: Practice | null, overrides: { bookingTimeoutMs?: number } = {}): LiveScheduling | null {
  const env = getRuntimeBindings();
  if (practice?.options?.athenaScheduling) {
    const athena = athenaConfigFrom(env, practice.options, overrides);
    return athena ? createAthenaScheduling(athena) : null;
  }
  const config = fhirConfigFrom(env);
  return config ? { vendor: 'fhir', ...createFhirScheduling(config) } : null;
}
// Why athenahealth scheduling is on in Practice setup but unusable here. Booleans only, never values.
export function athenaProblem(practice: Practice): string | null {
  if (!practice.options?.athenaScheduling) return null;
  const env = getRuntimeBindings();
  const has = (key: string) => typeof env[key] === 'string' && !!(env[key] as string).trim();
  const missing = [!has('ATHENA_CLIENT_ID') && 'ATHENA_CLIENT_ID', !has('ATHENA_CLIENT_SECRET') && 'ATHENA_CLIENT_SECRET', !/^\d{1,10}$/.test((practice.options.athenaDepartmentId || '').trim()) && 'department ID'].filter(Boolean);
  return missing.length ? `athenahealth scheduling is on but missing: ${missing.join(', ')}.` : null;
}
export function athenaSecretsPresent(): boolean {
  const env = getRuntimeBindings();
  return typeof env.ATHENA_CLIENT_ID === 'string' && !!env.ATHENA_CLIENT_ID.trim() && typeof env.ATHENA_CLIENT_SECRET === 'string' && !!env.ATHENA_CLIENT_SECRET.trim();
}
export const slotKey = (slotId: string) => `${TENANT_ID}|${slotId}`;

// Live EHR availability when the FHIR adapter is configured, otherwise generated demo times.
// Slots already held by an instant booking in VC Concierge are removed either way.
export async function availableSlots(db: D1DatabaseLike, practice: Practice, doctorId: string, serviceId: string, live = liveScheduling(practice)): Promise<{ slots: Slot[]; source: 'ehr' | 'demo' }> {
  let slots: Slot[];
  let source: 'ehr' | 'demo' = 'demo';
  const doctor = practice.scheduling.doctors.find(d => d.id === doctorId);
  const service = practice.scheduling.specialties.flatMap(s => s.services).find(s => s.id === serviceId);
  if (live && doctor && service) { slots = await live.listSlots(doctor.id, doctor.emrId, service.emrId, new Date()); source = 'ehr'; }
  else slots = demoSlots(doctorId);
  if (!slots.length) return { slots, source };
  // Patients only need the earliest times, so show the first MAX_SLOTS free ones.
  const taken = await heldSlotKeys(db, slots.map(s => slotKey(s.id)));
  return { slots: slots.filter(s => !taken.has(slotKey(s.id))).slice(0, MAX_SLOTS), source };
}
