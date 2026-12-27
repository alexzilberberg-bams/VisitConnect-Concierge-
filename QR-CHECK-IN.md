# QR check-in demo

In the staff queue, select a scheduling request. Confirm the appointment date and attest that required forms have been reviewed, then issue a pass. Current consent and a matching signature are required. Save its QR PNG or open a manual email draft. Reissuing invalidates the old QR; revocation is immediate. Raw tokens are returned only when issued and are not stored in the database.

At `/check-in`, authenticated staff can scan with a camera, upload a QR image, or paste scanner output. A scan displays identity and appointment information for review. Only the separate Confirm arrival action records arrival. Concurrent/repeated scans cannot create duplicate arrivals. Check-in opens 12 hours before and expires 12 hours after the appointment. Appointment dates use the staff device's local timezone.

The `/pass#token` mobile screen shows a QR and appointment time without patient identity. The random token carries no patient information and is stored only as a SHA-256 hash. Tokens are submitted in request bodies; application responses use no-store. A changed published forms version invalidates existing passes. Staff operations require the existing view/change-status permissions and same-origin JSON requests. Issuance, revocation, and arrival produce audit entries.

This is fictional-data demonstration software. Staff confirmation is not an EMR booking, arrival does not update an EMR, and external forms are not synchronized. The site remains owner-private, so recipients need authorized site access to open a mobile link. Saved QR images work offline. Email opens a draft for a human to send; there is no automatic email or SMS service configured. Production delivery, patient access, office timezone policy, and EMR synchronization require separate integration.

If the practice turns on check-in before the QR code (off by default), the patient confirms their details from a check-in link at `/verify` and that issues the pass. See "Check-in before the QR code" in `README.md`.

Validation: `npm run test:demo`, `npx tsc --noEmit`, `npm run build`, and local `tests/http-smoke.mjs` (which runs QR authorization, token replacement/revocation, response privacy, concurrent arrival, and replay checks).

## Telehealth and house calls

Each service has a "Where the visit happens" setting in Practice setup: in person (default), telehealth or house call. Services saved before the setting existed are read from their name ("telehealth", "video" or "virtual" means telehealth; "house call" or "home visit" means house call).

- **In person**: unchanged. The pass shows a QR code and the front desk scans it.
- **Telehealth**: the pass has no QR. It shows the practice's video link (Practice setup → Video visit link: Zoom, Doxy.me or the EHR's room, https only) and an "I'm ready" button from 30 minutes before the visit. Tapping it checks the patient in. Staff can also press "Start video visit" on the request.
- **House call**: staff enter the visit address when they issue the pass. On the request, the clinician presses "On my way" with a travel time, then "Arrived at the home". The patient's pass shows the address, "on the way, about N minutes", and arrival.

Arrival is saved in VC Concierge only (no EHR write), as for in-person check-in. Travel-time routing between visits is not built: the clinician enters an estimate.
