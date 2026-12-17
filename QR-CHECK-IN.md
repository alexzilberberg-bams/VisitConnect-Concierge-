# QR check-in demo

In the staff queue, select a scheduling request. Confirm the appointment date and attest that required forms have been reviewed, then issue a pass. Current consent and a matching signature are required. Save its QR PNG or open a manual email draft. Reissuing invalidates the old QR; revocation is immediate. Raw tokens are returned only when issued and are not stored in the database.

At `/check-in`, authenticated staff can scan with a camera, upload a QR image, or paste scanner output. A scan displays identity and appointment information for review. Only the separate Confirm arrival action records arrival. Concurrent/repeated scans cannot create duplicate arrivals. Check-in opens 12 hours before and expires 12 hours after the appointment. Appointment dates use the staff device's local timezone.

The `/pass#token` mobile screen shows a QR and appointment time without patient identity. The random token carries no patient information and is stored only as a SHA-256 hash. Tokens are submitted in request bodies; application responses use no-store. A changed published forms version invalidates existing passes. Staff operations require the existing view/change-status permissions and same-origin JSON requests. Issuance, revocation, and arrival produce audit entries.

This is fictional-data demonstration software. Staff confirmation is not an EMR booking, arrival does not update an EMR, and external forms are not synchronized. The site remains owner-private, so recipients need authorized site access to open a mobile link. Saved QR images work offline. Email opens a draft for a human to send; there is no automatic email or SMS service configured. Production delivery, patient access, office timezone policy, and EMR synchronization require separate integration.

Validation: `npm run test:demo`, `npx tsc --noEmit`, `npm run build`, and local `tests/http-smoke.mjs` (which runs QR authorization, token replacement/revocation, response privacy, concurrent arrival, and replay checks).
