# Pharmassist shared development database

Build 0.4 connects the referral workspace to Supabase PostgreSQL and Supabase Auth. It is a shared **synthetic development environment**. Referral names must begin with `TEST`; do not enter identifiable patient records.

## Environment

| Setting | Value |
| --- | --- |
| Project | Pharmassist Development |
| Project reference | `zhfnbqkvvjihckhvhcuv` |
| Organization | SHAMARS |
| Region | Sydney / `ap-southeast-2` |
| Database | PostgreSQL 17 |
| API | `https://zhfnbqkvvjihckhvhcuv.supabase.co` |
| Development quote when created | $0 per month on the organization's Free plan |

The former project `ynwawconzkaehdjrymwf` is separate and was not resumed or modified. Pocket Garden and Medverse databases are also separate. Production hosting, backups and clinical deployment remain explicit later decisions.

## Data model

| Table | Purpose |
| --- | --- |
| `pa_workspaces` | Tenant boundary and synthetic environment setting |
| `pa_profiles` | Account display identity linked to Supabase Auth |
| `pa_memberships` | Workspace role, clinic relationship and approval/suspension |
| `pa_clinics` | Referring clinics within a workspace |
| `pa_pharmacist_profiles` | Approval, availability, capacity and postcode preferences |
| `pa_referrals` | HMR/RMMR intake, status, current assignee and edit version |
| `pa_assignments` | Allocation, acceptance and decline history |
| `pa_notes` | Attributed notes for a permitted referral |
| `pa_audit_events` | Server-generated activity for successful changes |
| `pa_command_receipts` | Prevents repeated submissions from duplicating a change |
| `pharmassist_private.pa_access_invitations` | Explicit, expiring invitations to verified email addresses |

Foreign keys include the workspace identity wherever a cross-tenant relationship could otherwise be introduced. Each auth user has one workspace membership in this build; supporting multiple workspaces requires an explicit workspace selector and corresponding RPC changes.

## Authorization and transaction model

The browser sends an action, case ID, expected version, payload and request ID. It cannot supply a trusted actor or role. The database resolves the signed-in account and checks its current membership and approval before acting.

- Administrators work within their own workspace.
- Clinic members access their own clinic's referrals.
- Approved pharmacists access their current assignments.
- Pending, suspended and unassigned accounts cannot access referral records.
- Anonymous callers cannot invoke workflow RPCs or read application tables.

Every public table has row-level security. Application clients receive only the required read permissions; they cannot directly alter statuses, assignment history, memberships or audit records. Public RPC wrappers run with invoker permissions. The necessary privileged transaction helpers live in `pharmassist_private`, use a fixed empty search path, and explicitly check authentication and authorization. Do not expose that schema through PostgREST.

A command locks its referral, checks the expected version, validates the transition, changes the record and assignment history, and writes its audit entry in one transaction. A repeated request ID with the same actor and input returns the original result; a conflicting reuse is rejected. Database-generated UUIDs and a readable `PA-` reference replace browser-generated identifiers.

## Sign-in and initial ownership

The connected app uses email and password sign-in. Sign-up supplies a display name only; client metadata never decides authority. Newly registered accounts without an approved membership see an awaiting-access screen.

The workspace owner's administrator invitation is provisioned separately from migrations using the email from the trusted Site ownership record. It is not included in source code and sends no email by itself. Redemption requires the actual Supabase account to have that confirmed email, a non-anonymous identity, an unexpired invitation and no conflicting membership. It is single-use; replaying it cannot undo a later suspension.

Create and confirm an account with the workspace owner's email to redeem that invitation. A different address remains pending until explicitly approved. Database operators can provision clinics and memberships through controlled administration; an in-app staff administration screen is a later feature.

Supabase Auth's Site URL and sole allowed redirect URL are configured as `https://pharmassist-workflow.tayyabarslanmustafa.chatgpt.site/`, with the user's explicit approval. Both saved values were verified after reloading the dashboard; no wildcard redirect is configured. A public invalid-token probe returned HTTP 303 to the deployed Pharmassist origin. This verifies the redirect destination, not a successful account confirmation or sign-in. The Site's private ChatGPT access gate and the application's Supabase sign-in are separate layers.

## Browser configuration

`.env.production` contains only the public project URL, publishable API key and database mode. These settings are intentionally public in a browser build. Never put a service-role key, secret key, database password or management token in a `VITE_` setting.

The connected app holds referral data in memory and reloads the authoritative workspace after changes and on refresh. Supabase persists its normal authentication session. The explicit `?demo=1` route remains a separate browser-local demonstration and never uploads its sample records into the shared database.

## Scope and next work

Consent and original-referral fields remain **synthetic checklist flags**, not real consent evidence or uploaded documents. This build does not provide clinical reports, secure document storage, report delivery, program eligibility decisions, claims or payments. Before real records, implement document provenance and retention, the agreed pre-acceptance patient-detail restrictions, operational backup/restore verification, staff administration, privacy review and production approval.

The workspace snapshot is designed for the development dataset. Add pagination and bounded history queries before a high-volume rollout. Capacity and postcode fields are operational preferences, not statutory program limits.

## Verification

`npm test` verifies the retained demonstration and the connected API adapter. `supabase/tests/authorization.sql` exercises actual database roles, tenant isolation, workflow transitions, idempotency and invitation rules inside a transaction that ends with `ROLLBACK`. It must be run by a database operator; it does not create persistent test accounts or send email. See `docs/VERIFICATION_DATABASE.md` for the executed results and remaining limits.
