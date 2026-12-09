# Pharmassist — Connected Care Workspace

Build 0.4 adds a dedicated **shared Supabase database in Sydney**, real email/password authentication, database-enforced account permissions and transactional referral changes to the Pharmassist HMR/RMMR workspace.

This remains a synthetic development environment. Use invented records whose patient name begins with `TEST`.

## Run

Requires Node.js 20 or newer.

```sh
npm ci
# Copy .env.example to .env.local and set your project's public client settings.
npm run dev
```

```sh
npm test
npm run build
```

The production configuration points to the Pharmassist Development project `zhfnbqkvvjihckhvhcuv`, region `ap-southeast-2`. Only its public URL and publishable key are included. Database permissions protect records; no service-role or database secret belongs in a browser environment variable.

## Connected workspace

1. Open the app and create an email/password account. Confirm the email before signing in.
2. The workspace owner's explicit invitation activates the administrator role after a verified login. Other accounts remain pending until provisioned and approved.
3. An approved clinic member creates a test referral. Administrators review its evidence checklist and manually allocate an approved pharmacist.
4. The assigned pharmacist can accept and start a review, or decline with a reason so it returns to the allocation queue.
5. Notes, assignment history and audit entries are stored in PostgreSQL and reloaded from the server. Refresh or sign in on another device to retrieve the permitted shared records.

The connected app has no role-preview selector. It obtains identity and authority from the database, and never persists referral records in browser local storage. Failed and uncertain requests are displayed as such; successful server changes remain distinct from a subsequent refresh failure.

## Database source

- `supabase/migrations/`: versioned schema, policies, transaction functions and the empty development workspace.
- `supabase/tests/authorization.sql`: rollback-only tests exercising actual database roles, tenant isolation, transitions, invitation redemption and rejected operations.
- `docs/DATABASE.md`: environment, data model, authorization, account setup and operational limits.
- `docs/VERIFICATION_DATABASE.md`: executed database and connected-app checks.

Public RPCs are `pharmassist_workspace()`, `pharmassist_command(...)` and `pharmassist_accept_invitation()`. Public wrappers are invokers; privileged internal helpers are isolated in the non-exposed `pharmassist_private` schema. Every public application table has RLS, and direct client writes to workflow and authority records are denied.

## Separate local demonstration

Append `?demo=1` to open the original Build 0.3 demonstration. Its six fictional sample referrals, **Preview as** selector, and reset function operate only in that browser. Those records are never migrated or uploaded to the shared database.

The previous HMR Connect dashboard is retained in `src/LegacyApp.jsx` and `src/legacy.css`. Its optional `legacy-supabase` mode and old RPCs are not part of the connected workflow and have not been verified against the former database.

## Project structure

- `src/ConnectedApp.jsx`, `src/connected.css`: authenticated shared workspace.
- `src/api.js`: validated RPC adapter and transport/uncertain-outcome handling.
- `src/supabase.js`: Supabase public client.
- `src/App.jsx`, `src/workflow.js`, `src/persistence.js`: isolated browser demonstration.
- `tests/`: local domain, persistence and API adapter tests.
- `docs/BUILD_0_3.md`, `docs/VERIFICATION.md`: historical demonstration baseline.
- `docs/PRODUCTION_BACKLOG.md`: remaining clinical and operational milestones.

## Current limits

The consent/original-referral fields are synthetic checklist flags, not real consent evidence or uploaded documents. Reports, secure document storage, clinical recommendations, report delivery, claims, payments and staff-management screens are later milestones. Memberships and clinics are currently provisioned by the database operator.

The new shared database is a development foundation. The earlier AWS Australia production preference, clinical data handling, backup restoration and production approval require a separate rollout decision before identifiable records are used.
