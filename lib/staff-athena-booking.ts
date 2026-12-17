// Staff-triggered booking of an instant-booking request into athenahealth. The patient gets an immediate
// confirmation; athenahealth's sandbox can take about two minutes to accept a write, so staff run this step
// and wait for it. Pure (the scheduler is passed in) so tests need no network.
import type { BookingResult, LiveSlot } from './integrations/fhir-scheduling';

export type StaffBookingScheduler = {
  listSlots(doctorId: string, providerEmrId: string, serviceEmrId: string, from: Date, days?: number): Promise<LiveSlot[]>;
  findBooking?(input: { patient: { name: string; dob: string; phone: string; email?: string; address?: string }; providerEmrId: string; startsAt: string }): Promise<{ appointmentId: string; patientId: string } | null>;
  bookAppointment(input: { slot: LiveSlot; providerEmrId: string; serviceEmrId: string; patient: { name: string; dob: string; phone: string; email?: string; address?: string }; idempotencyKey: string }): Promise<BookingResult>;
};
type Record = { id: string; slotId: string; doctorId: string; name: string; dob: string; phone: string; email?: string; address?: string; mapping?: { providerEmrId: string; appointmentTypeEmrId: string } | null };

export async function bookRecordInAthena(scheduler: StaffBookingScheduler, record: Record, now = new Date()): Promise<BookingResult> {
  if (!record.mapping) return { status: 'needs-staff', reason: 'This request has no athenahealth provider or appointment type mapping.' };
  const startsAt = record.slotId.split('|')[1] || '';
  const patient = { name: record.name, dob: record.dob, phone: record.phone, email: record.email, address: record.address };
  // athenahealth may have finished an earlier attempt after its gateway timed out, so look first. This makes
  // pressing the button again after a timeout safe: it finds the appointment instead of booking a second one.
  if (scheduler.findBooking && startsAt) {
    const existing = await scheduler.findBooking({ patient, providerEmrId: record.mapping.providerEmrId, startsAt });
    if (existing) return { status: 'booked', appointmentId: existing.appointmentId, patientId: existing.patientId, matched: true };
  }
  // The slot's ID is "<doctor>|<start time>", so find the same start time in athenahealth's open times.
  const open = await scheduler.listSlots(record.doctorId, record.mapping.providerEmrId, record.mapping.appointmentTypeEmrId, new Date(now.getTime() - 3_600_000));
  const slot = open.find(s => s.id === record.slotId);
  if (!slot) return { status: 'needs-staff', reason: 'That time is no longer open in athenahealth. Pick another time with the patient.' };
  return scheduler.bookAppointment({ slot, providerEmrId: record.mapping.providerEmrId, serviceEmrId: record.mapping.appointmentTypeEmrId, patient: { name: record.name, dob: record.dob, phone: record.phone, email: record.email, address: record.address }, idempotencyKey: record.id });
}
