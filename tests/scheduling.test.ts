import test from "node:test";
import assert from "node:assert/strict";
import { defaultSchedulingConfig, getEligibleDoctors, getEstablishedDoctor, normalizeSchedulingConfig } from "../lib/scheduling.ts";

test("new patients only see providers allowed by practice and EMR", () => {
  const doctors = getEligibleDoctors(defaultSchedulingConfig, "new", "spec-ortho", "svc-ortho-consult");
  assert.deepEqual(doctors.map((doctor) => doctor.id), ["prov-411"]);
});

test("existing patients may see supported existing-only providers", () => {
  const doctors = getEligibleDoctors(defaultSchedulingConfig, "existing", "spec-ortho", "svc-ortho-consult");
  assert.deepEqual(doctors.map((doctor) => doctor.id), ["prov-407", "prov-411"]);
});

test("EMR existing-only restriction overrides an invalid practice setting", () => {
  const invalid = {
    ...defaultSchedulingConfig,
    doctors: defaultSchedulingConfig.doctors.map((doctor) => doctor.id === "prov-407" ? { ...doctor, practiceNewPatients: true as const } : doctor),
  };
  const normalized = normalizeSchedulingConfig(invalid);
  const restricted = normalized.doctors.find((doctor) => doctor.id === "prov-407");
  assert.equal(restricted?.practiceNewPatients, false);
  assert.equal(getEligibleDoctors(normalized, "new", "spec-ortho", "svc-ortho-consult").some((doctor) => doctor.id === "prov-407"), false);
});

test("doctor must support both selected specialty and service", () => {
  const doctors = getEligibleDoctors(defaultSchedulingConfig, "existing", "spec-cardio", "svc-cardio-consult");
  assert.deepEqual(doctors.map((doctor) => doctor.id), ["prov-204"]);
});

test("recovered primary-care established provider remains addressable", () => {
  const established = getEstablishedDoctor(defaultSchedulingConfig, "prov-101");
  assert.equal(established?.name, "Dr. Elena Morales");
  assert.deepEqual(getEligibleDoctors(defaultSchedulingConfig, "existing", "spec-primary-care", "svc-primary-followup").map((doctor) => doctor.id), ["prov-101"]);
});

