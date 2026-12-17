import { env } from "cloudflare:workers";

import { can, type StaffRole } from '../access-policy';
import { readDeployment } from '../deployment';
import { conciergeDemoPractice } from '../concierge-demo';
import type { Practice } from '../demo';
import { identityFromRequest, findActiveStaff, type StaffMember } from '../staff-identity';
export { can };
export type { StaffRole };
export type TeamMemberRecord = StaffMember;

type D1PreparedStatementLike = {
  bind: (...values: unknown[]) => D1PreparedStatementLike;
  first: <T = Record<string, unknown>>() => Promise<T | null>;
  all: <T = Record<string, unknown>>() => Promise<{ results: T[] }>;
  run: () => Promise<unknown>;
};

export type D1DatabaseLike = {
  prepare: (query: string) => D1PreparedStatementLike;
  batch: (statements: D1PreparedStatementLike[]) => Promise<unknown[]>;
};

export const DEPLOYMENT = readDeployment(env as unknown as Record<string, unknown>);
export const TENANT_ID = DEPLOYMENT.tenantId;

// The demo practice is used until a practice is published, in the local demo only.
// A pilot deployment must be seeded (scripts/new-pilot.mjs) and otherwise reports that setup is incomplete.
export function practiceOrFallback(profileJson: string | null | undefined): Practice | null {
  if (profileJson) return JSON.parse(profileJson);
  return DEPLOYMENT.mode === 'demo' ? structuredClone(conciergeDemoPractice) : null;
}
export const PRACTICE_NOT_SEEDED = 'This practice has not been set up yet. Please call the office.';

export function getDatabase() {
  return (env as unknown as { DB?: D1DatabaseLike }).DB ?? null;
}

export function getRuntimeBindings() {
  return env as unknown as Record<string, unknown>;
}

export function getIdentity(request: Request) {
  return identityFromRequest(request, getRuntimeBindings().BAMS_TRUSTED_IDENTITY_PROXY);
}

export async function resolveCurrentUser(db: D1DatabaseLike, request: Request) {
  const identity = getIdentity(request);
  const member = await findActiveStaff(db, TENANT_ID, identity);
  if (member) return member;
  return { id: "workspace-viewer", tenantId: TENANT_ID, name: identity.name, email: identity.email, role: "viewer" as const, status: "active" as const, createdAt: "", updatedAt: "" };
}

