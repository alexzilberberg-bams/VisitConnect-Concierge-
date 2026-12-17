import test from "node:test";
import assert from "node:assert/strict";
import { defaultSchedulingConfig } from "../lib/scheduling.ts";
import { validatePatientIntake } from "../lib/patient-intake.ts";

const validNewPatient = {
  language: "English",
  patientKind: "new" as const,
  fullName: "Alex Morgan",
  dob: "1985-04-12",
  phone: "555-555-0101",
  email: "alex@example.com",
  specialtyId: "spec-ortho",
  serviceId: "svc-ortho-consult",
  doctorId: "prov-411",
  slotId: "slot-1",
  slotLabel: "Thu, Sep 10 · 9:30 AM",
  insuranceMode: "insurance" as const,
  carrier: "Aetna",
  memberId: "ABC123",
  formsReviewed: true,
  signatureRecorded: true,
};

test("complete new-patient intake is ready for guarded confirmation", () => {
  const result = validatePatientIntake(defaultSchedulingConfig, validNewPatient);
  assert.equal(result.ok, true);
  assert.equal(result.normalized?.patientKind, "new");
  assert.equal(result.normalized?.onboardingComplete, true);
});

test("new patient cannot select an EMR existing-only doctor", () => {
  const result = validatePatientIntake(defaultSchedulingConfig, { ...validNewPatient, doctorId: "prov-407" });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes("not eligible")));
});

test("new patient requires email and completed onboarding", () => {
  const result = validatePatientIntake(defaultSchedulingConfig, { ...validNewPatient, email: "", formsReviewed: false, signatureRecorded: false });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes("email")));
  assert.ok(result.errors.some((error) => error.includes("onboarding")));
});

test("insurance workflow requires carrier and member ID", () => {
  const result = validatePatientIntake(defaultSchedulingConfig, { ...validNewPatient, carrier: "", memberId: "" });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes("carrier")));
  assert.ok(result.errors.some((error) => error.includes("member ID")));
});

test("existing patient may use an EMR existing-only doctor without new-patient onboarding", () => {
  const result = validatePatientIntake(defaultSchedulingConfig, {
    ...validNewPatient,
    patientKind: "existing",
    fullName: "Morgan",
    email: "",
    doctorId: "prov-407",
    formsReviewed: false,
    signatureRecorded: false,
    insuranceMode: "self-pay",
    carrier: "",
    memberId: "",
  });
  assert.equal(result.ok, true);
  assert.equal(result.normalized?.onboardingComplete, true);
});

