# VC Concierge

VC Concierge is BAMS Technology's booking and patient-request app for small practices. Membership (hybrid concierge, full concierge or direct primary care) is a billing setting, not a specialty, so the same app serves a conventional insurance practice too.

Positioning line being tested with pilots: "Give your front desk its time back: every booking and every patient request handled, set up around your specialty." It started from VisitConnect (alexzilberberg-bams/EMR-Solution-1, `main` at 8bc85ae) and is now a separate product with its own repository and its own hosted demo.

Shared fixes from VisitConnect can be brought over with `git format-patch` in EMR-Solution-1 and `git am -p2` here, because VisitConnect keeps the app under `thin/` and this repository keeps it at the root.

## Members keep their direct line

In Practice setup, a membership practice can add a member direct line. Patients see it beside Ask the front desk and Ask your doctor, so the request form is one more way in and never stands between a member and the practice.

## Every request handled

Every patient request (appointment, refill, referral, records, front-desk or doctor question) gets an owner, a due time and a status the patient can see:

- **Due time** by request type (appointments and front-desk questions 24 hours, doctor questions and refills 48, referrals 72, records 120; calendar hours in the demo). See `lib/request-tracking.ts`.
- **Owner:** staff take a request or hand it back to the team. The queue filters by Mine, No owner and Overdue, and shows how long each request has left.
- **Patient status page:** the receipt gives a private link (`/track#<request id>.<token>`, the token is stored only as a hash). It shows Received, Being handled or Done, who is handling it (first name and team), when it's expected and the practice's latest update, in all five languages. Nothing clinical and no staff notes.
- **Lost links:** staff can make a new status link from the request and give it to the patient themselves; the old link stops working.
- **Results:** share of requests closed by their due time, average time to close, open overdue requests, open requests with no owner, and how many times patients checked their status page (questions the front desk didn't have to answer by phone).

Nothing is texted or emailed to the patient, and nothing is written to the EMR.

Concierge is a billing setting, not a specialty: the demo practice's specialty is Internal Medicine and membership is set under Billing (insurance only, hybrid concierge, or membership only for direct primary care). Each membership plan says what its fee covers; for practices that bill insurance, the setup flags plans described as access (24/7 calls, same-day visits), which some payers count as already covered.

## Run locally

From the repository root, run `npm ci`, then `npx wrangler d1 migrations apply bams-thin-local --local`, then `npm run dev`. Use the URL printed by Vite. Open Staff access and create the first supervisor with an email address, username and password on the local demo. The first-account setup is available only in a development build on loopback. Staff can then sign in using either email or username. Supervisors can create or disable regular staff accounts and customize role permissions. Production staff bootstrap and identity-provider integration must be agreed and tested before deployment; the local setup flow is not a production provisioning method.

The demo uses fictional patient data. D1 stores practice configuration, requests, signatures, staff accounts, permission policy and audit events under the separate `vc-concierge-local-demo` tenant (Harborlight Concierge Medicine, a fictional hybrid concierge practice in lib/concierge-demo.ts). Missing storage produces an error rather than a false successful submission. Apply all migrations before starting the server.

## Demo walkthrough

1. Practice setup: edit visibility, new-patient practice eligibility, insurance/self-pay and referral requirements; publish. EMR eligibility and mapping IDs are immutable at the server boundary. Existing-only providers cannot be enabled for new patients.
2. Patient: choose English, Spanish, Portuguese, Russian or Haitian Creole; collect new/existing demographics; choose specialty, scheduling service, eligible doctor, then a future demo time; complete payment/referral details and review/sign the consent form.
3. Submit: server validates the published revision, all eligibility gates, current provider-bound slot, coverage and signed form version. The request and audit event are stored together, with a final transactional revision check. Stable request IDs prevent simultaneous retry duplicates and retrieve an already saved receipt even after configuration changes.
4. Staff queue: search/filter the most recent 100 requests, inspect grouped patient, consent and request details, and mark staff review in progress or completed. Each successful staff status change adds an audit event. Concurrent practice publications use revision checks so one editor cannot overwrite another editor’s newer publication.
5. Existing patient: submit a refill with medication/dose/pharmacy, referral with specialist/contact/reason, or records request with recipient/contact/date range. These route to clinical or records staff.
6. Contact: patients can ask the front desk, or existing patients can choose a visible doctor and send a non-urgent question for the clinical team. Both are saved in the staff queue with an audit event. They are asynchronous requests, not live chat or outbound messages.
7. Each office enters its own front-desk phone in Practice setup and publishes it. The call button is unavailable until a valid number is configured. A persistent page banner links to `tel:911` for medical emergencies, independently of the configured practice number. The emergency guidance follows [MedlinePlus](https://medlineplus.gov/ency/article/001927.htm).
8. Staff access: the supervisor can grant queue viewing, internal notes, status changes, practice publication and results viewing separately. Account and results-setting management remain supervisor privileges.
9. Results: each request submitted by the patient flow receives a server-set `visitconnect` source flag. The Results view counts VisitConnect appointment requests, front-desk and doctor questions, refills, referrals and records requests by period. Earlier requests created in this demo are included. Staff review is distinct from an actual appointment, reply, prescription or release. The optional time and cost comparison uses practice-supplied assumptions and is labeled as an estimate.

## Boundaries

Athena writes are disabled in server code. Availability is generated demo availability, not live EMR inventory. Identity and insurance are collected for staff verification; the interface does not claim a chart match or verified coverage. Typed consent is a demo record, not a production signature vendor integration. No prescriptions, records releases, appointments or outbound messages are executed. Default clinical names and staff configuration are in English; patient navigation, forms, errors and outcomes support all five languages.

Run `npm run test:conversation`, `npm run test:scheduling`, `npm run test:patient-intake`, `npm run test:demo`, `npx tsc --noEmit` and `npm run build` from the repository root. CI validates this application once, then runs `tests/http-smoke.mjs` against a temporary local server and database to verify saved handoffs, concurrent retries and publication conflicts. The smoke script only accepts a loopback `DEMO_TEST_ORIGIN` and creates fictional local fixtures. A successful build or source commit is not a deployment confirmation.

The hosted demo is its own Worker and D1 database (`vc-concierge-demo`). See docs/pilot-hosting.md.

## General patient questionnaires

Appointment requests include three questionnaires in Forms and consent: visit and health history; medications, allergies and family history; and daily habits, emergency contact and accessibility. Every answer accepts none, unsure or prefer not to answer. The patient's typed full-name signature covers the reviewed answers and consent. Editing an answer clears consent and the signature. The server validates questionnaire version and answer limits, saves the answers with the existing signed request and server timestamp, and shows them in the staff handoff. Older requests remain readable. Front-desk, medication, referral and records requests keep their existing forms.

These are general patient-reported demo forms, without diagnostic scoring or a production signature-provider integration. Use fictional patient information.

Staff can use Download signed forms PDF on any saved signed request. This downloads the stored patient details, questionnaire answers, consent and typed signature record for manual attachment to an EMR. PDF downloads require an authenticated staff viewer and are generated from the saved record; they do not attach documents to an EMR automatically. The bundled Noto Sans font supports the application's Latin and Cyrillic text; its license is in lib/fonts/OFL.txt.

## Booking, payments, eligibility and reviews

These practice options close the gaps in the November 2026 competitor feature matrix. Each is set in Practice setup and published with the practice configuration. All are off by default.

- **Instant booking.** In instant mode, the patient's chosen time is booked when they submit. The slot is held in VisitConnect (`booked_slots`), so two patients can't take the same time, and it disappears from availability. Staff still verify identity and coverage. Request mode stays the default.
- **Live EHR scheduling (FHIR R4).** `lib/integrations/fhir-scheduling.ts` reads free `Slot`s and books an `Appointment` using SMART Backend Services. It stays off until `EMR_FHIR_BASE_URL`, `EMR_FHIR_TOKEN_URL`, `EMR_FHIR_CLIENT_ID` and `EMR_FHIR_PRIVATE_KEY` (a private JWK) are set as secrets. Availability then comes from the EHR. Booking writes also need `EMR_BOOKING_WRITES=enabled`. A booking is written only when exactly one chart matches the patient's name and date of birth, and `If-None-Exist` keeps retries from creating duplicates. Anything else is marked "needs staff". Practice provider and service EMR IDs must be mapped to real TRIARQ IDs first.
- **athenahealth scheduling (sandbox).** `lib/integrations/athena-scheduling.ts` reads each doctor's open slots from athenaOne, books the chosen slot, and matches the patient's chart by name and date of birth or creates one (more than one match goes to staff). It talks only to athenahealth's Preview sandbox until a BAA covers real data. It stays off until `ATHENA_CLIENT_ID` and `ATHENA_CLIENT_SECRET` are Worker secrets and a practice administrator turns on *athenahealth scheduling* (with a department ID) in Practice setup; *Book appointments into athenahealth* is a separate switch. See `docs/athenahealth-sandbox.md`.
- **Insurance eligibility.** Staff can check a request's coverage. The demo adapter returns predictable answers: member IDs ending in 0 are inactive, IDs ending in 9 get no answer, and all others are active with a sample copay. Every result is labeled as not from the insurer. A clearinghouse adapter (for example, Availity or pVerify) can implement `EligibilityAdapter` in `lib/practice-options.ts`.
- **Patient payments.** Staff request a copay or balance ($1 to $5,000) on an appointment request. The patient pays from their check-in pass. With `STRIPE_SECRET_KEY` set, payment goes through Stripe Checkout, and `/api/payments/webhook` (signed with `STRIPE_WEBHOOK_SECRET`) marks it paid. Only the amount, a fixed description and VisitConnect's payment ID are sent to Stripe. Without a key, demo mode records the payment without charging a card.
- **Google review requests.** Add the practice's Google review link (https on a Google domain only). After check-in, the patient's pass shows the review link. After check-in or a completed review, staff can open a ready-to-send email or text draft. Nothing is sent automatically.

Results show instant bookings, collected payments and review requests. `tests/options-smoke.mjs` runs these flows against a local server after `tests/http-smoke.mjs`.
