# Pharmassist — Production backlog

Build 0.4 adds a shared Sydney Supabase development database, real sign-in, role-scoped access, atomic workflow commands and server-side activity history. The following sequence still governs clinical production readiness. Completion must be demonstrated by implementation and verification, rather than inferred from a screen or a successful deployment.

The database implementation and executed checks are documented in `DATABASE.md` and `VERIFICATION_DATABASE.md`. Staff/clinic administration screens, real consent/document evidence, operational restoration and the production rollout remain open.

## 1. Confirm architecture and data ownership

The development choice is a dedicated Supabase PostgreSQL project in Sydney, separate from the old Singapore project. Resolve the existing preference for AWS Australia and encrypted object storage for clinical production. Document the production environment and migration plan before connecting identifiable records.

**Completion evidence:** approved architecture decision, data-flow map, environment separation and documented ownership of accounts, databases and backups.

## 2. Implement shared data and account approvals

Create the authoritative schema for organisations, memberships, verified doctors, pharmacist approval status, patients, HMR/RMMR referrals, consent records, assignment history and audit events. Enforce tenant and record scope on the server or database. Implement real authentication, account approval and suspension, transaction-safe transitions, concurrent-update checks and identifiers that remain unique across users.

The administrator manages allocation. Doctors see their permitted clinic records; approved pharmacists see permitted assigned work. Pending or suspended accounts must not gain clinical access by manipulating a client field or route.

**Completion evidence:** two-user and two-organisation isolation tests, approval/suspension tests, rejected unauthorised direct requests, concurrent-update tests and persistence across separate sessions.

## 3. Preserve original documents and consent evidence

Implement controlled uploads, file validation, original-file preservation, restricted downloads and retention configuration. Record provenance and consent evidence with actor and time. Separate extracted suggestions from confirmed referral data and retain the original source.

**Completion evidence:** authorised upload/download flow, rejected cross-record access, preserved original bytes, traceable consent changes and tested failure recovery.

## 4. Complete the pharmacist report workflow

Add structured interview notes, medication reconciliation, patient concerns, findings, rationale, recommendations and follow-up. Support draft saving and report versions. Final submission requires the accountable pharmacist's explicit review declaration and a recorded identity, timestamp and version. Any future AI assistance remains draft content until reviewed; keep source facts and suggestions distinct.

**Completion evidence:** draft recovery, version history, blocked incomplete submission, explicit sign-off and a final report that cannot be silently rewritten.

## 5. Return reports to the referring clinician

Implement authorised recipient selection, secure delivery, retries and delivery acknowledgements. Track report submission separately from transmission and clinician receipt. Audit each step without claiming an email or handover occurred before a confirmed delivery result.

**Completion evidence:** recipient permission checks, delivery failure/retry handling, acknowledgement history and report-version traceability.

## 6. Add claims and optional payments

Confirm the operating model, current programme rules, provider responsibilities and integration access before implementing eligibility, claim submission or financial calculations. Keep claim status, referral completion and payment reconciliation separate. Preserve administrator controls for optional payment functionality.

**Completion evidence:** documented rules and source versions, authorised integration tests, duplicate prevention, rejection handling and reconciled transaction records.

## 7. Verify readiness for real records

Complete the application threat and privacy review, access-control review, operational logging, incident handling, backup and restore exercises, and representative user acceptance testing. Resolve the resulting findings before a controlled pilot with identifiable records.

**Completion evidence:** recorded review outcomes, successful restoration, tested account revocation, tested failure handling and an explicit pilot decision. This backlog and the preview do not establish regulatory compliance or clinical readiness.
