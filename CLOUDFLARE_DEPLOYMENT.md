# Pharmassist development preview deployment

## Default synthetic demo

- Framework: Vite / React.
- Install: `npm ci`.
- Build: `npm run build`.
- Output: `dist`.
- Mode: `VITE_APP_MODE=demo` (or leave unset).
- Backend environment values: none.

The default build uses fictional browser-local data. Access to a hosted preview should remain private. Platform access control protects access to the page; the in-page role selector only simulates workflow roles.

## Optional legacy adapter

To inspect the older Supabase dashboard, deliberately set `VITE_APP_MODE=legacy-supabase` and configure `VITE_SUPABASE_URL` plus `VITE_SUPABASE_PUBLISHABLE_KEY`. Verify the backend schema, RPCs, account approvals, permissions and storage before using it. Update any provider-specific Content Security Policy host to the actual intended backend; do not weaken it to allow every origin.

The build has not migrated or validated a production Supabase project. No backend values or secrets are required for reviewing Build 0.3.
