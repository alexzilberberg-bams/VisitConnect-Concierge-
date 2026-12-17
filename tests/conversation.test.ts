import assert from "node:assert/strict";
import test from "node:test";
import { analyzeConversation, detectConversationLanguage } from "../lib/conversation.ts";
import { TRIARQ_CAPABILITY_CONTRACT } from "../lib/emr-adapters.ts";

const payers = ["Aetna", "Blue Cross Blue Shield", "Cigna", "UnitedHealthcare"];
const providers = ["Dr. Elena Morales", "Dr. Marcus Chen", "Dr. Priya Shah"];

test("new sick patient defaults to a new-patient visit and preserves urgency", () => {
  const result = analyzeConversation("I am a new patient and need a sick visit today", "English", payers, providers);
  assert.equal(result.patientKind, "new");
  assert.equal(result.visitType, "New patient visit");
  assert.equal(result.urgent, true);
});

test("extracts an insurer from natural language", () => {
  const result = analyzeConversation("My insurance is Aetna", "English", payers, providers);
  assert.equal(result.insuranceProvider, "Aetna");
});

test("routes a Russian refill request and extracts medication", () => {
  const result = analyzeConversation("Мне нужно продлить рецепт на Липитор", "Русский", payers, providers);
  assert.equal(result.intent, "refill");
  assert.equal(result.medicationName, "Липитор");
});

test("Cyrillic input switches the conversation to Russian", () => {
  assert.equal(detectConversationLanguage("Мне нужна запись к врачу", "English"), "Русский");
  assert.equal(detectConversationLanguage("I need an appointment", "English"), "English");
});

test("recognizes patient correction requests", () => {
  const result = analyzeConversation("That phone number is wrong", "English", payers, providers);
  assert.equal(result.correctionTarget, "phone");
});

test("emergency language always activates the deterministic stop", () => {
  const result = analyzeConversation("I have chest pain and cannot breathe", "English", payers, providers);
  assert.equal(result.emergency, true);
  assert.equal(result.urgent, true);
});

test("TRIARQ contract requests every pilot-critical capability", () => {
  const required = TRIARQ_CAPABILITY_CONTRACT.capabilities.filter((item) => item.requiredForPilot);
  assert.deepEqual(required.map((item) => item.capability), ["patient-search", "provider-directory", "locations", "appointment-types", "slot-search", "appointment-write", "tasks"]);
  assert.ok(required.every((item) => item.access === "request"));
});

