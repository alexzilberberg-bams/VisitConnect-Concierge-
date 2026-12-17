export type IntegrationCapability = { operation: string; method: "GET" | "POST" | "PUT"; mode: "available" | "configured-mock" | "guarded" };
export type IntegrationAdapterDescriptor = { id: string; name: string; environment: string; configured: boolean; capabilities: IntegrationCapability[] };

export const athenaAdapter: IntegrationAdapterDescriptor = {
  id: "athena-preview",
  name: "Athenahealth Preview",
  environment: "Preview · Practice 195900",
  configured: false,
  capabilities: [
    { operation: "/departments · /providers", method: "GET", mode: "available" },
    { operation: "/appointmenttypes · /openappointments", method: "GET", mode: "available" },
    { operation: "/patients", method: "POST", mode: "guarded" },
    { operation: "/appointments/{id}", method: "PUT", mode: "guarded" },
  ],
};

export const eligibilityAdapter: IntegrationAdapterDescriptor = {
  id: "eligibility-contracts",
  name: "Eligibility contract router",
  environment: "Practice-configured payer mapping",
  configured: true,
  capabilities: [{ operation: "/eligibility/check", method: "POST", mode: "configured-mock" }],
};

