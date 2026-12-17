# athenahealth sandbox scheduling

VisitConnect can read each doctor's open appointment slots from athenaOne, book the time a patient picks back into athenaOne, and match or create the patient's chart. For now it connects only to athenahealth's **Preview sandbox** (test data). Real practices wait for a Cloudflare BAA.

## 1. Save the credentials (never in the repo or chat)

From the athenahealth Developer Portal, copy the app's client ID and secret. From the repository root:

```
npx wrangler secret put ATHENA_CLIENT_ID --env concierge-demo
npx wrangler secret put ATHENA_CLIENT_SECRET --env concierge-demo
```

For local runs and the helper script, put the same two lines in `.dev.vars` (git ignores it):

```
ATHENA_CLIENT_ID=...
ATHENA_CLIENT_SECRET=...
```

`ATHENA_PRACTICE_ID` defaults to the shared sandbox practice `195900`. `ATHENA_TIME_ZONE` is optional; by default the department's own time zone is read from athenahealth.

## 2. Check the sandbox and pick IDs

```
node scripts/athena-sandbox.mjs check
```

This signs in and prints departments, providers, appointment types and how many open slots each provider has. If a provider has none, create some for demos:

```
node scripts/athena-sandbox.mjs add-slots --department 1 --provider 71 --type 82 --days 10
```

## 3. Map the practice

Each VisitConnect doctor's EMR reference must be an athenahealth `providerid`, and each service's EMR reference an `appointmenttypeid`. These come from the practice import (`scripts/new-pilot.mjs` or a D1 update), not from the Practice setup screen, so staff cannot accidentally point a doctor at someone else's schedule.

## 4. Turn it on in Practice setup

Under *Booking, payments and reviews*:

- **Show each doctor's open times from athenahealth**: on, with the department ID.
- **Book appointments into athenahealth**: on if patients' instant bookings should be written to athenaOne.
- **How patients book**: *Instant booking* to book directly; *Request a time* keeps staff confirmation.

Both athenahealth switches are off by default. Publishing with them on fails until the secrets are set.

## What happens on a booking

1. VisitConnect holds the time so no other patient can take it.
2. It searches athenaOne for the patient by first name, last name and date of birth.
   - One match: books on that chart.
   - No match: creates a chart in the practice's department, then books.
   - More than one: does not book; staff see "needs staff" in the queue.
3. It books the open slot (`PUT /appointments/{id}`) with the appointment type and a note that includes the VisitConnect request ID. A retry that finds the slot already booked for the same patient counts as booked.
4. The staff queue shows the athenahealth appointment ID and patient ID, and whether the chart was existing or new.

If athenahealth is unreachable, patients see the "please call the office" message instead of made-up times.
