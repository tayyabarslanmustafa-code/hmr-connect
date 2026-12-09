# Pharmassist development database and file storage

Build 0.5 adds owner-only personal HMR folders and documents to the Supabase environment introduced in Build 0.4. PostgreSQL stores metadata and a private Storage bucket holds actual file bytes. Shared coordination remains a separate, role-controlled area.

Use **synthetic data only**: `TEST` patient labels/referral names and synthetic file contents. Storage and authentication do not establish clinical or regulatory readiness.

## Environment

| Setting | Value |
| --- | --- |
| Project | Pharmassist Development |
| Project reference | `zhfnbqkvvjihckhvhcuv` |
| Organization | SHAMARS |
| Region | Sydney / `ap-southeast-2` |
| Database | PostgreSQL 17 |
| API | `https://zhfnbqkvvjihckhvhcuv.supabase.co` |
| Document bucket | `pharmassist-hmr-documents`, private |
| Development quote when created | $0 per month on the organization's Free plan |

The former project `ynwawconzkaehdjrymwf` was not resumed or modified. Pocket Garden and Medverse databases are separate. Production hosting, capacity and backup arrangements require their own decision.

## Personal files: owner boundary

| Table | Purpose |
| --- | --- |
| `pa_personal_accounts` | Owner identity and operator-managed active/suspended status |
| `pa_personal_hmrs` | Owner's TEST-labelled folders with readable `HMR-` references |
| `pa_personal_documents` | Category, filename, reservation, immutable path and finalized Storage metadata |
| `pharmassist_private.pa_personal_command_receipts` | Owner-bound idempotency for folder creation and reservations |
| `pharmassist_private.pa_personal_audit_events` | Server-generated metadata events without copied patient labels or file contents |

Owner IDs come from authenticated identity, never caller-supplied ownership. Composite owner/folder/document foreign keys prevent cross-account relationships. Only the owner reads their personal rows; shared administrators have no special access.

Personal requests check the actual `auth.users` row for confirmed email, non-anonymous identity, no soft deletion and no active ban. The JWT `session_id` must match a live `auth.sessions` row for that user, with no elapsed `not_after` time. Folder/document and Storage access also require an active personal account. Reopening cannot undo suspension.

The public RPCs are `pharmassist_open_personal_account`, `pharmassist_personal_workspace`, `pharmassist_create_personal_hmr`, `pharmassist_reserve_personal_document`, `pharmassist_finalize_personal_document` and `pharmassist_abandon_personal_upload`. [PERSONAL_DOCUMENTS.md](PERSONAL_DOCUMENTS.md) defines their arguments, responses and recovery behavior.

The account type `personal_pharmacist` labels the workspace; returned `professionalApproval` remains `not_verified`. Opening it creates no shared membership, clinic relationship or pharmacist approval.

## Storage boundary

The private bucket accepts PDF, JPEG, PNG and DOCX files from 1 byte through 20 MiB. Generated paths contain owner, folder and document UUIDs, not filenames or patient labels. Uploads need an exact unexpired reservation and cannot overwrite an existing path.

Finalization checks the actual current object's owner, bucket/path, MIME type and size, then pins its ID/version before marking it `ready`. Metadata verification does not inspect content or scan for malware. Mismatches become `rejected`; interrupted uploads can be recovered or abandoned and cleaned up.

Storage RLS permits standard authenticated upload, authenticated download/info for the exact finalized current object, and owner cleanup of rejected/abandoned uploads. Listing, signed links, signed uploads, update, move and copy are not granted. Ready files cannot be deleted through this build. Application functions never insert, update or delete `storage.objects`; file operations use the Storage API.

## Shared coordination: workspace and clinic boundaries

| Table | Purpose |
| --- | --- |
| `pa_workspaces` | Tenant boundary and synthetic setting |
| `pa_profiles` | Display identity linked to Auth |
| `pa_memberships` | Trusted role, clinic and approval/suspension |
| `pa_clinics` | Referring clinics within a workspace |
| `pa_pharmacist_profiles` | Approval, availability, operational capacity and postcode preferences |
| `pa_referrals` | HMR/RMMR intake, status, current assignee and version |
| `pa_assignments` | Allocation, acceptance and decline history |
| `pa_notes` | Attributed referral notes |
| `pa_audit_events` | Successful workflow-change activity |
| `pa_command_receipts` | Actor-bound workflow idempotency |
| `pharmassist_private.pa_access_invitations` | Explicit, expiring verified-email invitations |

Administrators work within their workspace, clinics see their clinic's referrals and approved pharmacists see only current assignments. Pending or suspended memberships have no shared referral access. Tenant foreign keys protect relationships. The one-membership-per-auth-user rule remains; multiple organizations need an explicit selected-workspace contract.

A workflow command resolves the actor and current membership, locks the referral, checks expected version and transition, and updates state/history/audit atomically. Exact retries return the prior result; conflicting request-ID reuse fails. Shared RPCs remain `pharmassist_workspace()`, `pharmassist_command(...)` and `pharmassist_accept_invitation()`.

## Permissions, sign-in and Site access

All application tables use RLS. Clients receive scoped reads and no direct metadata, authority or audit writes. Public RPCs are invokers; privileged helpers use empty search paths and explicit identity/access checks in `pharmassist_private`. **Never expose that schema through PostgREST.** Private receipts and audit tables have no application grants.

Sign-up supplies display identity only. Existing confirmed accounts can open a personal workspace after sign-in; new accounts must confirm email. Shared access still needs explicit provisioning. The owner's administrator invitation was provisioned separately using the trusted Site owner email. Redemption is single-use, checks actual verified identity and cannot undo suspension or overwrite a conflicting membership.

The Site remains **owner-private**. Its ChatGPT access gate and Supabase authentication are separate: another pharmacist needs a separately configured Site audience as well as application sign-in. This build does not change the audience.

The Auth Site URL and allowed redirect were configured as `https://pharmassist-workflow.tayyabarslanmustafa.chatgpt.site/`. Earlier redirect checks are recorded in [VERIFICATION_DATABASE.md](VERIFICATION_DATABASE.md); they do not substitute for Build 0.5 flow verification.

## Operations and verification

The deployment exposes only the public Supabase URL, publishable key and application mode. No service-role key, database password or management token belongs in `VITE_` variables. Connected records stay in memory and are refreshed from the server; Supabase persists its normal authentication session. Requested downloads save bytes through the browser. `?demo=1` stays isolated and never uploads samples.

Snapshots target a development dataset. Pagination, capacity planning, operational alerts, retention/erasure, staff administration, controlled sharing, consent provenance, malware scanning and restoration remain in [PRODUCTION_BACKLOG.md](PRODUCTION_BACKLOG.md).

- [personal_documents.sql](../supabase/tests/personal_documents.sql): rollback-only authorization, session, isolation, idempotency and Storage policy tests.
- [live-personal-documents.mjs](../tests/live-personal-documents.mjs): operator-run real-byte tests with disposable synthetic accounts in the named project.
- [VERIFICATION_PERSONAL_DOCUMENTS.md](VERIFICATION_PERSONAL_DOCUMENTS.md): Build 0.5 outcomes, recorded as verification completes. Script availability is not a passing result.
- [authorization.sql](../supabase/tests/authorization.sql) and [VERIFICATION_DATABASE.md](VERIFICATION_DATABASE.md): retained Build 0.4 tests and historical results.

`npm test` runs local tests; `npm run build` checks the browser build. Live Storage tests require explicit operator fixture provisioning and cleanup. Remove actual bytes through the Storage API before exact disposable metadata/account cleanup.
