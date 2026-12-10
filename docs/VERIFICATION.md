# Build 0.3 — Verification

Verified 10 December 2026, Australia/Melbourne. Scope: the synthetic development preview, not the production backend.

## Automated checks

`npm test`: **21 passed, 0 failed**.

The 15 workflow tests cover synthetic intake validation, HMR/RMMR fields, clinic and assignment visibility, pending pharmacists, readiness evidence, manual allocation, acceptance/start order, decline and reallocation history, cancellation, stale versions, input immutability, unique IDs, unknown actions and schema rejection.

The 6 persistence tests cover valid round trips, full-workflow saved state, malformed JSON/old formats, missing timestamps, malformed render fields and duplicate IDs.

A review found and corrected two material bugs: cancellation could stamp an already-declined assignment, and a malformed saved case without a creation timestamp could crash sorting. Regression tests cover both. Creation now selects the actual appended case after loading a newer stored snapshot.

`npm run build` completed successfully with Vite. React JSX transformation is explicitly configured. The default production bundle contains the synthetic workflow and does not require a Supabase client connection.

## Browser checks

Using the rendered development UI:

- Created `TEST Workflow Example` as the clinic and observed the generated `PA-1007` record.
- Switched to admin and verified that missing evidence blocked readiness without advancing the record.
- Recorded both test evidence flags, marked ready, and allocated Alex Morgan.
- Switched to Alex and declined with a reason; the referral returned to the admin queue and disappeared from Alex's current assignments.
- Reallocated to Priya Shah, accepted as Priya, started the review and saved a workflow note.
- Reloaded the page and confirmed the same record, status, note, version 8 and all eight successful activity events remained.
- Confirmed pending pharmacist view exposes no referral queue or cases.
- Searched by patient name and filtered by review-in-progress; the expected single record remained.
- Confirmed RMMR selection reveals the required facility field.
- Confirmed Escape closes the referral dialog.
- Inspected dashboard, referral drawer and network screens.

## Responsive checks

Inspected desktop at 1363 CSS pixels and embedded viewport harnesses at 390 and 768 pixels, including the mobile referral form. The harness was temporary and removed before packaging.

A narrow-screen overflow caused by an absolutely positioned accessibility label in the table was corrected by anchoring its containing block. Document scroll width then equalled available client width: desktop 1363/1363, mobile 375/375 and tablet 753/753 (frame scrollbars account for the difference from the nominal iframe width). Wide tables retain their own horizontal scroller.

## Limits

These checks validate the local synthetic workflow and layout. They do not validate real authentication, backend policies, concurrent database transactions, secure document handling, clinical recommendations, report delivery, claim submission, payments, or production clinical use. Clearing browser storage removes the demo records.
