# Pilot hosting

How to put one pilot practice on its own hosted, secured VisitConnect. Nothing here has been created in Cloudflare yet: the steps that create a resource or make something public are marked **(needs approval)**.

## Design

- **One practice per deployment.** Each pilot practice gets its own Worker (`visitconnect-<practice-id>`) and its own D1 database (`visitconnect-<practice-id>`). No patient data is shared between practices, and a fault or bad publish affects one practice only.
- **Selected by `PRACTICE_ID`.** The Wrangler environment `pilot-<practice-id>` sets `PRACTICE_ID` and `PUBLIC_ORIGIN`. Without `PRACTICE_ID` the app is the local demo, exactly as before.
- **Pilot mode differs from the demo:**
  - It never falls back to the Back on Rhythm demo practice. Until the practice is seeded, pages say setup is incomplete.
  - It never offers generated demo appointment times. Until EMR scheduling is connected, patients are told to call the office to book, and instant booking cannot be turned on. Other requests (refills, questions, records) work.
  - Patient pages show the practice's own name with no demo labels or "use fictional details" notes.
- **Custom domain only.** `workers_dev` and preview URLs are off, so the only address is the practice's domain (for example `book.lakesidecardiology.com`).
- **Starting profile from a specialty template** (see `docs/specialty-setup.md`), seeded once. Re-running the seed never overwrites what staff later publish.
- **First supervisor seeded once** with a temporary password. Production has no sign-up page. The supervisor sets up an authenticator app at first sign-in (MFA is required) and then changes the password.

## Hosted demo with fictional data

A showcase deployment (for example `vc-concierge-demo`) is a pilot deployment for a made-up practice with one extra var, `DEMO_TIMES: "fictional-only"`. It offers generated example appointment times and shows a "use fictional details only" note to patients. Never set it for a real practice: a real practice shows EMR times only and, until scheduling is connected, tells patients to call the office.

## Before real patient data (go-live gates)

1. **BAAs.** Signed BAA between BAMS and the practice, and a BAA covering the hosting provider. Confirm with Cloudflare which plan and products (Workers, D1, Workers Logs) their BAA covers for this account before any PHI is stored. If it is not available, the pilot stays on fictional data.
2. **EMR scheduling connected** for the practice (FHIR credentials and appointment-type mapping), so patients see real open times.
3. **Risk assessment and incident contact** recorded for the practice (see `docs/security-readiness.md`).
4. **Practice sign-off** on services, doctors, new-patient rules, insurance plans and referral rules.
5. **End-to-end test** with a fictional patient on the hosted address: request, staff queue, check-in pass, forms PDF.
6. **Copy review.** Some staff-side hints still mention TRIARQ or demo examples, and appointment times show in America/New_York. Confirm these fit the practice, or file follow-ups.

## Steps

From the repository root:

1. Copy `deploy/pilot.example.json` to `deploy/pilots/<practice-id>.json` and fill it in. Files in `deploy/pilots/` are not committed.
2. Run the generator. It validates the file, writes `seed.sql` (and `supervisor.sql`), prints the Wrangler block and prints the supervisor's temporary password once:
   ```
   node --experimental-strip-types scripts/new-pilot.mjs deploy/pilots/<practice-id>.json
   ```
3. Paste the printed block into `"env"` in `wrangler.jsonc` (create `"env": {}` at the top level the first time).
4. **(needs approval)** Create the database and paste its ID into the block:
   ```
   npx wrangler d1 create visitconnect-<practice-id>
   ```
5. **(needs approval)** Apply migrations and seed:
   ```
   npx wrangler d1 migrations apply visitconnect-<practice-id> --remote --env pilot-<practice-id>
   npx wrangler d1 execute visitconnect-<practice-id> --remote --env pilot-<practice-id> --file deploy/pilots/<practice-id>/seed.sql
   npx wrangler d1 execute visitconnect-<practice-id> --remote --env pilot-<practice-id> --file deploy/pilots/<practice-id>/supervisor.sql
   ```
6. Set secrets with `npx wrangler secret put <NAME> --env pilot-<practice-id>`. Never put these in `vars`:
   - `MFA_ENCRYPTION_KEY` (32 random bytes, base64): seals authenticator seeds at rest. Required.
   - `EMR_FHIR_BASE_URL`, `EMR_FHIR_TOKEN_URL`, `EMR_FHIR_CLIENT_ID`, `EMR_FHIR_PRIVATE_KEY`, `EMR_FHIR_SCOPES`: EMR scheduling. `EMR_BOOKING_WRITES` only when the practice approves EMR booking writes.
   - `ATHENA_CLIENT_ID`, `ATHENA_CLIENT_SECRET` (and `ATHENA_PRACTICE_ID` if not the shared sandbox practice 195900): athenahealth sandbox scheduling. See `docs/athenahealth-sandbox.md`.
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: only if staff use Google sign-in.
   - `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`: only if patient payments are turned on.
7. **(needs approval)** Build for the practice's environment and deploy. The custom domain must be on a zone in the same Cloudflare account:
   ```
   CLOUDFLARE_ENV=pilot-<practice-id> npm run build && npx wrangler deploy
   ```
   With the Cloudflare Vite plugin the environment is chosen at build time; `wrangler deploy` uses the generated config for that environment.
8. Sign in as the first supervisor, enroll the authenticator, change the password, add staff under Staff access, review Practice setup and publish.

## Recommended hardening

- Cloudflare WAF rate-limit rule and Turnstile on the public request form (abuse limits in the app are per client address).
- Optional: Cloudflare Access in front of staff sign-in for practices that want SSO on top of app MFA.
- Keep Workers Logs on: app logs carry no patient data (`lib/server/log.ts`).
- D1 Time Travel gives point-in-time restore; note the retention window in the practice's backup plan.

## Updating a pilot

Rebuild and deploy with the same `CLOUDFLARE_ENV`. Run `wrangler d1 migrations apply ... --remote --env pilot-<practice-id>` first when a release adds migrations. Practice settings live in the database and are not touched by a deploy.

## Hosted demo: deployed by Cloudflare from GitHub

The fictional hosted demo (worker `vc-concierge-demo`, env `concierge-demo` in `wrangler.jsonc`) deploys itself through Cloudflare Workers Builds whenever `main` changes. Nothing needs to run from a PC.

Settings on the worker (Workers & Pages → vc-concierge-demo → Settings → Build):

- Git repository: `alexzilberberg-bams/VisitConnect-Concierge-`, production branch `main`
- Root directory: (repository root, leave blank)
- Build command: `npm ci && npm run build`
- Deploy command: `npx wrangler deploy`
- Build variable: `CLOUDFLARE_ENV` = `concierge-demo` (the build bakes the target worker in, so this must be set at build time; `--env` on the deploy command is too late)
- Non-production branch builds: off

Secrets stay on the worker (Settings → Variables and Secrets, type Secret): `MFA_ENCRYPTION_KEY`, `ATHENA_CLIENT_ID`, `ATHENA_CLIENT_SECRET`. A database migration still has to be applied by hand with `npx wrangler d1 migrations apply vc-concierge-demo --env concierge-demo --remote` before merging a PR that adds one.
