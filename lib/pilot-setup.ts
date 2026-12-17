// Builds what a hosted pilot practice needs: its starting practice profile (from a specialty template),
// the SQL that seeds it into the practice's own D1 database, and the Wrangler environment block.
// Used by scripts/new-pilot.mjs. Creates no Cloudflare resources itself.

import { phoneLink, type Practice } from './demo.ts';
import { defaultPracticeOptions } from './practice-options.ts';
import { PRACTICE_ID_PATTERN, readDeployment } from './deployment.ts';
import { isSpecialtyTemplateId, specialtyTemplates, starterScheduling, type SpecialtyTemplateId, type StarterDoctor } from './specialty-templates.ts';

export type PilotInput = {
  practiceId: string;
  name: string;
  publicOrigin: string;
  template: SpecialtyTemplateId;
  doctors: StarterDoctor[];
  serviceEmrIds?: Record<string, string>;
  frontDeskPhone?: string;
  emrVendor?: 'Athena' | 'TRIARQ';
  carriers?: string[];
  selfPay?: boolean;
  // Off unless the practice asks for the specialty intake questions at launch.
  specialtyQuestions?: boolean;
  // The practice's first supervisor. Production has no sign-up page, so this account is seeded once.
  firstSupervisor?: { name: string; email: string; username: string };
};

export function readPilotInput(raw: unknown): PilotInput {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<PilotInput>;
  if (typeof p.practiceId !== 'string' || !PRACTICE_ID_PATTERN.test(p.practiceId)) throw new Error('practiceId: use 3 to 60 lower-case letters, digits or dashes (for example "lakeside-cardiology").');
  if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 100) throw new Error('name: enter the practice name.');
  let origin: URL;
  try { origin = new URL(String(p.publicOrigin)); } catch { throw new Error('publicOrigin: enter the https address patients will use.'); }
  if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.port) throw new Error('publicOrigin: use an https origin with no path, for example https://lakeside.example.com');
  if (!isSpecialtyTemplateId(p.template)) throw new Error(`template: choose one of ${Object.keys(specialtyTemplates).join(', ')}.`);
  if (!Array.isArray(p.doctors) || !p.doctors.length || p.doctors.some(d => !d || typeof d.name !== 'string' || typeof d.emrId !== 'string')) throw new Error('doctors: list each doctor with a name and EMR provider ID.');
  if (p.frontDeskPhone && !phoneLink(p.frontDeskPhone)) throw new Error('frontDeskPhone: include the area code.');
  if (p.emrVendor !== undefined && p.emrVendor !== 'Athena' && p.emrVendor !== 'TRIARQ') throw new Error('emrVendor: Athena or TRIARQ.');
  if (p.carriers !== undefined && (!Array.isArray(p.carriers) || p.carriers.some(c => typeof c !== 'string'))) throw new Error('carriers: a list of plan names.');
  const known = new Set(specialtyTemplates[p.template].services.map(s => s.key));
  const unknown = Object.keys(p.serviceEmrIds ?? {}).filter(key => !known.has(key));
  if (unknown.length) throw new Error(`serviceEmrIds: unknown service ${unknown.join(', ')}. Use: ${[...known].join(', ')}.`);
  const f = p.firstSupervisor;
  if (f !== undefined && (!f || typeof f.name !== 'string' || !f.name.trim() || f.name.length > 100 || typeof f.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim()) || typeof f.username !== 'string' || !/^[a-z0-9][a-z0-9._-]{2,49}$/.test(f.username.trim().toLowerCase()))) throw new Error('firstSupervisor: give a name, email and a 3 to 50 character username.');
  return { ...p, practiceId: p.practiceId, name: p.name.trim(), publicOrigin: origin.origin, template: p.template, doctors: p.doctors } as PilotInput;
}

export function buildPilotPractice(input: PilotInput, revision = crypto.randomUUID()): { tenantId: string; practice: Practice } {
  const { tenantId } = readDeployment({ PRACTICE_ID: input.practiceId });
  const template = specialtyTemplates[input.template];
  const scheduling = starterScheduling(input.template, input.doctors, input.serviceEmrIds);
  const referralServices = template.services.filter(s => s.referralSuggested).map(s => `tpl-${template.id}-${s.key}`);
  const practice: Practice = {
    revision, name: input.name, emrVendor: input.emrVendor, frontDeskPhone: input.frontDeskPhone?.trim() || '',
    scheduling, carriers: [...new Set((input.carriers ?? []).map(c => c.trim()).filter(Boolean))], selfPay: input.selfPay ?? true,
    referralServices, formsVersion: '1',
    options: { ...defaultPracticeOptions, specialtyTemplate: input.specialtyQuestions ? input.template : '' },
  };
  return { tenantId, practice };
}

const sql = (value: string) => `'${value.replace(/'/g, "''")}'`;
// Inserts the starting profile only if none exists, so re-running never overwrites what staff published.
export function seedSql(tenantId: string, practice: Practice, now = new Date().toISOString()): string {
  return `-- VC Concierge starting profile for ${practice.name}. Safe to re-run: existing settings are kept.\n`
    + `INSERT INTO tenant_state (tenant_id, profile_json, steps_json, published_at, updated_at) VALUES (${sql(tenantId)}, ${sql(JSON.stringify(practice))}, '[]', ${sql(now)}, ${sql(now)}) ON CONFLICT(tenant_id) DO NOTHING;\n`;
}

export const pilotEnvName = (practiceId: string) => `pilot-${practiceId}`;
// One Worker and one D1 database per practice. No workers.dev address: patients use the custom domain only.
export function wranglerEnvBlock(input: PilotInput) {
  const host = new URL(input.publicOrigin).hostname;
  return {
    [pilotEnvName(input.practiceId)]: {
      name: `visitconnect-${input.practiceId}`,
      workers_dev: false,
      preview_urls: false,
      routes: [{ pattern: host, custom_domain: true }],
      vars: { PRACTICE_ID: input.practiceId, PUBLIC_ORIGIN: input.publicOrigin },
      d1_databases: [{ binding: 'DB', database_name: `visitconnect-${input.practiceId}`, database_id: 'PASTE-ID-FROM-wrangler-d1-create', migrations_dir: 'drizzle' }],
    },
  };
}

// Creates the first supervisor only when the practice has no staff accounts yet. The password is a
// one-time temporary password: the supervisor enrolls an authenticator at first sign-in, then changes it.
export function supervisorSql(tenantId: string, s: NonNullable<PilotInput['firstSupervisor']>, passwordHash: string): string {
  const id = `${tenantId}-initial-supervisor`;
  return `-- First supervisor. Applies only while the practice has no staff accounts.\n`
    + `INSERT INTO staff_accounts (id, tenant_id, name, email, username, password_hash, role, status, version) SELECT ${sql(id)}, ${sql(tenantId)}, ${sql(s.name.trim())}, ${sql(s.email.trim().toLowerCase())}, ${sql(s.username.trim().toLowerCase())}, ${sql(passwordHash)}, 'supervisor', 'active', ${sql(crypto.randomUUID())} WHERE NOT EXISTS (SELECT 1 FROM staff_accounts WHERE tenant_id = ${sql(tenantId)}) ON CONFLICT DO NOTHING;\n`;
}
