// Prepares a pilot practice: writes its seed SQL and prints the Wrangler environment block and next steps.
// Creates nothing in Cloudflare. Usage (from the repository root):
//   node --experimental-strip-types scripts/new-pilot.mjs deploy/pilots/<practice-id>.json
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildPilotPractice, pilotEnvName, readPilotInput, seedSql, supervisorSql, wranglerEnvBlock } from '../lib/pilot-setup.ts';
import { hashPassword, newToken } from '../lib/passwords.ts';

const file = process.argv[2];
if (!file) { console.error('Usage: node --experimental-strip-types scripts/new-pilot.mjs <pilot.json>'); process.exit(1); }
let input;
try { input = readPilotInput(JSON.parse(readFileSync(file, 'utf8'))); } catch (e) { console.error(`Check ${file}: ${e.message}`); process.exit(1); }
const { tenantId, practice } = buildPilotPractice(input);
const out = join(dirname(file), input.practiceId);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'seed.sql'), seedSql(tenantId, practice));
// The temporary password is shown once here and never written to disk.
const tempPassword = input.firstSupervisor ? newToken().slice(0, 24) : '';
if (input.firstSupervisor) writeFileSync(join(out, 'supervisor.sql'), supervisorSql(tenantId, input.firstSupervisor, hashPassword(tempPassword)));
const env = pilotEnvName(input.practiceId), db = `visitconnect-${input.practiceId}`;
const unmapped = practice.scheduling.specialties.flatMap(s => s.services).filter(s => s.emrId.startsWith('UNMAPPED-')).map(s => s.name);
console.log(`Prepared ${practice.name} (${tenantId}). Seed written to ${join(out, 'seed.sql')}.

1. Add this block inside "env" in wrangler.jsonc:
${JSON.stringify(wranglerEnvBlock(input), null, 2).slice(2, -2)}

2. Create the database and paste its ID into the block (needs approval: creates a Cloudflare resource):
   npx wrangler d1 create ${db}
3. Apply migrations and seed:
   npx wrangler d1 migrations apply ${db} --remote --env ${env}
   npx wrangler d1 execute ${db} --remote --env ${env} --file ${join(out, 'seed.sql')}${input.firstSupervisor ? `
   npx wrangler d1 execute ${db} --remote --env ${env} --file ${join(out, 'supervisor.sql')}

   First supervisor: ${input.firstSupervisor.username}. Temporary password (shown only now, share it privately):
   ${tempPassword}
   They set up an authenticator app at first sign-in, then change the password under Staff access.` : ''}
4. Set secrets (never in vars):
   npx wrangler secret put MFA_ENCRYPTION_KEY --env ${env}
   npx wrangler secret put GOOGLE_CLIENT_ID --env ${env}      # if Google sign-in is used
   npx wrangler secret put GOOGLE_CLIENT_SECRET --env ${env}
   plus the EMR scheduling secrets (see docs/pilot-hosting.md)
5. Build and deploy (needs approval: public deployment):
   CLOUDFLARE_ENV=${env} npm run build && npx wrangler deploy
${unmapped.length ? `\nServices hidden until mapped to an EMR appointment type: ${unmapped.join(', ')}.` : ''}`);
