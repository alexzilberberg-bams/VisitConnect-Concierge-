import type { Practice } from './demo.ts';
import { defaultPracticeOptions } from './practice-options.ts';
import { sampleMembershipPlans } from './membership-billing.ts';

// Fictional concierge practice for the local and hosted VC Concierge demos. Every name, address and phone number is
// made up. Provider and appointment-type EMR IDs are athenahealth Preview sandbox IDs, so turning on athenahealth
// scheduling in Practice setup (department 1) shows real sandbox times. Sandbox data is test data only.
const doctors = [
  { key: 'marsh', name: 'Dr. Elena Marsh', emrId: '1934' },
  { key: 'okafor', name: 'Dr. Samuel Okafor', emrId: '1932' },
  { key: 'reyes', name: 'Dana Reyes, NP', emrId: '2137' },
];
const doctorIds = doctors.map(d => `hl-demo-${d.key}`);
const services = [
  ['meet', 'Meet the doctor (prospective members)'],
  ['annual', 'Annual comprehensive physical'],
  ['same-day', 'Same-day sick visit'],
  ['telehealth', 'Telehealth visit (video or phone)'],
  ['house-call', 'House call'],
  ['followup', 'Follow-up visit'],
].map(([key, name]) => ({ id: `hl-demo-${key}`, emrId: '2', name, visible: true, doctorIds, visitKind: key === 'telehealth' || key === 'meet' ? 'telehealth' as const : key === 'house-call' ? 'house-call' as const : 'in-person' as const }));

export const sampleMembershipAgreement = `SAMPLE MEMBERSHIP AGREEMENT (fictional demo text, not legal advice)

Harborlight Concierge Medicine offers an annual membership. The membership fee pays for services your insurance plan does not cover: an extended annual wellness assessment, a written personal health plan, nutrition and fitness coaching, and travel medicine. It does not pay for access to your doctor or for any service your plan already covers.

Membership is not health insurance. Visits and services may still be billed to your insurance plan. Services your plan does not cover are your responsibility.

The fee is billed monthly or yearly. You may cancel with 30 days' written notice. Unused fees are refunded pro rata, as described in the full agreement.

Medicare beneficiaries: the membership fee is not for Medicare-covered services and is not billed to Medicare.

In an emergency, call 911.`;

export const conciergeDemoPractice: Practice = {
  revision: 'concierge-demo-1', name: 'Harborlight Concierge Medicine',
  frontDeskPhone: '(561) 555-0142', emrVendor: 'Athena',
  carriers: ['Aetna', 'Blue Cross Blue Shield', 'Cigna', 'UnitedHealthcare', 'Medicare'], selfPay: true,
  referralServices: [], formsVersion: 'demo-1',
  scheduling: {
    // Concierge is how the practice is paid, not a specialty: the specialty is the clinical one, and membership is the
    // Billing setting (Michael Isaacs, Dec 18).
    specialties: [{ id: 'hl-demo-concierge', emrId: '1', name: 'Internal Medicine', visible: true, services }],
    doctors: doctors.map((d, i) => ({ id: doctorIds[i], emrId: d.emrId, name: d.name, specialtyIds: ['hl-demo-concierge'], serviceIds: services.map(s => s.id), visible: true, practiceNewPatients: true, emrNewPatientEligibility: 'allowed' as const })),
  },
  options: { ...defaultPracticeOptions, billingModel: 'hybrid', specialtyTemplate: 'concierge', membershipAgreement: sampleMembershipAgreement, familyBooking: true, paymentsEnabled: true, eligibilityChecks: true, brandColor: '#1d4e89', telehealthUrl: 'https://video.example.com/harborlight-demo', membershipPlans: sampleMembershipPlans, memberLine: '(561) 555-0199' },
};
export const practiceIdentity = { address: '200 Harborlight Way, Suite 300 · Boca Raton, FL 33432 (fictional)' };
