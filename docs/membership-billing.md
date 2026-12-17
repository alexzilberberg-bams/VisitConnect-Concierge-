# Recurring membership billing

VC Concierge can bill membership fees itself for practices that don't already use a billing tool (change list item 6, fallback path). Practices that use Hint Health or similar keep billing there; see `lib/membership-adapters.ts` for reading status from those systems.

## Setup

Practice setup → Billing (hybrid or membership only) → **Membership plans**: up to six plans, each with a monthly and/or yearly price. The Harborlight demo has Individual ($200/mo, $2,000/yr), Couple ($350/$3,500) and Family ($450/$4,500). These are sample prices.

## Starting a membership

- From a request: people who said they want to join get a **Start membership** form under Membership on the request.
- From the **Memberships** tab: type the member's name, date of birth and phone.

## Two modes

| | Demo (no `STRIPE_SECRET_KEY`) | Stripe (`STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` set) |
|---|---|---|
| First payment | Taken at once, no card charged | Patient taps **Start membership** on their check-in pass → Stripe Checkout (subscription) |
| Renewals | Billed by VC Concierge when the period ends. There is no scheduler in the Worker yet, so renewals run when staff open Memberships or press **Run renewals now** | Stripe bills each period; the webhook updates status |
| Failed payment | Phone numbers ending in 9 fail, to demo past-due handling | `invoice.payment_failed` → past due |

Rules (both modes): a failed payment makes the membership **past due** and it is retried daily. After 3 failures, or 14 days after the period ended, it **lapses**. Cancelling a paid membership keeps it active to the end of the paid period; an unpaid one ends at once.

Only the plan name, price and VC Concierge's own IDs go to Stripe. No name, date of birth, contact details or clinical information.

## To go live with Stripe (needs Alex)

1. Stripe account for the practice (test mode first). Add `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` as Worker secrets.
2. In Stripe, add a webhook to `https://<host>/api/payments/webhook` with events `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`.
3. A daily Cron Trigger for demo-mode renewals is not set up (Stripe mode doesn't need it).
4. Real patient data waits on the Cloudflare BAA.

## Membership status check (staff "Check membership")

Asks, in order, and uses the first that knows the person (`lib/membership-adapters.ts`):

1. **Hint Health**, only when the `HINT_API_KEY` Worker secret is set (sandbox `https://api.sandbox.hint.com` unless `HINT_API_BASE` is `https://api.hint.com`). Read-only: patient search by first name, then last name and date of birth must match. Hint statuses map as active → active, unpaid → past due, pending/unconfirmed → waiting for first payment, inactive/archived → ended. **Not yet tested against a real Hint sandbox**: the patient field names come from Hint's public docs and must be confirmed with a practice's sandbox key.
2. **VC Concierge membership billing**: people billed here, matched by phone, name and date of birth.
3. **Demo answer** by the last digit of the phone (labelled "Not from your billing system").

If Hint fails or times out, the check says so ("did not answer") rather than falling back silently.
