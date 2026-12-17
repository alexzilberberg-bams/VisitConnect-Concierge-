import type { VisitKind } from "./visit-kinds.ts";
export type PatientKind = "new" | "existing";
export type EmrNewPatientEligibility = "allowed" | "existing_only";

export type SchedulingDoctor = {
  id: string;
  emrId: string;
  name: string;
  specialtyIds: string[];
  serviceIds: string[];
  visible: boolean;
  practiceNewPatients: boolean;
  emrNewPatientEligibility: EmrNewPatientEligibility;
};

export type SchedulingService = {
  id: string;
  emrId: string;
  name: string;
  visible: boolean;
  doctorIds: string[];
  // In person (default), telehealth or house call. See lib/visit-kinds.ts.
  visitKind?: VisitKind;
};

export type SchedulingSpecialty = {
  id: string;
  emrId: string;
  name: string;
  visible: boolean;
  services: SchedulingService[];
};

export type SchedulingConfig = {
  specialties: SchedulingSpecialty[];
  doctors: SchedulingDoctor[];
};

export const defaultSchedulingConfig: SchedulingConfig = {
  specialties: [
    {
      id: "spec-primary-care",
      emrId: "21",
      name: "Primary Care",
      visible: true,
      services: [
        { id: "svc-primary-consult", emrId: "8", name: "Primary care consultation", visible: true, doctorIds: ["prov-101"] },
        { id: "svc-annual", emrId: "2", name: "Annual physical", visible: true, doctorIds: ["prov-101"] },
        { id: "svc-sick", emrId: "4", name: "Sick visit", visible: true, doctorIds: ["prov-101"] },
        { id: "svc-primary-followup", emrId: "6", name: "Follow-up", visible: true, doctorIds: ["prov-101"] },
      ],
    },
    {
      id: "spec-cardio",
      emrId: "82",
      name: "Cardiology",
      visible: true,
      services: [
        { id: "svc-cardio-consult", emrId: "8", name: "Cardiology consultation", visible: true, doctorIds: ["prov-204"] },
        { id: "svc-stress", emrId: "4", name: "Stress test", visible: true, doctorIds: ["prov-204"] },
        { id: "svc-cardio-followup", emrId: "6", name: "Follow-up", visible: true, doctorIds: ["prov-204"] },
      ],
    },
    {
      id: "spec-derm",
      emrId: "102",
      name: "Dermatology",
      visible: true,
      services: [
        { id: "svc-skin-concern", emrId: "8", name: "New skin concern", visible: true, doctorIds: ["prov-305"] },
        { id: "svc-derm-followup", emrId: "6", name: "Dermatology follow-up", visible: true, doctorIds: ["prov-305"] },
      ],
    },
    {
      id: "spec-ortho",
      emrId: "1",
      name: "Orthopedics",
      visible: true,
      services: [
        { id: "svc-ortho-consult", emrId: "8", name: "Orthopedic consultation", visible: true, doctorIds: ["prov-407", "prov-411"] },
        { id: "svc-ortho-followup", emrId: "6", name: "Orthopedic follow-up", visible: true, doctorIds: ["prov-407", "prov-411"] },
      ],
    },
  ],
  doctors: [
    { id: "prov-101", emrId: "101", name: "Dr. Elena Morales", specialtyIds: ["spec-primary-care"], serviceIds: ["svc-primary-consult", "svc-annual", "svc-sick", "svc-primary-followup"], visible: true, practiceNewPatients: true, emrNewPatientEligibility: "allowed" },
    { id: "prov-204", emrId: "204", name: "Dr. Marcus Chen", specialtyIds: ["spec-cardio"], serviceIds: ["svc-cardio-consult", "svc-stress", "svc-cardio-followup"], visible: true, practiceNewPatients: true, emrNewPatientEligibility: "allowed" },
    { id: "prov-305", emrId: "305", name: "Dr. Priya Shah", specialtyIds: ["spec-derm"], serviceIds: ["svc-skin-concern", "svc-derm-followup"], visible: true, practiceNewPatients: true, emrNewPatientEligibility: "allowed" },
    { id: "prov-407", emrId: "407", name: "Dr. Daniel Brooks", specialtyIds: ["spec-ortho"], serviceIds: ["svc-ortho-consult", "svc-ortho-followup"], visible: true, practiceNewPatients: false, emrNewPatientEligibility: "existing_only" },
    { id: "prov-411", emrId: "411", name: "Dr. Sofia Petrov", specialtyIds: ["spec-ortho"], serviceIds: ["svc-ortho-consult", "svc-ortho-followup"], visible: true, practiceNewPatients: true, emrNewPatientEligibility: "allowed" },
  ],
};

export function getVisibleSpecialties(config: SchedulingConfig) {
  return config.specialties.filter((specialty) => specialty.visible);
}

export function getVisibleServices(config: SchedulingConfig, specialtyId: string) {
  return config.specialties.find((specialty) => specialty.id === specialtyId)?.services.filter((service) => service.visible) ?? [];
}

export function getEligibleDoctors(config: SchedulingConfig, patientKind: PatientKind, specialtyId: string, serviceId: string) {
  if (patientKind !== "new" && patientKind !== "existing") return [];
  const service = config.specialties.find((specialty) => specialty.id === specialtyId && specialty.visible)?.services.find((item) => item.id === serviceId);
  if (!service?.visible) return [];
  return config.doctors.filter((doctor) => {
    if (!doctor.visible) return false;
    if (!doctor.specialtyIds.includes(specialtyId) || !doctor.serviceIds.includes(serviceId) || !service.doctorIds.includes(doctor.id)) return false;
    if (patientKind === "new") return doctor.practiceNewPatients && doctor.emrNewPatientEligibility === "allowed";
    return true;
  });
}

export function getEstablishedDoctor(config: SchedulingConfig, doctorId?: string | null) {
  if (!doctorId) return null;
  return config.doctors.find((doctor) => doctor.id === doctorId && doctor.visible) ?? null;
}

export function canEnableNewPatients(doctor: SchedulingDoctor) {
  return doctor.emrNewPatientEligibility === "allowed";
}

export function normalizeSchedulingConfig(config: SchedulingConfig): SchedulingConfig {
  return {
    ...config,
    doctors: config.doctors.map((doctor) => doctor.emrNewPatientEligibility === "existing_only" ? { ...doctor, practiceNewPatients: false } : doctor),
  };
}

