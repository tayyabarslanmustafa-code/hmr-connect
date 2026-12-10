# Pharmassist — Personal HMR Documents

Build 0.10 organizes saved documents by month and year. **Documents by month** brings together files across the signed-in pharmacist’s HMR folders, while each individual folder also has month headings and a month filter. The existing desktop, tablet and phone layouts, scanner, viewer and explicit review actions remain available.

Pharmacists can view saved PDFs and images, explicitly mark each file reviewed, and scan or upload a missing referral, consent form or report directly from the checklist. The camera scanner creates PDFs from document photos. PostgreSQL stores metadata and review decisions; a private Supabase Storage bucket stores the actual bytes in the dedicated Sydney development project. Shared referral coordination remains available as a secondary area for approved members.

This remains a **synthetic development environment**. Use invented `TEST` patient labels and synthetic file contents. Opening a personal account does not verify professional credentials or authorize use with identifiable patient records.

## Run

Requires Node.js 22.13 or newer on the Node 22 line, or Node.js 24 or newer, to support the pinned PDF.js dependency. This release was built with Node.js 24.22.3.

```sh
npm ci
# Copy .env.example to .env.local and set the project's public client settings.
npm run dev
```

```sh
npm test
npm run build
# For a connected (database) release, check that the built entry loads workspace styles:
node scripts/verify-workspace-build.mjs
```

The deployment configuration points to Pharmassist Development, project `zhfnbqkvvjihckhvhcuv`, region `ap-southeast-2`. Browser settings contain only its public URL and publishable key. Never put a service-role key or database secret in a browser environment variable.

## Personal pharmacist workspace

1. Choose **Sign in** or **Create account**. New users receive a separate email-confirmation screen with options to correct their address or request another link.
2. Create an HMR folder with a fictional `TEST` patient/case label. The optional title defaults to **Home Medicines Review**.
3. Use the folder checklist or **Add a document** to choose **HMR documents**, **Consent forms**, **Referrals** or **Reports**. Choose a PDF, JPEG, PNG or DOCX file of up to **20 MiB**, or scan paper pages to create a PDF.
4. The app reserves a unique path, uploads the bytes and asks the database to verify the stored object's ownership, MIME type and size before marking it saved.
5. View saved PDFs and images inside the folder, or download the original through the authenticated session. Word documents use the download option. Mark a file reviewed only after checking it; opening it does not change its review status.
6. Follow the next action to add a missing referral, consent form or report, then review the uploaded files. Supporting HMR documents are optional. Interrupted uploads remain available for recovery or abandonment and cleanup.

Owners see only their own folders and documents. Opening a personal account creates no organization membership or shared role. Personal file access requires a verified email and a live matching Supabase session on every database and Storage request. Saved files cannot be overwritten, shared by signed link or deleted through this build.

The ChatGPT Site remains **owner-private**. A Supabase account alone does not pass the Site's access gate. Adding other pharmacists requires a separately configured Site audience; this build does not change that audience.

See [PERSONAL_DOCUMENTS.md](docs/PERSONAL_DOCUMENTS.md) for file rules, RPCs and recovery behavior.

## Documents by month

Open **Documents by month** from the sidebar or the button on **My HMR folders**. Saved files appear under headings such as **December 2026** and **November 2026**, with the newest month first. Each row identifies its HMR folder and provides a way to open that folder. The same monthly organization is available inside each HMR folder.

The month/year selector combines with the document-type selector and filename search. Month options represent the full current scope, so changing another filter does not silently remove month choices. Clear filters returns to all saved files. Moving between folders and the monthly view resets the file filters; a confirmed new upload also clears them so an old-month filter cannot hide the newly saved file.

Grouping uses the saved/upload completion timestamp in **Australia/Melbourne**, falling back to a valid creation timestamp for older records. It does not use a date written on a referral, consent form or scanned page. Reviewing a file does not change its month. Files without a usable saved or creation date appear under **Date unavailable**; unfinished uploads do not appear among saved files.

This is a presentation change using existing metadata. Original bytes, storage paths, HMR ownership and the database schema are unchanged. See [MONTHLY_DOCUMENTS_RELEASE.md](docs/MONTHLY_DOCUMENTS_RELEASE.md) for the contract and verification.

## Folder checklist and document viewer

Each category is **Missing**, **Uploaded** or **Reviewed**. Only confirmed, ready files count. A category becomes Reviewed when every saved file in it has an explicit review mark. Adding another file makes that category Uploaded until the new file is reviewed. Review marks can be cleared and have their own server timestamp and concurrency version.

The viewer uses a locally bundled PDF.js worker and local font/codec assets. Private file bytes are downloaded through the signed-in session and rendered in the app; no public file link or external viewer is created. PDFs have page navigation, jump-to-page, zoom and a view of any existing page text. Images have zoom. Password-protected or unsupported PDFs have an original-file download fallback. This is not OCR: scanned pages have no searchable text unless text already exists in the PDF.

The checklist describes file organization and manual review. It does not determine consent validity, referral eligibility, professional approval, clinical completion, or whether a report has been signed or delivered. See [FOLDER_RELEASE.md](docs/FOLDER_RELEASE.md) for the release contract and executed verification.

