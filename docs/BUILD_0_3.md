# Pharmassist — Build 0.3

## Purpose

Connect referral intake, administrator allocation and pharmacist acceptance into one working development workflow. This build uses synthetic records and browser-local persistence so the workflow can be reviewed before a production backend is connected.

## Source baseline

- Repository: `tayyabarslanmustafa-code/hmr-connect`, branch `main`.
- Baseline commit: `886818074c4e31882c478c59dd8a99d8f0f0e80f`.
- Existing foundation: React/Vite frontend, Supabase client and development dashboard.
- Recovered requirements: `Pharmassist_System_Master_Specification_LARGER.pdf` and `Pharmassist_UI_Requirements_Plan.pdf`.
- Reviewed historical scaffold: `Pharmassist_Development_Build_0.2.zip`.

The historical Build 0.2 ZIP was a separate Next.js/Prisma scaffold. Its referral form displayed a hardcoded success result without saving a referral, document or audit event; allocation and acceptance buttons were inactive. Build 0.3 carries forward its intended workflow and design direction, using the existing React repository as the implementation base.

## Workflow contract

1. The doctor preview creates a referral with validated patient essentials, service type and consent confirmation.
2. The administrator reviews the same record, requests information where needed, or marks it ready for allocation.
3. The administrator allocates it to an approved pharmacist. Pending pharmacists cannot be selected.
4. The assigned pharmacist accepts or declines. A declined assignment returns the referral to the allocation workflow with its history preserved.
5. Acceptance enables the pharmacist to start the review.
6. Each mutation records an audit entry. Search, filters and dashboard counters derive from the current records.
7. Versioned local persistence preserves the demo state across reloads in the same browser.

Manual administrator allocation remains the governing product decision. A pharmacist shortlist must not silently allocate a referral.

## Preview boundaries

The role selector is a visible simulation of doctor, administrator and pharmacist perspectives. It is not authentication or secure role-based access control. Anyone with access to the preview can switch roles and inspect browser-held data.

Records are saved locally in the current browser, not in a verified shared backend. There is no cross-device or multi-user synchronisation, production backup or access enforcement. Use invented test details only.

This increment does not upload clinical documents, send reports or messages, submit claims, process payments, generate clinical recommendations, or connect to live patient records. Consent confirmation is a workflow field; production evidence handling remains in the backlog. Existing Supabase code is a development baseline, not evidence that a production backend or its policies have been verified.

## Review and release checks

- Create a referral and find that exact record in the administrator queue.
- Exercise request-information, ready, allocation, decline, reallocation, acceptance and start-review paths.
- Reject invalid transitions and allocation to a pending pharmacist.
- Confirm the pharmacist view follows the selected assignment.
- Confirm counters, search results and filters change with records.
- Reload and confirm state and audit history persist.
- Check malformed saved state handling and the explicit demo reset flow.
- Build the app and check desktop and mobile layouts.

Record actual test results with the release. The target delivery is an owner-only Site preview plus a draft GitHub change for review. A published preview or draft branch does not mean production approval; this increment includes no production database migration.

## Next increment

Replace the browser-only workflow store with authenticated, tenant-scoped persistence and real account approval checks. See [Production backlog](PRODUCTION_BACKLOG.md) for the ordered implementation stages.
