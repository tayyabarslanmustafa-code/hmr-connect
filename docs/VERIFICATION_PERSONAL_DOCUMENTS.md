# Build 0.5 — Personal HMR document verification

Verified **10 December 2026, Australia/Melbourne**. Scope: the synthetic Pharmassist Development environment, project `zhfnbqkvvjihckhvhcuv`, in Sydney (`ap-southeast-2`).

The database authorization suite, real Storage integration checks, automated application tests and production build passed. Browser checks covered the sign-in page and document screens using a temporary synthetic component harness. **Deployment verification is still pending at the time of this record.**

## Recorded schema and access model

The live migration history records `20261209230523_pharmassist_personal_hmr_documents`. The matching [migration](../supabase/migrations/20261209230523_pharmassist_personal_hmr_documents.sql) adds owner-bound personal accounts, HMR folders, document metadata, private audit/receipt records and the private `pharmassist-hmr-documents` Storage bucket.

Personal access requires a confirmed email, a live non-anonymous Auth user, a matching live session and an active personal account. Account status is checked in the database. Opening a personal account grants no shared organization membership or professional approval. Shared administrator, clinic and pharmacist roles do not grant access to another owner's files.

Storage access is restricted to the exact reserved owner path and permitted operation. Finalization checks the current object's owner, size and MIME metadata and records its object ID/version. Download checks use the authenticated session and the finalized object identity. Ready files cannot be overwritten or removed through the application.

## Verification results

| Layer | Executed result | Evidence |
| --- | --- | --- |
| Database authorization and Storage policies | **PASS** on the live development database | [personal_documents.sql](../supabase/tests/personal_documents.sql) |
| Real authenticated Storage integration | **36 checks passed**, including byte-for-byte integrity | [live-personal-documents.mjs](../tests/live-personal-documents.mjs) |
| Automated application tests | **49/49 passed** with `npm test` | Workflow, persistence, connected API and document API test files in `tests/` |
| Browser interface checks | Passed for the listed screens and interactions | Temporary synthetic component harness; details below |
| Production package | **Build passed** through the Sites build helper | Vite 6.0.5; 1,654 modules; production `dist` generated |
| Deployment | **Pending verification** | No deployment-success claim is made in this record |

### Actual database-role checks

The SQL suite executed with actual `anon` and `authenticated` PostgreSQL roles, synthetic JWT subjects/session IDs and Storage operation context. It verified:

- Two-owner isolation, shared-administrator exclusion and separation from shared clinical referrals.
- Verified-email and live-session requirements, including wrong, missing, malformed, expired and revoked sessions; anonymous, banned, deleted and suspended account denial.
- Direct-write restrictions, owner spoofing rejection, composite ownership relationships and immutable audit/receipt access.
- Exact upload reservations, operation restrictions, denied signing/listing/copy/move/S3 routes and downloads tied to the finalized object version.
- Idempotent folder creation, reservations, finalization and abandonment; receipt replay cannot bypass suspension.
- Missing or mismatched object metadata, reservation expiry, delayed finalization, abandoned uploads and owner-only cleanup eligibility.

All fixture users, sessions, application rows and Storage metadata placeholders were enclosed in a transaction ending with `ROLLBACK`. The SQL suite created no file bytes and did not delete `storage.objects` records. Ordinary identity-sequence gaps can remain after rolled-back inserts. Actual transfers and byte removal were checked separately through the Storage API.

### Real file transfers and recovery

Two disposable synthetic accounts exercised the deployed Auth, RPC and Storage services. Four sample files covered **PDF, PNG, JPEG and DOCX**, across **HMR documents (`other`), consent, referral and report**. Each file was reserved, uploaded, finalized and downloaded; the downloaded SHA-256 digest matched the original bytes. Folder/reservation/finalization retries preserved the intended records.

The API checks denied cross-owner reservation, listing of another owner's folder, download and finalization. Anonymous workspace access and public object URLs did not expose the private records or files. Signed upload/download URLs, overwrite, copy, move and unreserved paths were denied. A ready-file deletion attempt left the original file downloadable with unchanged bytes.

Recovery checks established that a reservation without its object cannot be marked saved, an unfinished upload can be abandoned and removed through authenticated Storage, and a late upload cannot reuse an abandoned reservation. An actual upload whose byte length differed from its reservation was rejected, could not be downloaded as a saved document and could be cleaned up. Unsupported HTML, empty/oversized reservations and unknown categories were also rejected. These checks cover the configured reservation rules and observed transfers; they do not establish malware detection or inspection of document contents.

### Browser checks and build

Browser QA verified the root sign-in page, folder list/detail views, all four category controls, report filtering, search, folder creation success and empty states. Authenticated document-screen data and responses came from a temporary synthetic component harness. Real API and Storage behavior was tested independently as described above; the browser checks did not establish an end-to-end real-user upload through the rendered interface.

Both temporary QA harness files were removed before the final package build. The Sites build helper then completed the production Vite build successfully. Deployment was still in progress when this record was written.

## Fixture cleanup

Root verified cleanup after the API run: **zero temporary fixture records, accounts or sessions remained, and zero Storage objects remained**. The **one existing real account was preserved**. Actual fixture bytes were removed through the Storage API before the related synthetic metadata/accounts were cleaned up. No real patient files were used.

## Advisor findings

The advisor review returned one warning and informational findings:

| Finding | Observed state and interpretation |
| --- | --- |
| Leaked-password protection disabled — warning | Remains disabled on this Free project. Supabase's [password-security documentation](https://supabase.com/docs/guides/auth/password-security) lists this feature as available on Pro and above. This warning has not been resolved by these checks. |
| RLS enabled without policies — 4 INFO notices | Deliberate for internal receipt, audit and invitation tables without client table grants. Authorized internal functions control their use. |
| Unused indexes — 13 INFO notices | Observed on the development dataset. Review index use after representative workload measurements. |

## Scope and remaining work

The Site remains **owner-private**; this feature does not expand its audience. A personal pharmacist account records ownership and does not verify professional registration. Use **TEST labels and synthetic/sample files only**. Passing these development checks is not clinical production certification.

Malware inspection/quarantine, consent provenance, retention/erasure, backup restoration, controlled sharing, clinical report sign-off/delivery and operational privacy review remain in the [production backlog](PRODUCTION_BACKLOG.md). A saved document means its Storage metadata matched the reservation; its category does not establish valid consent or clinical approval.

Earlier verification documents remain historical records for their respective builds. This document records the additional personal-document work and its specific verification limits.
