# Specialty starter setup

A repeatable onboarding offer: start a new practice from its specialty's template, then adjust it with the practice. Templates live in `lib/specialty-templates.ts`. Available now: concierge medicine (membership primary care, the VC Concierge default), primary care, cardiology, dermatology, gastroenterology (GI), dental and veterinary.

## What a template gives the practice

- **Specialty questions** added to the patient questionnaire for appointment requests (all five patient languages). Turned on in Practice setup → Specialty starter setup. Off by default.
- **Suggested services**, matched by name to the services already mapped from the practice's EMR. Unmatched ones are listed so setup can add the appointment type in the EMR mapping.
- **Suggested referral rules** (for example, cardiology and GI consultations), applied with one button and editable per service.
- **A setup checklist** of what the practice must provide, with a typical setup time.
- For a brand-new practice, `starterScheduling()` builds the specialty, services and doctors from the template. Services without an EMR appointment-type ID stay hidden until mapped.

Booking hours are not part of a template. They come from each doctor's schedule in the linked EMR, which depends on supported EMR access.

## Setup steps (per practice)

| Step | Who | Time |
| --- | --- | --- |
| 1. Collect the items in the template's checklist | Practice office manager | 30 minutes |
| 2. Create the practice from the template and map EMR provider and appointment-type IDs | BAMS | 1 to 2 hours |
| 3. Review services, names, referral rules and new-patient settings with the practice | BAMS + practice | 30 minutes |
| 4. Turn on the specialty questions and publish | Practice admin | 5 minutes |
| 5. Test booking end to end with a fictional patient | BAMS + practice | 30 minutes |

Typical total per template: primary care and dermatology 2 to 3 hours; concierge, cardiology and GI 3 to 4 hours (more visit types, referral rules or membership setup).

## What the practice provides

- Doctor list with each doctor's EMR provider ID and whether they take new patients
- EMR appointment-type ID for each service patients should book
- Accepted insurance plans and whether self-pay is offered
- Which visit types need a referral
- Front-desk phone number and after-hours instructions
- Specialty extras: membership tiers and fees, the attorney-reviewed membership agreement, after-hours protocol, telehealth link and house-call area (concierge); device-clinic rules (cardiology), self-pay services and photo instructions (dermatology), procedure prep instructions (GI)

## Notes

- Questions are patient-reported only: no diagnostic scoring or treatment advice.
- Non-English question text is a working translation; have a native speaker review it before a pilot in that language.
- Adding a specialty: add an entry to `specialtyTemplates` with services, questions in all five languages, and its checklist. Tests in `tests/specialty-templates.test.ts` check completeness.
