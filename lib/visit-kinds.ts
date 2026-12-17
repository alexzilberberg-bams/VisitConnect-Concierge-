// Where a visit happens (VC Concierge change list items 11 and 12). In-person visits check in with the QR pass at the
// front desk. Telehealth visits have no QR: the pass shows the practice's own video link and the patient taps
// "I'm ready". House calls have no QR either: the clinician marks "On the way" and "Arrived" from the staff screen.

export type VisitKind = 'in-person' | 'telehealth' | 'house-call';
export const visitKinds: readonly VisitKind[] = ['in-person', 'telehealth', 'house-call'];
export const visitKindLabel: Record<VisitKind, string> = { 'in-person': 'In person at the practice', telehealth: 'Telehealth (video or phone)', 'house-call': 'House call' };
export const isVisitKind = (value: unknown): value is VisitKind => typeof value === 'string' && (visitKinds as readonly string[]).includes(value);

// A service's kind is set in Practice setup. Services imported before the setting existed are read from their name.
export function visitKindOf(service: { name: string; visitKind?: string } | null | undefined): VisitKind {
  if (!service) return 'in-person';
  if (isVisitKind(service.visitKind)) return service.visitKind;
  if (/tele|video|virtual/i.test(service.name)) return 'telehealth';
  if (/house call|home visit/i.test(service.name)) return 'house-call';
  return 'in-person';
}

// The practice's own video room (Zoom, Doxy.me or the EHR's). Only https links without sign-in details are accepted,
// so a published practice cannot put credentials or a non-web link on patients' passes.
export const MAX_TELEHEALTH_URL = 300;
export function validTelehealthUrl(value: string): boolean {
  if (!value) return true;
  if (value.length > MAX_TELEHEALTH_URL) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && url.hostname.includes('.');
  } catch { return false; }
}

// House-call address entered by staff when they confirm the visit.
export const MAX_VISIT_ADDRESS = 200;
export function readVisitAddress(kind: VisitKind, value: unknown): string | null {
  if (kind !== 'house-call') return '';
  if (typeof value !== 'string') return null;
  const address = value.trim().replace(/\s+/g, ' ');
  return address.length >= 8 && address.length <= MAX_VISIT_ADDRESS ? address : null;
}

// Clinician's estimate when they leave for a house call, in minutes.
export function readEtaMinutes(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 240 ? n : null;
}

export type VisitPassStatus = 'active' | 'en-route' | 'arrived' | 'revoked';
// What staff may do next with a pass. The QR scanner (operation 'arrive') is for in-person visits only.
export function nextVisitActions(kind: VisitKind, status: string): Array<'en-route' | 'mark-arrived'> {
  if (status === 'arrived' || status === 'revoked') return [];
  if (kind === 'house-call') return status === 'en-route' ? ['mark-arrived'] : ['en-route', 'mark-arrived'];
  if (kind === 'telehealth') return ['mark-arrived'];
  return [];
}
// Telehealth patients check themselves in from the pass, from 30 minutes before the visit until the pass expires.
export const TELEHEALTH_READY_MS = 30 * 60_000;
export function telehealthReadyOpen(appointmentAt: string, expiresAt: string, now = Date.now()): boolean {
  return now >= Date.parse(appointmentAt) - TELEHEALTH_READY_MS && now < Date.parse(expiresAt);
}
