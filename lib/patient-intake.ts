import { getEligibleDoctors, type PatientKind, type SchedulingConfig } from "./scheduling.ts";

export type PatientIntakePayload = {
  language?: string;
  patientKind?: PatientKind;
  fullName?: string;
  dob?: string;
  phone?: string;
  email?: string;
  specialtyId?: string;
  serviceId?: string;
  doctorId?: string;
  slotId?: string;
  slotLabel?: string;
  insuranceMode?: "insurance" | "self-pay";
  carrier?: string;
  memberId?: string;
  formsReviewed?: boolean;
  signatureRecorded?: boolean;
};

export type PatientIntakeValidation = {
  ok: boolean;
  errors: string[];
  normalized?: {
    language: string;
    patientKind: PatientKind;
    patientName: string;
    specialtyId: string;
    serviceId: string;
    doctorId: string;
    slotId: string;
    slotLabel: string;
    coverage: { mode: "insurance" | "self-pay"; carrier: string | null; memberId: string | null };
    onboardingComplete: boolean;
  };
};

const phoneReady = (value = "") => value.replace(/\D/g, "").length >= 10;
const emailReady = (value = "") => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
const dateReady = (value = "") => /^\d{4}-\d{2}-\d{2}$/.test(value);

export function validatePatientIntake(config: SchedulingConfig, payload: PatientIntakePayload): PatientIntakeValidation {
  const errors: string[] = [];
  const patientKind = payload.patientKind;

  if (!payload.language?.trim()) errors.push("Language is required.");
  if (!patientKind) errors.push("Patient type is required.");
  if (!payload.fullName?.trim()) errors.push("Patient name is required.");
  if (!dateReady(payload.dob)) errors.push("A valid date of birth is required.");
  if (!phoneReady(payload.phone)) errors.push("A valid phone number is required.");
  if (patientKind === "new" && !emailReady(payload.email)) errors.push("A valid email is required for new-patient registration.");

  if (!payload.specialtyId) errors.push("Specialty is required.");
  if (!payload.serviceId) errors.push("Service is required.");
  if (!payload.doctorId) errors.push("Doctor is required.");
  if (!payload.slotId || !payload.slotLabel) errors.push("An appointment time is required.");

  if (!payload.insuranceMode) errors.push("Insurance or self-pay selection is required.");
  if (payload.insuranceMode === "insurance") {
    if (!payload.carrier?.trim()) errors.push("Insurance carrier is required.");
    if (!payload.memberId?.trim()) errors.push("Insurance member ID is required.");
  }

  if (patientKind === "new" && (!payload.formsReviewed || !payload.signatureRecorded)) {
    errors.push("New-patient onboarding forms and signatures must be completed.");
  }

  if (patientKind && payload.specialtyId && payload.serviceId && payload.doctorId) {
    const eligible = getEligibleDoctors(config, patientKind, payload.specialtyId, payload.serviceId);
    if (!eligible.some((doctor) => doctor.id === payload.doctorId)) {
      errors.push("Selected doctor is not eligible for this patient, specialty, and service.");
    }
  }

  if (errors.length) return { ok: false, errors };

  return {
    ok: true,
    errors: [],
    normalized: {
      language: payload.language!.trim(),
      patientKind: patientKind!,
      patientName: payload.fullName!.trim(),
      specialtyId: payload.specialtyId!,
      serviceId: payload.serviceId!,
      doctorId: payload.doctorId!,
      slotId: payload.slotId!,
      slotLabel: payload.slotLabel!,
      coverage: {
        mode: payload.insuranceMode!,
        carrier: payload.insuranceMode === "insurance" ? payload.carrier!.trim() : null,
        memberId: payload.insuranceMode === "insurance" ? payload.memberId!.trim() : null,
      },
      onboardingComplete: patientKind === "existing" || Boolean(payload.formsReviewed && payload.signatureRecorded),
    },
  };
}

