// Patient-side numbers for the results page: what VC Concierge changes for patients and families.
// Counts only; no names, dates of birth or clinical details are used.

export const OFFICE_HOURS = { timeZone: 'America/New_York', open: 8, close: 17 } as const; // Mon–Fri, 8 AM to 5 PM
export type PatientRow = { createdAt: string; action: string; bookingMode: string | null; bookedAt: string | null; passIssuedAt: string | null; bookingFor: string | null };
export type PatientSide = {
  requests: number; afterHours: number; afterHoursShare: number | null;
  appointmentRequests: number; selfBooked: number; selfBookedShare: number | null;
  booked: number; medianHoursToBooking: number | null;
  familyRequests: number;
};

const parts = (iso: string) => {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: OFFICE_HOURS.timeZone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(iso));
  return { weekday: f.find(p => p.type === 'weekday')!.value, hour: Number(f.find(p => p.type === 'hour')!.value) };
};
// Outside office hours: weekends, before opening or from closing time on, in the practice's time zone.
export function isAfterHours(iso: string): boolean {
  const { weekday, hour } = parts(iso);
  return weekday === 'Sat' || weekday === 'Sun' || hour < OFFICE_HOURS.open || hour >= OFFICE_HOURS.close;
}
const share = (part: number, whole: number) => whole ? part / whole : null;
function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// "Booked" means the patient booked instantly, or staff confirmed the appointment by issuing a check-in pass.
export function patientSide(rows: PatientRow[]): PatientSide {
  const valid = rows.filter(r => Number.isFinite(Date.parse(r.createdAt)));
  const appointments = valid.filter(r => r.action === 'schedule');
  const waits = appointments.flatMap(r => {
    const at = r.bookingMode === 'instant' ? r.bookedAt ?? r.createdAt : r.passIssuedAt;
    const ms = at ? Date.parse(at) - Date.parse(r.createdAt) : NaN;
    return Number.isFinite(ms) && ms >= 0 ? [ms / 3_600_000] : [];
  });
  const afterHours = valid.filter(r => isAfterHours(r.createdAt)).length;
  const selfBooked = appointments.filter(r => r.bookingMode === 'instant').length;
  return {
    requests: valid.length, afterHours, afterHoursShare: share(afterHours, valid.length),
    appointmentRequests: appointments.length, selfBooked, selfBookedShare: share(selfBooked, appointments.length),
    booked: waits.length, medianHoursToBooking: median(waits),
    familyRequests: valid.filter(r => r.bookingFor === 'other').length,
  };
}

export const percent = (value: number | null) => value === null ? '—' : `${Math.round(value * 100)}%`;
export function duration(hours: number | null): string {
  if (hours === null) return '—';
  if (hours < 1 / 60) return 'Instant';
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 48) return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)} hours`;
  return `${(hours / 24).toFixed(1)} days`;
}
