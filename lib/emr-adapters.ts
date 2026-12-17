export type EmrCapability = "patient-search" | "provider-directory" | "locations" | "appointment-types" | "slot-search" | "appointment-write" | "coverage-read" | "coverage-write" | "documents" | "tasks" | "webhooks";

export type EmrCapabilityContract = {
  vendor: string;
  adapterKey: string;
  status: "ready-for-discovery" | "sandbox-connected" | "production-connected";
  authentication: string[];
  capabilities: Array<{ capability: EmrCapability; preferredStandard: string; requiredForPilot: boolean; access: "request" | "optional" }>;
};

export const TRIARQ_CAPABILITY_CONTRACT: EmrCapabilityContract = {
  vendor: "TRIARQ QSuite / QEMR",
  adapterKey: "triarq",
  status: "ready-for-discovery",
  authentication: ["FHIR R4 base URL and CapabilityStatement", "OAuth or SMART Backend Services registration", "Sandbox tenant and synthetic patients", "Production scopes and practice identifiers"],
  capabilities: [
    { capability: "patient-search", preferredStandard: "FHIR Patient search or approved QSuite patient-selection API", requiredForPilot: true, access: "request" },
    { capability: "provider-directory", preferredStandard: "Practitioner and PractitionerRole", requiredForPilot: true, access: "request" },
    { capability: "locations", preferredStandard: "Location and HealthcareService", requiredForPilot: true, access: "request" },
    { capability: "appointment-types", preferredStandard: "AppointmentType or vendor scheduling catalog", requiredForPilot: true, access: "request" },
    { capability: "slot-search", preferredStandard: "Schedule and Slot", requiredForPilot: true, access: "request" },
    { capability: "appointment-write", preferredStandard: "Appointment create, update and cancel with idempotency", requiredForPilot: true, access: "request" },
    { capability: "coverage-read", preferredStandard: "Coverage or approved eligibility interface", requiredForPilot: false, access: "optional" },
    { capability: "coverage-write", preferredStandard: "Coverage and RelatedPerson", requiredForPilot: false, access: "optional" },
    { capability: "documents", preferredStandard: "DocumentReference or QIntake document interface", requiredForPilot: false, access: "optional" },
    { capability: "tasks", preferredStandard: "Task or Communication for staff-reviewed refills and referrals", requiredForPilot: true, access: "request" },
    { capability: "webhooks", preferredStandard: "Appointment and patient-update events", requiredForPilot: false, access: "optional" },
  ],
};

export const normalizedEmrOperations = {
  findPatient: "findPatient(identity)",
  listProviders: "listProviders(specialty, location)",
  listSlots: "listSlots(provider, appointmentType, dateRange)",
  createAppointment: "createAppointment(request, idempotencyKey)",
  updatePatient: "updatePatient(patientId, confirmedChanges)",
  submitTask: "submitTask(patientId, requestType, structuredDetails)",
} as const;