## Desktop and mobile layouts

The connected workspaces retain a sidebar above 960px and use a dismissible navigation drawer on smaller screens. Folder uploads and file actions adapt to the actual panel width, including laptops where the sidebar remains visible. Long labels and filenames wrap within their panels. The account forms use 16px input text and controls at least 44px high.

On phones, the scanner and document viewer use the available screen height. Their action footers remain outside the scrolling content. The PDF text option uses the full reading area on narrow screens, while wide screens can show text beside the page. Landscape layouts reduce header space and let the central content scroll. Display-cutout padding and dynamic viewport height are supported.

Shared referral records use labelled cards at 960px and below, and a wrapping table above that width. The mobile menu supports Escape, keyboard focus containment and restoration, and closes when returning to desktop width.

See [RESPONSIVE_RELEASE.md](docs/RESPONSIVE_RELEASE.md) for the executed viewport checks and physical-device verification limits.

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

- [MONTHLY_DOCUMENTS_RELEASE.md](docs/MONTHLY_DOCUMENTS_RELEASE.md): Build 0.10 automatic month/year grouping, filters and verification.
- [RESPONSIVE_RELEASE.md](docs/RESPONSIVE_RELEASE.md): Build 0.9 desktop, tablet and phone layouts and verification.
- [FOLDER_RELEASE.md](docs/FOLDER_RELEASE.md): Build 0.8 viewer, checklist, explicit review and verification.
- [SCANNER_RELEASE.md](docs/SCANNER_RELEASE.md): Build 0.7 camera/PDF changes and verification.
- [USABILITY_RELEASE.md](docs/USABILITY_RELEASE.md): Build 0.6 changes, executed checks and email-flow verification limits.
- [DATABASE.md](docs/DATABASE.md): environment, data models and access boundaries.
- [PERSONAL_DOCUMENTS.md](docs/PERSONAL_DOCUMENTS.md): Build 0.5 flow and contract.
- [supabase/migrations/](supabase/migrations/): versioned schema, policies and RPCs.
- [supabase/tests/personal_documents.sql](supabase/tests/personal_documents.sql): rollback-only account, session, RLS and document tests.
- [supabase/tests/personal_document_review.sql](supabase/tests/personal_document_review.sql): rollback-only review, ownership, concurrency and audit tests.
- [tests/live-personal-documents.mjs](tests/live-personal-documents.mjs): operator-run real-byte Storage checks with disposable synthetic accounts.
- [VERIFICATION_PERSONAL_DOCUMENTS.md](docs/VERIFICATION_PERSONAL_DOCUMENTS.md): Build 0.5 execution record, recorded as verification completes.
- [VERIFICATION_DATABASE.md](docs/VERIFICATION_DATABASE.md): historical Build 0.4 results, not evidence that new document tests passed.

Public RPC wrappers use invoker permissions; privileged helpers live in the non-exposed `pharmassist_private` schema. Application tables use RLS and direct client writes are denied. Test scripts describe checks; their execution records establish actual outcomes.

## Separate local demonstration

Append `?demo=1` for the Build 0.3 browser-local demonstration, including its six fictional referrals, **Preview as** selector and reset function. It never uploads those samples to the shared database. The older dashboard remains in `src/LegacyApp.jsx` and `src/legacy.css`; its legacy RPCs are outside the connected workflow.

## Project structure

- `src/AuthScreen.jsx`, `src/auth.css`, `src/auth-flow.js`: account screens, validation, email actions and recovery-session handling.
- `src/PersonalDocuments.jsx`, `src/documents-api.js`: personal folder/document interface and RPC/Storage adapter.
- `src/document-months.js`: timezone-stable month grouping and saved-date selection without mutating source records.
- `src/folder-workflow.js`: ready-only checklist, manual review status and next-action selection.
- `src/DocumentViewer.jsx`, `src/document-viewer.js`, `src/viewer.css`: authenticated Blob preview, bounded PDF/image rendering and accessible controls.
- `scripts/copy-pdfjs-assets.mjs`: copies the pinned PDF.js support assets locally for development and production builds.
- `src/DocumentScanner.jsx`, `src/document-scanner.js`, `src/scanner.css`: local photo capture, page review and PDF generation.
- `src/ConnectedApp.jsx`, `src/connected.css`: authenticated shell and shared coordination.
- `src/api.js`, `src/supabase.js`: shared workflow adapter and public Supabase client.
- `src/App.jsx`, `src/workflow.js`, `src/persistence.js`: isolated local demonstration.
- `tests/`: local tests and the separately operated live Storage runner.
- `docs/BUILD_0_3.md`, `docs/VERIFICATION.md`: historical demonstration baseline.

## Current limits

A saved report file is not a clinically validated, signed or delivered report. Shared referral consent/original-referral flags remain synthetic checklist fields and are not linked to personal uploads. No document is shared automatically between these areas.

Content inspection, malware scanning, retention/erasure, document sharing, staff administration, clinical recommendations, report delivery, claims and payments remain future work. The earlier AWS Australia production preference, privacy review, backup restoration and approval for real records require a separate rollout decision. See [PRODUCTION_BACKLOG.md](docs/PRODUCTION_BACKLOG.md).
