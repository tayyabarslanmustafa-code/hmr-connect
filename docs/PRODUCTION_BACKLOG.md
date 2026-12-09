# Pharmassist — Production backlog

Build 0.5 adds owner-only HMR folders and private uploaded files, live verified-session checks, reservations, metadata finalization and authenticated downloads. Build 0.4 shared coordination remains separate. These features support **synthetic development data**; they do not establish approval for identifiable records or regulatory compliance.

See [DATABASE.md](DATABASE.md) and [PERSONAL_DOCUMENTS.md](PERSONAL_DOCUMENTS.md) for implementation. New execution results belong in [VERIFICATION_PERSONAL_DOCUMENTS.md](VERIFICATION_PERSONAL_DOCUMENTS.md); [VERIFICATION_DATABASE.md](VERIFICATION_DATABASE.md) preserves earlier results.

## 1. Confirm production architecture and ownership

Resolve the earlier AWS Australia preference, production hosting/object storage, capacity and costs, environment separation, backup coverage and migration plan. Identify ownership of accounts, databases, storage and recovery access.

**Completion evidence:** approved architecture/data flows, production inventory, named operators and a tested migration/recovery plan.

## 2. Provide controlled staff and Site access

A personal account establishes identity/session ownership; it does not verify pharmacist credentials or approve clinical access. Add professional verification, staff lifecycle screens, controlled invitations, clinic setup and organization administration. Preserve independent personal and shared permissions.

The Site is owner-private. Decide and configure the intended audience before adding other pharmacists. Database membership or a confirmed Supabase account alone does not pass the Site gate. Define and audit support/operator access instead of implicitly granting shared administrators personal-file access.

**Completion evidence:** separately authorized-user onboarding, account/organization isolation, professional approval rules, suspension/revocation tests and verified Site/app boundaries.

## 3. Complete document safety, provenance and lifecycle

The current implementation stores actual bytes at immutable private paths and checks ownership, declared MIME type and length. Add trusted content inspection, malware scanning, quarantine/release, provenance, consent attribution, hashes where appropriate, document versions and explicit supersession. A consent-category file currently makes no legal or clinical consent determination.

Define retention, erasure, legal holds, export and account closure. The restriction on ready-file deletion is not a retention policy. Automate orphan/rejected-upload cleanup through Storage APIs, add capacity monitoring and record authorized downloads where required. Future links between personal files and shared referrals need explicit permissions and audit design.

**Completion evidence:** content/quarantine tests, preserved original bytes, consent/provenance rules, interruption and cleanup recovery, and demonstrated retention/export/erasure behavior.

## 4. Complete pharmacist report authoring and sign-off

A saved report file is not a structured or signed clinical report. Add interview notes, medication reconciliation, concerns, findings, rationale, recommendations, follow-up and draft recovery. Final submission requires the accountable pharmacist's review declaration, identity, timestamp and version. Any future AI assistance remains draft content until reviewed, with source facts and suggestions distinguishable.

**Completion evidence:** draft/version recovery, blocked incomplete submission, explicit sign-off and a final report that cannot be silently rewritten.

## 5. Design sharing and clinician delivery

The personal workspace has no sharing links or report delivery. Define authorized recipients, purpose, revocation and patient-detail restrictions before adding sharing. Implement secure delivery, retries and acknowledgements; track submission, transmission and receipt separately.

**Completion evidence:** recipient/document permission checks, cross-account denial, revocation, delivery failure/retry handling and report-version traceability.

## 6. Add claims and optional payments

Confirm the operating model, current program rules, provider responsibilities and integration access before implementing eligibility, claims or financial calculations. Version sourced rules and effective dates. Keep claims, referral completion and payment reconciliation separate, with administrator controls for optional payment functionality.

**Completion evidence:** source/rule versions, authorized integration tests, duplicate prevention, rejection handling and reconciled transactions.

## 7. Verify readiness for real records

Complete threat, privacy and access reviews; data-handling and retention decisions; operational logging and incident response; database and file restoration exercises; and representative acceptance testing. Review the actual production environment and resolve findings before an identifiable-record pilot.

**Completion evidence:** recorded review outcomes, successful restoration, tested revocation/failure handling, an approved retention policy and an explicit pilot decision. Deployment or passing development tests alone are insufficient.
