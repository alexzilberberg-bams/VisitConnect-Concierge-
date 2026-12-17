import test from 'node:test';
import assert from 'node:assert/strict';
import { bookRecordInAthena } from '../lib/staff-athena-booking.ts';

const record = { id: 'thin-abc', slotId: 'd1|2026-12-02T15:00:00.000Z', doctorId: 'd1', name: 'Jordan Rivera', dob: '1980-04-05', phone: '5615550101', email: 'j@example.com', address: '1 Main St, Denver, CO 80202', mapping: { providerEmrId: '71', appointmentTypeEmrId: '2' } };
const slot = { id: 'd1|2026-12-02T15:00:00.000Z', startsAt: '2026-12-02T15:00:00.000Z', endsAt: '2026-12-02T15:30:00.000Z', emrSlotId: '1001' };

test('staff booking finds the held time in athenahealth and books it with the patient details', async () => {
  const seen: unknown[] = [];
  const result = await bookRecordInAthena({
    listSlots: async (...args) => { seen.push(args.slice(0, 3)); return [{ ...slot, id: 'd1|other', emrSlotId: '9' }, slot]; },
    bookAppointment: async input => { seen.push(input); return { status: 'booked', appointmentId: '1001', patientId: '5001', matched: true }; },
  }, record, new Date('2026-12-01T00:00:00Z'));
  assert.deepEqual(result, { status: 'booked', appointmentId: '1001', patientId: '5001', matched: true });
  assert.deepEqual(seen[0], ['d1', '71', '2']);
  const booked = seen[1] as { slot: typeof slot; idempotencyKey: string; patient: { email: string } };
  assert.equal(booked.slot.emrSlotId, '1001');
  assert.equal(booked.idempotencyKey, 'thin-abc');
  assert.equal(booked.patient.email, 'j@example.com');
});
test('a time athenahealth no longer lists goes back to staff without booking', async () => {
  let booked = false;
  const result = await bookRecordInAthena({ listSlots: async () => [], bookAppointment: async () => { booked = true; return { status: 'booked', appointmentId: '1' }; } }, record);
  assert.equal(result.status, 'needs-staff');
  assert.equal(booked, false);
});
test('a request without an EHR mapping is not sent to athenahealth', async () => {
  const result = await bookRecordInAthena({ listSlots: async () => { throw new Error('no network'); }, bookAppointment: async () => { throw new Error('no network'); } }, { ...record, mapping: null });
  assert.equal(result.status, 'needs-staff');
});
test('pressing the button again after a timeout finds the appointment athenahealth already saved and does not book twice', async () => {
  let booked = false, listed = false;
  const result = await bookRecordInAthena({
    findBooking: async input => { assert.equal(input.startsAt, '2026-12-02T15:00:00.000Z'); assert.equal(input.providerEmrId, '71'); return { appointmentId: '777', patientId: '5001' }; },
    listSlots: async () => { listed = true; return []; },
    bookAppointment: async () => { booked = true; return { status: 'booked', appointmentId: '1' }; },
  }, record);
  assert.deepEqual(result, { status: 'booked', appointmentId: '777', patientId: '5001', matched: true });
  assert.equal(booked, false);
  assert.equal(listed, false);
});
