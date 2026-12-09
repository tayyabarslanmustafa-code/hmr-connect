# Personal HMR documents — Build 0.5

Each verified account can open a personal pharmacist workspace, create HMR folders and save files. PostgreSQL stores metadata; the private `pharmassist-hmr-documents` Supabase bucket stores original bytes in project `zhfnbqkvvjihckhvhcuv` (Sydney).

Use **synthetic files and TEST patient labels only**. This account does not certify professional registration, program eligibility or readiness for identifiable records.

## Categories and file rules

| App category | Stored kind |
| --- | --- |
| HMR documents | `other` |
| Consent | `consent` |
| Referral | `referral` |
| Report | `report` |

A category describes the uploaded file. It does not validate clinical contents, establish consent, sign a report or send it to anyone. Personal folders are not automatically connected to shared referrals.

| Extension | Required content type |
| --- | --- |
| `.pdf` | `application/pdf` |
| `.jpg`, `.jpeg` | `image/jpeg` |
| `.png` | `image/png` |
| `.docx` | `application/vnd.openxmlformats-officedocument.wordprocessingml.document` |

Files must contain 1–20,971,520 bytes (**20 MiB** maximum). Filename and MIME type must match. Names allow at most 180 characters, with no control characters or path separators. HTML, SVG and executable formats are not accepted. These checks do not inspect bytes or scan for malware.

## Ownership and access

The database derives ownership from the authenticated user. Access requires confirmed email, a non-anonymous account without soft deletion or an active ban, and a JWT session ID matching a live session for that user. Folder/document actions also require an active personal account. Only an operator manages suspension; reopening cannot undo it.

Shared administrator, clinic and pharmacist roles grant no access to another owner's folders. Opening an account creates no shared membership. Shared pending/suspended status is independent of personal status. The account returns `professionalApproval: 'not_verified'`.

The Site remains **owner-private**. Other pharmacists need a separately configured Site audience plus their own verified application account. This feature changes neither Site access nor sharing permissions.

## Reserve, upload, finalize

Create a folder, then reserve a document with a stable request UUID. The server validates ownership/file rules and generates `<owner UUID>/<HMR UUID>/<document UUID>.<extension>`. No filename or patient label appears in the path.

Reservations last **one hour**. Upload to the exact path with `upsert: false`, then finalize. The database verifies the actual current Storage object's owner, MIME type and length and pins its ID/version before returning `ready`.

| Status | Meaning and action |
| --- | --- |
| `reserved` | Metadata exists; upload/finalization is not yet established. Retry finalization first after an uncertain reply. |
| `ready` | Stored-object metadata matched. Download with the authenticated session; no overwrite, abandonment or deletion. |
| `rejected` | Metadata failed verification. Abandon, clean up bytes through Storage and reserve a new upload. |
| `abandoned` | Cannot be finalized. Retry Storage cleanup if needed; the metadata row remains. |

`UPLOAD_NOT_FOUND` means bytes are unavailable at the reserved path. A still-valid reservation can retry uploading the selected file. An expired reservation cannot start a new upload; abandon and reserve again. An already uploaded file can be finalized after expiry, supporting recovery from a lost response.

Exact folder/reservation retries return the original result. Different input with the same request UUID raises `IDEMPOTENCY_CONFLICT`. Re-finalizing ready/rejected documents and re-abandoning an abandoned upload are idempotent. Preserve request IDs across uncertain retries.

Abandonment changes metadata only. After success, call authenticated `storage.remove([path])` to delete bytes. A failed cleanup or a race with a finishing upload leaves the abandoned row available for retry. Never delete `storage.objects` records directly through SQL.

## Downloads

Use `storage.from(bucket).download(path)` with the current session and save the returned Blob as a browser attachment. No public URL, signed download URL or inline viewer is provided. RLS checks owner, live session/account, ready status and exact finalized object ID/version, excluding archived objects and delete markers.

Storage permits standard authenticated upload, authenticated download/info and cleanup of the owner's rejected/abandoned files. Listing, signed uploads, update/upsert, move and copy are not granted. A new file always needs a new reservation/path.

## RPC contract

Public wrappers are security invokers. Internal mutations derive identity, lock relevant account/document records and use empty search paths. Direct client metadata/audit/receipt writes are denied.

| RPC | Arguments | Result |
| --- | --- | --- |
| `pharmassist_open_personal_account` | None | Account object |
| `pharmassist_personal_workspace` | None | `{account, hmrs, documents}` |
| `pharmassist_create_personal_hmr` | `payload`, `request_id` | `{hmrId}` |
| `pharmassist_reserve_personal_document` | `hmr_id`, `kind`, `file_name`, `mime_type`, `size_bytes`, `request_id` | `{documentId, bucket, path, expiresAt}` |
| `pharmassist_finalize_personal_document` | `document_id` | `{documentId, status, sizeBytes, mimeType, rejectionCode}` |
| `pharmassist_abandon_personal_upload` | `document_id` | `{documentId, bucket, path, status}` |

Folder payload is exactly `{patientLabel, title}`. The trimmed label is 6–120 characters and starts with `TEST` followed by whitespace, `_`, `:` or `-`. The trimmed title is 2–160 characters. Both reject control characters. IDs/request IDs are UUIDs.

The account contains `userId`, `displayName`, `accountType: 'personal_pharmacist'`, `professionalApproval: 'not_verified'`, `status: 'active'` and `createdAt`. Before opening an account, the workspace returns `account: null` and empty arrays; suspension is denied.

HMR rows contain `id`, `reference`, `patientLabel`, `title` and `createdAt`. Document rows contain `id`, `hmrId`, `kind`, `fileName`, `mimeType`, `sizeBytes`, `status`, `bucket`, `path`, `createdAt`, `expiresAt`, `finalizedAt`, `abandonedAt` and `rejectionCode`. Workspace rows retain expected size/MIME even for rejected or abandoned uploads.

Application errors use SQLSTATE `P0001`, a code-prefixed message and JSON detail `{code}`: `AUTH_REQUIRED`, `FORBIDDEN`, `VALIDATION`, `NOT_FOUND`, `IDEMPOTENCY_CONFLICT`, `UPLOAD_NOT_FOUND`, `INVALID_STATE`. Metadata mismatch returns a successful finalize response with `status: 'rejected'`, null actual size/MIME and `rejectionCode: 'INVALID_UPLOAD'`, allowing that state to persist. Transport/platform errors can have other shapes.

## Verification and future work

[personal_documents.sql](../supabase/tests/personal_documents.sql) tests database authorization and policies in a rollback transaction. [live-personal-documents.mjs](../tests/live-personal-documents.mjs) exercises real Storage bytes using two operator-provisioned disposable synthetic accounts; it requires controlled setup and cleanup.

Executed outcomes belong in [VERIFICATION_PERSONAL_DOCUMENTS.md](VERIFICATION_PERSONAL_DOCUMENTS.md), recorded as Build 0.5 checks complete. Script availability does not establish a pass. Earlier verification files remain historical.

Content inspection, malware quarantine, sharing, clinical sign-off/delivery, consent provenance, download auditing, retention/erasure, account closure and restoration remain future work. See [PRODUCTION_BACKLOG.md](PRODUCTION_BACKLOG.md).
