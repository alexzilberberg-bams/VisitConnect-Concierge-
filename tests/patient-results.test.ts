import test from 'node:test';
import assert from 'node:assert/strict';
import { duration, isAfterHours, patientSide, percent, type PatientRow } from '../lib/patient-results.ts';

const row = (createdAt: string, extra: Partial<PatientRow> = {}): PatientRow => ({ createdAt, action: 'schedule', bookingMode: null, bookedAt: null, passIssuedAt: null, bookingFor: null, ...extra });

test('after hours is weekends and outside 8 AM to 5 PM Eastern, across daylight saving', () => {
  assert.equal(isAfterHours('2026-11-24T14:00:00Z'), false); // Tue 9 AM EST
  assert.equal(isAfterHours('2026-11-24T22:00:00Z'), true);  // Tue 5 PM EST
  assert.equal(isAfterHours('2026-11-24T12:59:00Z'), true);  // Tue 7:59 AM EST
  assert.equal(isAfterHours('2026-07-14T12:30:00Z'), false); // Tue 8:30 AM EDT
  assert.equal(isAfterHours('2026-11-28T15:00:00Z'), true);  // Saturday
  assert.equal(isAfterHours('2026-11-25T03:00:00Z'), true);  // Tue 10 PM EST
});

test('patient-side numbers count after-hours requests, self-booking and time to booking', () => {
  const rows = [
    row('2026-11-24T23:30:00Z', { bookingMode: 'instant', bookedAt: '2026-11-24T23:30:00Z' }),              // evening, instant
    row('2026-11-24T14:00:00Z', { passIssuedAt: '2026-11-24T16:00:00Z' }),                                 // 2 h to booking
    row('2026-11-24T15:00:00Z', { passIssuedAt: '2026-11-25T15:00:00Z', bookingFor: 'other' }),            // 24 h, by a parent
    row('2026-11-24T15:00:00Z'),                                                                            // still waiting
    row('2026-11-28T15:00:00Z', { action: 'refill' }),                                                     // Saturday refill
    row('not a date'),
  ];
  const s = patientSide(rows);
  assert.equal(s.requests, 5);
  assert.equal(s.afterHours, 2);
  assert.equal(percent(s.afterHoursShare), '40%');
  assert.equal(s.appointmentRequests, 4);
  assert.equal(s.selfBooked, 1);
  assert.equal(percent(s.selfBookedShare), '25%');
  assert.equal(s.booked, 3);
  assert.equal(s.medianHoursToBooking, 2);
  assert.equal(s.familyRequests, 1);
});

test('empty periods show dashes, and durations read naturally', () => {
  const s = patientSide([]);
  assert.equal(percent(s.afterHoursShare), '—');
  assert.equal(duration(s.medianHoursToBooking), '—');
  assert.equal(duration(0), 'Instant');
  assert.equal(duration(0.5), '30 min');
  assert.equal(duration(2), '2.0 hours');
  assert.equal(duration(30), '30 hours');
  assert.equal(duration(72), '3.0 days');
  assert.equal(patientSide([row('2026-11-24T14:00:00Z', { passIssuedAt: '2026-11-24T13:00:00Z' })]).booked, 0);
});
