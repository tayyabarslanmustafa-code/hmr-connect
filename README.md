# Pharmassist — Personal HMR Documents

Build 0.7 adds a camera scanner to the personal HMR workspace. Pharmacists can photograph or import document pages, review their order and rotation, create a PDF, and save it with their HMR documents, consent forms, referrals or reports. PostgreSQL stores the metadata and a private Supabase Storage bucket stores the actual bytes in the dedicated Sydney development project. Shared referral coordination remains available as a secondary area for approved members.

This remains a **synthetic development environment**. Use invented `TEST` patient labels and synthetic file contents. Opening a personal account does not verify professional credentials or authorize use with identifiable patient records.

## Run

Requires Node.js 20 or newer.

```sh
npm ci
# Copy .env.example to .env.local and set the project's public client settings.
npm run dev
```

```sh
npm test
npm run build
```

The deployment configuration points to Pharmassist Development, project `zhfnbqkvvjihckhvhcuv`, region `ap-southeast-2`. Browser settings contain only its public URL and publishable key. Never put a service-role key or database secret in a browser environment variable.

## Personal pharmacist workspace

1. Choose **Sign in** or **Create account**. New users receive a separate email-confirmation screen with options to correct their address or request another link.
2. Create an HMR folder with a fictional `TEST` patient/case label. The optional title defaults to **Home Medicines Review**.
3. In **Add a document**, choose **HMR documents**, **Consent forms**, **Referrals** or **Reports**. Choose a PDF, JPEG, PNG or DOCX file of up to **20 MiB**, or use **Scan document** to turn photos into a PDF.
4. The app reserves a unique path, uploads the bytes and asks the database to verify the stored object's ownership, MIME type and size before marking it saved.
5. Download saved files through the authenticated session. Interrupted uploads remain available for recovery or abandonment and cleanup.

Owners see only their own folders and documents. Opening a personal account creates no organization membership or shared role. Personal file access requires a verified email and a live matching Supabase session on every database and Storage request. Saved files cannot be overwritten, shared by signed link or deleted through this build.

The ChatGPT Site remains **owner-private**. A Supabase account alone does not pass the Site's access gate. Adding other pharmacists requires a separately configured Site audience; this build does not change that audience.

See [PERSONAL_DOCUMENTS.md](docs/PERSONAL_DOCUMENTS.md) for file rules, RPCs and recovery behavior.

## Camera scanner

Choose a document type inside an HMR folder, then select **Scan document**. Use **Take photo** on a supported phone or import existing photos. Review each page, rotate it if needed, change the order or remove it, then name the PDF and save it into the displayed folder and category.

Photo processing and PDF creation run in the browser. The scanner does not send photos to a separate conversion service, and it sends the generated PDF through the existing private document upload only after the save action. The upload is marked saved only after server confirmation. An interrupted save retains the generated file in the existing in-memory retry flow while that workspace remains open.

The camera control requests the outward-facing camera; the browser decides whether to launch a camera or file picker. A separate photo import option is always available. The scanner creates image-based PDF pages; it does not perform OCR, automatic edge detection or perspective correction. Check the visible page contents before saving.

See [SCANNER_RELEASE.md](docs/SCANNER_RELEASE.md) for file limits, implementation details, executed checks and device verification boundaries.

## Account help

The account screens provide visible password controls, field-specific validation, confirmation-email guidance and a password-reset request. Recovery requires an Auth-issued recovery session; a URL flag alone cannot open an authorized password change. Email request results do not prove delivery. External recipient delivery and the complete email round trip still require validation with the project's mail configuration.

The expandable account help explains the two sign-ins: ChatGPT opens this private Site, while the Pharmassist account owns its document workspace. Professional registration verification is a separate production milestone.

## Shared coordination

Approved clinic members create test HMR/RMMR referrals. Administrators review the evidence checklist and manually allocate approved pharmacists. The assigned pharmacist accepts and starts a review, or declines with a reason. Notes, assignment history and successful changes are stored in PostgreSQL.

Shared access comes from explicit memberships and approval, including the owner's separately provisioned invitation. A pending or suspended shared membership does not grant shared referral access; it does not determine ownership of the independent personal account. Personal suspension is a separate operator control.

The connected app has no role-preview selector. It reloads permitted records from the server and does not persist workflow records in browser local storage. Supabase retains its normal authentication session; requested downloads save files through the browser.

## Implementation and verification

- [SCANNER_RELEASE.md](docs/SCANNER_RELEASE.md): Build 0.7 camera/PDF changes and verification.
- [USABILITY_RELEASE.md](docs/USABILITY_RELEASE.md): Build 0.6 changes, executed checks and email-flow verification limits.
- [DATABASE.md](docs/DATABASE.md): environment, data models and access boundaries.
- [PERSONAL_DOCUMENTS.md](docs/PERSONAL_DOCUMENTS.md): Build 0.5 flow and contract.
- [supabase/migrations/](supabase/migrations/): versioned schema, policies and RPCs.
- [supabase/tests/personal_documents.sql](supabase/tests/personal_documents.sql): rollback-only account, session, RLS and document tests.
- [tests/live-personal-documents.mjs](tests/live-personal-documents.mjs): operator-run real-byte Storage checks with disposable synthetic accounts.
- [VERIFICATION_PERSONAL_DOCUMENTS.md](docs/VERIFICATION_PERSONAL_DOCUMENTS.md): Build 0.5 execution record, recorded as verification completes.
- [VERIFICATION_DATABASE.md](docs/VERIFICATION_DATABASE.md): historical Build 0.4 results, not evidence that new document tests passed.

Public RPC wrappers use invoker permissions; privileged helpers live in the non-exposed `pharmassist_private` schema. Application tables use RLS and direct client writes are denied. Test scripts describe checks; their execution records establish actual outcomes.

## Separate local demonstration

Append `?demo=1` for the Build 0.3 browser-local demonstration, including its six fictional referrals, **Preview as** selector and reset function. It never uploads those samples to the shared database. The older dashboard remains in `src/LegacyApp.jsx` and `src/legacy.css`; its legacy RPCs are outside the connected workflow.

## Project structure

- `src/AuthScreen.jsx`, `src/auth.css`, `src/auth-flow.js`: account screens, validation, email actions and recovery-session handling.
- `src/PersonalDocuments.jsx`, `src/documents-api.js`: personal folder/document interface and RPC/Storage adapter.
- `src/DocumentScanner.jsx`, `src/document-scanner.js`, `src/scanner.css`: local photo capture, page review and PDF generation.
- `src/ConnectedApp.jsx`, `src/connected.css`: authenticated shell and shared coordination.
- `src/api.js`, `src/supabase.js`: shared workflow adapter and public Supabase client.
- `src/App.jsx`, `src/workflow.js`, `src/persistence.js`: isolated local demonstration.
- `tests/`: local tests and the separately operated live Storage runner.
- `docs/BUILD_0_3.md`, `docs/VERIFICATION.md`: historical demonstration baseline.

## Current limits

A saved report file is not a clinically validated, signed or delivered report. Shared referral consent/original-referral flags remain synthetic checklist fields and are not linked to personal uploads. No document is shared automatically between these areas.

Content inspection, malware scanning, retention/erasure, document sharing, staff administration, clinical recommendations, report delivery, claims and payments remain future work. The earlier AWS Australia production preference, privacy review, backup restoration and approval for real records require a separate rollout decision. See [PRODUCTION_BACKLOG.md](docs/PRODUCTION_BACKLOG.md).
