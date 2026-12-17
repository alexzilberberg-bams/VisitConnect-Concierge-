import type { Practice } from './demo.ts';

// Public roster: https://backonrhythm.com/ and /about/, reviewed September 2026.
// Every ID and scheduling permission below is a demo fixture, not a TRIARQ mapping.
const names = ['Murray Rosenbaum', 'E. Martin Kloosterman', 'Jonathan Rosman', 'Eric Berkowitz'];
const providerIds = names.map((_, i) => `bor-demo-provider-${i + 1}`);
const services = [
  ['consult', 'Heart rhythm consultation'],
  ['followup', 'Electrophysiology follow-up'],
  ['device', 'Pacemaker / defibrillator visit request'],
  ['postprocedure', 'Post-procedure follow-up request'],
].map(([id, name]) => ({ id: `bor-demo-${id}`, emrId: `DEMO-UNMAPPED-${id}`, name, visible: true, doctorIds: providerIds }));
export const backOnRhythmPractice: Practice = {
  revision: 'back-on-rhythm-demo-1', name: 'Cardiac Arrhythmia Service',
  frontDeskPhone: '(561) 266-0190', emrVendor: 'TRIARQ',
  carriers: ['Demo insurance plan — confirm with practice'], selfPay: true,
  referralServices: ['bor-demo-consult'], formsVersion: 'demo-1',
  scheduling: {
    specialties: [{ id: 'bor-demo-ep', emrId: 'DEMO-UNMAPPED-EP', name: 'Cardiac Electrophysiology', visible: true, services }],
    doctors: names.map((name, i) => ({ id: providerIds[i], emrId: `DEMO-UNMAPPED-PROVIDER-${i + 1}`, name: `Dr. ${name}`, specialtyIds: ['bor-demo-ep'], serviceIds: services.map(s => s.id), visible: true, practiceNewPatients: true, emrNewPatientEligibility: 'allowed' })),
  },
};
export const practiceIdentity = {
  brand: 'Back on Rhythm', address: '1200 N. Federal Hwy, Suite 100 · Boca Raton, FL 33432',
  assistants: ['Melissa Trachtenberg, PA-C', 'Alyson Walsh, PA-C', 'Sadelyn De Los Santos, PA-C'],
};
