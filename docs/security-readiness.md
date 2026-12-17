# BAMS → TRIARQ security and delivery safeguards

Status: local code review and initial hardening, September 11, 2026. This is not a penetration test, HIPAA certification or verification of a live TRIARQ connection. No TRIARQ connection is configured; EMR writes remain disabled.

## Implemented safeguards
- Server-side intake, eligibility, configuration revision and consent validation.
- Parameterized database queries scoped to the demo practice; request/audit writes use one transaction.
- Duplicate request prevention, conflicting-retry rejection and stored receipt recovery.
- Only fields relevant to the final request are saved. API responses use no-store caching.
- EMR provider mappings cannot be overwritten by practice configuration.
- This increment removes first-visitor administrator provisioning and automatic invitation activation; only pre-provisioned active staff with known roles are accepted in the production path.
- Production identity headers are ignored by default. The BAMS_TRUSTED_IDENTITY_PROXY binding must remain unset until the ingress trust boundary is verified. Setting it to verified is an operator attestation, not cryptographic verification. Before enabling it, demonstrate that the edge authenticates users, strips incoming identity headers, injects trusted identity, and blocks direct-origin access. Otherwise replace this mechanism with verified server sessions or signed identity tokens.
- The loopback development preview still provides fictional-demo staff access. It is not a production authentication test and must never serve real patient data.

## Required before live patient data or EMR writes
| Safeguard | Evidence needed | Owner |
|---|---|---|
| Encrypted connections | HTTPS for public website/backend and approved TRIARQ hosts; valid certificates, modern TLS, no verification bypass, reject HTTP/unauthorized redirect destinations | BAMS + host + TRIARQ |
| Credentials | Server-side secret store, separate sandbox/production credentials, least-privilege vendor scopes, rotation/revocation procedure; no credentials in browser/repo/logs | BAMS + TRIARQ |
| Staff authentication | MFA, explicit provisioning, offboarding, session expiry, verified ingress or signed session validation; spoofed headers and direct-origin access denied | BAMS + practice |
| Authorization | Per-request practice and object checks, role/task-level access, negative cross-practice tests. Team filters are not authorization controls | BAMS |
| Patient identity | Approved verification and chart-linking workflow, ambiguous-match review, duplicate patient handling, caregiver/proxy rules | Practice + BAMS |
| Reliable delivery | Durable outbox, correlation/idempotency keys, EMR acknowledgement/read-back, timeout reconciliation before retries, bounded retries, failure queue and alerts | BAMS + TRIARQ |
| Record accuracy | Approved patient/provider/location/service mapping, existing-only rules and slot conflict tests; only approved fields written | Practice + BAMS |
| Webhook security | If supported: verify signature, timestamp and event ID; reject replay and handle duplicates/out-of-order events | BAMS + TRIARQ |
| Storage | Verify encryption at rest/backups, access/key management, retention/deletion, restoration testing and minimum necessary data | BAMS + host + practice |
| Web/API protection | Enforce session/CSRF controls, rate limits, request-size limits before buffering, validation, security headers and dependency review | BAMS |
| Audit and monitoring | Access and write audit with restricted modification; PHI/secret redaction; delivery-failure and unauthorized-access alerts with named responders | BAMS + practice |
| Operational readiness | Applicable BAAs covering practice/BAMS and relevant subcontractors, risk assessment, incident response, approved hosting services and independent security test | Practice + BAMS |

The current demo has broad staff workflow roles and one fixed demo tenant. Production role-specific visibility, patient authentication, abuse protection, delivery outbox and protected monitoring are not complete. Database audit entries are not yet an independently protected tamper-resistant audit service. Encryption at rest and backup coverage have not been verified for a production service contract.

## Acceptance tests for the first connected pilot
1. Submit a synthetic request and find the correct patient/task/appointment in the TRIARQ sandbox; compare the actual saved fields.
2. Repeat the same request, including simultaneous retries: one EMR object only.
3. Disconnect after TRIARQ accepts a write but before BAMS receives the response: resolve the unknown outcome through read-back before another write.
4. Expire/revoke credentials: stop sending, alert staff and preserve the request for recovery.
5. Send a wrong provider, practice or chart ID: reject without writing or exposing another patient's information.
6. Attempt access as anonymous, invited, disabled and unauthorized staff; spoof identity headers; attempt direct-origin access. All must be denied.
7. Change availability during booking: display conflict and request another slot rather than report success.
8. Replay a webhook: no duplicate processing. Restore a backup and reconcile incomplete jobs.
9. Inspect browser traffic, application logs, alerts and analytics: no secrets or unnecessary patient details.
10. Test with staff against a written acceptance checklist; obtain clinical/workflow approval before enabling a narrowly scoped production write capability.

