# Pharmassist — Workflow Studio

Build 0.3 turns the earlier HMR Connect screens into a working **synthetic referral coordination preview**. It is designed for reviewing product behaviour before real accounts, patient records or integrations are connected.

## Run

Requires Node.js 20 or newer.

```sh
npm ci
npm run dev
```

Open the local Vite address. No backend credentials are needed for the default demo.

```sh
npm test
npm run build
```

The build output is `dist/`. React/Vite and the existing Supabase adapter are retained from `tayyabarslanmustafa-code/hmr-connect` at commit `886818074c4e31882c478c59dd8a99d8f0f0e80f`. This change adds a deterministic workflow domain, test coverage and a new portal UI.

## Try one complete workflow

1. Use **Preview as** to select Dr Sophie Mason, the fictional clinic account.
2. Choose **New referral**, use a patient name beginning with `TEST`, enter four postcode digits, a referral issue date and a reason. Select HMR or RMMR; RMMR also requires a fictional facility.
3. Switch to **Administrator** and open that referral. Request missing information or review the test evidence checklist, then mark it ready.
4. Allocate an approved pharmacist.
5. Switch to that pharmacist. Accept the referral and start the review, or decline with a reason and reallocate as admin.
6. Check **Activity log**, then refresh. The same browser retains the synthetic records unless storage is blocked or cleared.

Pending pharmacists cannot access cases in the demonstration. Clinics see their own cases, and approved pharmacists see their current allocations. Every successful change creates an activity event; stale case versions and invalid transitions are rejected by the domain model.

## Scope and storage

- The preview uses browser `localStorage`, not a shared clinical database. Storage is scoped to this origin/browser. There is no cross-device sync, backup or durable multi-user transaction guarantee.
- **Preview as is a simulation, not authentication.** Client-side role checks illustrate the intended workflow and cannot protect sensitive information. Use invented test information only.
- Original-referral and consent fields are synthetic evidence flags; this build does not upload a document or establish valid consent.
- No reports, secure messages, clinical recommendations, claims, payments or notifications are sent.
- Workload capacity and postcode coverage are demonstration preferences, not program eligibility or payment rules.
- The reset action asks before replacing local demo records. It does not affect any backend.

## Retained Supabase adapter

The original dashboard remains in `src/LegacyApp.jsx` and `src/legacy.css`. It is available only with `VITE_APP_MODE=legacy-supabase` plus the public settings shown in `.env.example`. This adapter and its referenced RPCs have not been verified against a current backend. The default demo build does not import its backend client or make Supabase requests.

Never put a service-role key or other secret in a Vite browser environment variable. Configure only public client settings if deliberately using the legacy adapter.

## Project structure

- `src/App.jsx`: dashboard, referral intake, case drawer, role preview, search, network and activity.
- `src/workflow.js`: validation, visibility, transitions, optimistic case versions, notes and history.
- `src/persistence.js`: validates stored snapshots before they can reach the interface.
- `tests/workflow.test.mjs`: domain tests for the complete lifecycle and rejected operations.
- `docs/BUILD_0_3.md`: recovered decisions and scope.
- `docs/PRODUCTION_BACKLOG.md`: ordered production work, including the unresolved hosting/backend decision.
- `docs/VERIFICATION.md`: actual verification evidence for this build.

The preferred production infrastructure recorded in the earlier specification was AWS Australia with PostgreSQL. The existing repository uses a Supabase adapter. Confirm the production choice before implementing a shared clinical backend; the private development preview does not settle that choice.
