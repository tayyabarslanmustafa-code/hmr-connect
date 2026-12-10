# Build 0.4 — Database verification

Verified 10 December 2026, Australia/Melbourne. Scope: the shared synthetic development environment.

## Live resource and schema

- Created `Pharmassist Development`, project `zhfnbqkvvjihckhvhcuv`, in SHAMARS, Sydney (`ap-southeast-2`). Native status: `ACTIVE_HEALTHY`.
- PostgreSQL version reported by the project: `17.12.0.002`.
- Supabase quoted $0 per month for this new project on the existing Free plan. No paid plan change was made.
- Inspected the new public schema before installation: empty.
- Applied migration `20261209210526_pharmassist_shared_workflow` successfully through the migration API. The local migration filename matches the recorded remote history; its initial file was generated using Supabase CLI 3.5.0.
- Verified all 11 application tables have row-level security: 10 public tables and one private invitation table.
- Provisioned one explicit administrator invitation from the trusted Site ownership email, separate from source/migrations. The invitation sends no email and requires a verified matching account to redeem.

## Actual database-role regression tests

Ran `supabase/tests/authorization.sql` on the live development database. **51 assertions and 28 expected-rejection checks passed (79 checks total).**

The suite uses actual `anon` and `authenticated` PostgreSQL roles with synthetic JWT subjects, not a service-role approximation of client access. It verifies anonymous denial, non-member isolation, same-tenant clinic separation, cross-tenant separation, unapproved and suspended pharmacist restrictions, direct-write denial, audit immutability, strict workflow transitions, readiness validation, stale versions, rollback after rejection, actor/request-scoped idempotency, assignment decline history and explicit email invitation rules. Signup metadata cannot create a trusted role, and a pharmacist role invitation does not itself approve professional access.

All fixtures run inside `BEGIN`/`ROLLBACK`. A follow-up query confirmed one intended workspace and zero auth users, memberships, referrals, notes or activity events. Ordinary PostgreSQL identity sequence gaps remain possible after rolled-back inserts. No patient records or test-account passwords were retained.

## Public HTTP boundary

Using only the project's modern publishable browser key:

| Request | Observed result |
| --- | --- |
| Supabase Auth settings | HTTP 200; email enabled, signup enabled, email auto-confirm disabled |
| Anonymous REST read of referral IDs | HTTP 401, PostgreSQL `42501`, permission denied |
| Anonymous workspace RPC | HTTP 401, PostgreSQL `42501`, permission denied |

These checks show that the API is reachable and that a publishable key alone cannot read referrals or use the workspace RPC.

## Database advisor review

Security, performance and health checks all completed. No warning or critical issue was returned. Informational findings were reviewed:

- Two [RLS-enabled/no-policy notices](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy) concern command receipts and private invitations. Both deliberately have no client table grants or read policy; only authorized internal functions use them. Adding public policies to silence the notices would weaken the intended boundary.
- Six [unused-index notices](https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index) concern a newly created, empty development dataset. The indexes support tenant foreign keys and expected queue/assignment lookups. Review them after representative workload measurement.

## Application verification

- **30 Node tests passed**: 21 retained workflow/persistence tests and nine connected-adapter tests.
- The production Vite build passed with database mode and the new project's public URL/key.
- Browser inspection verified the signed-out screen and account-creation form render correctly, with no demo users or referral records shown.
- Connected mode imports no demo seed/persistence modules. The explicit `?demo=1` route remains isolated.
- Database commands use authenticated identity, expected case version and idempotency request ID. Authorization/identity rejection clears cached records; ordinary transport failure remains visible; confirmed save and failed reload are distinguished.

## Authentication URL configuration

With the user's explicit approval, Supabase Auth's Site URL and sole allowed redirect URL were set to `https://pharmassist-workflow.tayyabarslanmustafa.chatgpt.site/`, without a wildcard. Both saved settings were verified after reloading the dashboard. The earlier dashboard sign-in and URL-configuration blockers are resolved.

A public invalid-token confirmation probe returned **HTTP 303**, with the redirect origin `https://pharmassist-workflow.tayyabarslanmustafa.chatgpt.site`. This confirms that the service returns to the deployed site instead of `http://localhost:3000`; because the token was deliberately invalid, it does not verify account confirmation, email delivery or authenticated application access.

## Remaining verification and setup

The owner has not created or signed into a Supabase application account during this work. Real-user login, the email confirmation round trip and a rendered authenticated workflow have therefore **not** been verified. The SQL workflow was verified through the actual database-role test suite.

The database is empty of clinical records. Clinics and approved staff still need controlled provisioning. Document uploads, real consent evidence, clinical report production, secure delivery, backup restoration and clinical production readiness have not been validated by these development checks.