A browser receipt means BAMS saved the request. It must never mean EMR delivery unless a matching vendor acknowledgement or verified read-back exists. “Sent,” “accepted by TRIARQ,” and “completed by staff” need separate status meanings.

## What Alex needs to arrange
A TRIARQ technical introduction, authorized sandbox/API access, practice security and operational contacts, approved staff list/roles, and applicable BAA/hosting review. Request documented read/write scopes, token setup, event security, rate limits and vendor fees. Do not send credentials or patient records through ordinary email/chat. Continue the September 24 demonstration with fictional data.

## References
- [OWASP Web Service Security](https://cheatsheetseries.owasp.org/cheatsheets/Web_Service_Security_Cheat_Sheet.html): transport protection and service authentication/authorization.
- [HHS Cloud Computing Guidance](https://www.hhs.gov/hipaa/for-professionals/special-topics/health-information-technology/cloud-computing/index.html): BAAs and safeguards; encryption alone is insufficient.

### Request boundary hardening — September 11, 2026
The demo POST endpoint requires an exact matching Origin and rejects conflicting Sec-Fetch-Site metadata. It accepts application/json only, rejects arrays and malformed JSON, and counts streamed UTF-8 bytes against a 40,000-byte limit before database access. An oversized declared length is rejected early; missing or misleading lengths cannot bypass the streamed limit. Tests cover cancellation of oversized streams and real local HTTP rejection.
These controls are not authentication: a non-browser client can forge Origin headers. Production still needs verified identity, rate limits, gateway body/time limits, and the integration safeguards above. No TRIARQ connection or production security verification is claimed.


Scheduled hardening, September 11: request body reading now has a 15-second total deadline. Stalled uploads return 408 before database access and cancel the stream without waiting on an unresponsive sender. Tests also cover UTF-8 characters split across chunks. This application deadline supplements required production gateway timeouts and rate limits.


September 12 consent workflow: editing patient details, request selections, coverage, form version or language clears the current consent and typed signature in the demo UI. The existing submission validation then returns the patient to forms for renewed consent. Withdrawing consent also clears the signature. This is a user-interface safeguard, not verified identity or a cryptographically authenticated electronic-signature system.


September 12 staff workflow: status writes compare the status shown in the staff screen with the stored status in the same database update. Conflicting updates return 409 and request a refresh, while retries already at the requested status are harmless. The request mutation and its audit remain one transaction. Updated September 14: status changes now also compare and increment a server-stored workflow version. This detects intervening status changes even when the current status returns to its earlier value. Legacy demo rows begin at version zero. Internal notes append independently and do not change the status version.


September 13 audit attribution: new staff mutation events retain the resolved staff account ID alongside the display name. Local demo actions use a clearly labeled demo identity; anonymous patient submissions have no account ID and are labeled unverified. These fields come from the server authorization path, not submitted patient fields. Historical events are unchanged. Production identity trust and independently protected audit storage still require verification.


September 14 cached staff data: failed staff refresh clears the loaded queue, audit snapshot, selected record and practice draft. Access-denied responses during saves or paging also clear those views, including non-JSON denial responses. This is client display hygiene after an observed failure; it does not remotely erase already-delivered data or replace server authorization/session expiry. Production revocation testing remains outstanding.



Internal notes are append-only through the demo API with server-assigned account identity/time, duplicate-reference protection and atomic audit. Note text stays in staff request records and is not copied into general audit summaries or patient receipts. Demo limits are50 notes/request and2000 characters/note. Role-based staff access still uses the existing broad manage-requests permission; fine-grained team privacy and retention policy remain production work.


Staff controls now use the same role permission function as the API: accounts without manage-requests cannot use note/status controls, and accounts without publish cannot edit the practice form. The API remains authoritative. Local owner behavior was exercised; production role/revocation behavior still requires testing with real authenticated staff accounts.



Staff screen response ordering: only the newest load/save/page operation may update the screen, report an error, or finish its loading state. Unmount invalidates pending callbacks; this is not cancellation of server mutations or a replacement for server authorization. Returning to the patient view clears the staff queue, audit, selection, practice draft, and unsaved note drafts from component state. Unsaved notes are retained separately per request in component memory only, never browser storage; access-denied responses and failed staff refreshes clear them. A successful save removes only the matching draft version, preserving other requests and later edits. The UI displays the existing 2,000-character / 50-note limits; server enforcement remains authoritative.


Browser connection deadline: client API reads and writes have a 30-second deadline covering response headers and JSON body. Timeout messaging in all five patient languages says the result is unconfirmed and asks users to retry unchanged. The client retains existing request/note keys; it does not automatically resend writes or assume an aborted fetch rolled back a server transaction. Non-JSON 401/403 responses still retain their status so staff snapshots are cleared. Practice publication still uses revision conflicts rather than idempotent receipts: after an uncertain publication, reload and inspect the saved configuration before making another change.


Staff request reload: the selected handoff can be reloaded independently after a conflicting status update, retaining loaded queue pages and unsaved notes. This read requires the same staff view authorization and tenant-scoped lookup as the queue, and refreshes the effective user role. It does not write audit events or patient data. Invalid references return400 and missing records404; the public practice endpoint does not return request details. A refreshed status can move the row outside the active status filter. Production authorization remains unverified; local tests use the demo owner.


Compiled Worker access verification (Sep15): tests/production-access.mjs runs against the built Worker locally, with no trusted-proxy attestation configured. It confirms public practice loading,403 for anonymous staff reads and individual-request reads, no request/audit data in denials, and403 for publish/note/status with forged identity headers. Setting an HTTP header named BAMS_TRUSTED_IDENTITY_PROXY does not set the runtime binding. The script first checks that the development owner bypass is absent and only targets loopback. This test is now a separate CI step after the production build and local D1 setup. It does not validate a real authentication provider, trusted proxy header stripping, direct-origin isolation, active-member roles behind a verified proxy, or a hosted deployment.


Identity-resolution regression coverage: the same helper used by the server is tested for exact runtime proxy attestation, rejection of request-header substitutes, email normalization, malformed encoded names, and active explicit membership. Mocked database tests verify a tenant/email-scoped SELECT and reject missing, invited, disabled, and invalid-role accounts without creating or activating members. All six recognized roles retain their distinct publish/request-management permissions. These are application-level tests with mocked membership storage; verified-proxy production deployment and live provider authentication remain unverified.


## HIPAA hardening — November 23, 2026
Code changes made after a static review against HIPAA Security Rule technical safeguards. This is not a certification and does not replace the administrative items (BAAs, risk analysis, policies, training, incident response) listed above.

- **Two-step sign-in.** Password accounts must also present a TOTP code. A first sign-in enrolls an authenticator (the password alone never creates a session). Codes are single-use. Supervisors can reset another account's authenticator. Seeds are AES-GCM sealed with the `MFA_ENCRYPTION_KEY` binding (32 random bytes, base64); production refuses password sign-in until it is set. Google sign-in relies on 2-Step Verification enforced in Google Workspace.
- **PHI access log.** Opening the request queue or a request, downloading a forms PDF and looking up a check-in pass are written to `phi_access_log` before data is returned; if the write fails the read fails. Supervisors see the latest 100 entries under Staff access. The app never updates or purges the table. Storage-level immutability and a retention period (six years for HIPAA documentation) still need to be set at the host.
- **Idle timeout.** Sessions end after 15 idle minutes (server-enforced, 8 hours absolute) and the browser clears the staff view at the same point. Sessions created before this change are treated as idle once.
- **Minimum necessary.** The `view-clinical` permission gates health questionnaires, requested medications, clinician messages and the signed forms PDF. Supervisors always have it; regular staff have it by default (so front desks can attach signed forms to the EMR) and a supervisor can withdraw it in Role permissions to restrict a practice's staff further.
- **Abuse limits.** Anonymous submit and availability calls are limited per Cloudflare client address and submit is capped overall. Sign-in limits are per address, per account from one address, and a high per-account ceiling, so one attacker cannot lock out every user. Address limits rely on `cf-connecting-ip`, which is trustworthy only when the origin is reachable solely through Cloudflare. A Cloudflare WAF rate rule and Turnstile on public forms are still recommended.
- **Headers and logging.** HSTS, nosniff, frame denial, no-referrer, a camera-only permissions policy and a report-only Content-Security-Policy are sent on every response (`next.config.mjs`, `public/_headers`). Convert the CSP to enforcing after checking the browser console on the patient, staff and check-in pages. Errors are logged as redacted one-line JSON with no record contents.
- **Configuration.** `PUBLIC_ORIGIN` sets the site's https origin for Google sign-in (default: the prototype host). CI audits production dependencies for critical findings, scans for committed secrets, and Dependabot is enabled. Five high/moderate advisories remain in build-time or bundled dependencies (next, postcss, sharp, fast-uri, source-map-js) pending a Next 16 upgrade.

Required runtime bindings for a hosted deployment: `MFA_ENCRYPTION_KEY`, `PUBLIC_ORIGIN`, plus the existing `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`.
