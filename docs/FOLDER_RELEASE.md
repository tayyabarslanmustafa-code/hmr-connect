# Build 0.8 — HMR folder viewer and manual review

## Scope

This release adds a document checklist, contextual scan/upload/view actions, a next action, and an in-app viewer to the existing personal HMR workspace. It remains a synthetic development workspace in Sydney. It does not change the Site audience, professional verification, clinical workflow, sharing permissions or Storage access policies.

## Checklist and review contract

- Only ready files in the selected HMR folder count. Reserved, rejected and abandoned uploads do not satisfy a checklist category.
- Referral, consent form, supporting HMR documents and report each show Missing, Uploaded or Reviewed. Supporting files are optional.
- A category is Reviewed only when every current ready file has an explicit review mark. A new file starts unreviewed.
- The main next action adds a missing referral, then consent form, then report. Once these exist it directs the pharmacist to unreviewed files. Optional supporting files have a separate suggestion.
- Opening a file never marks it reviewed. Mark reviewed and Mark not reviewed are explicit authenticated commands.
- “All current files reviewed” means only that every currently saved file has a manual review mark. It does not assert valid consent, clinical completion, report signing or delivery.
- Failed or uncertain mutations never produce an optimistic success mark. A version conflict or unknown result triggers a workspace refresh.

## Database

Hosted migration `20261210040849_pharmassist_personal_document_review` was applied to Pharmassist Development (`zhfnbqkvvjihckhvhcuv`, `ap-southeast-2`). Its source filename matches the actual hosted migration version. The migration was created through Supabase CLI 3.5.0 and applied through the versioned migration API.

`pa_personal_documents` gains `reviewed_at timestamptz` and `review_version integer not null default 0`. Existing files remain unreviewed. File bytes, paths, type, size and ready state are unchanged by a review.

The public invoker RPC `pharmassist_set_personal_document_review(document_id, reviewed, expected_version)` calls a narrowly granted private security-definer helper with an empty search path. It verifies the actual confirmed user, live matching session and active personal account, then locks the owned ready document. It checks the expected version before considering a same-state no-op. Actual changes increment the version and record one private audit event; correct-version no-ops do neither.

The workspace RPC adds `reviewedAt` and `reviewVersion` without changing the existing RLS read path. Direct client writes remain denied. No Storage policy or bucket setting changes.

## Viewer and privacy

The parent retrieves a private Blob through the existing authenticated download API. The viewer receives no signed, public or third-party file URL. It is lazy-loaded, as is PDF.js 6.5.438. The PDF parsing worker and CMaps, fonts, codecs and ICC resources are bundled or copied to the same origin.

PDF navigation renders one active page at a time with a bounded page navigation strip. Page and zoom changes cancel and settle an earlier render before reusing the canvas. Closing the viewer or losing the account releases its worker, readers, image resources, object URLs and canvas memory. A Storage HTTP download already in progress may finish; its late result is discarded after close or an account change. The pinned Storage SDK does not expose an AbortSignal for this operation. Image previews use JPEG/PNG decoding with size limits. Download-only formats such as DOCX remain accessible through the original-file download action.

Preview limits are 20 MiB, 500 PDF pages, an 8-million-pixel active canvas, bounded CSS dimensions and 40-million-pixel decoded images. An embedded PDF image above the engine's limit may be omitted; the preview therefore retains a visible original-download option rather than claiming complete reproduction. The official legacy distribution is used for both engine and worker: the modern distribution failed actual parsing in the installed runtime because `Uint8Array.toHex` was unavailable, while the pinned legacy distribution passed.

The optional text display reads text already embedded in a PDF. It does not perform OCR. PDF annotation appearances can be rendered, but no interactive scripts, forms or external link layer is created. Password-protected, damaged and unsupported files receive a clear original-file fallback.

The content security policy permits only same-origin workers and adds WebAssembly compilation for the local PDF codecs. It does not permit ordinary JavaScript `unsafe-eval`. Blob images and fonts support local preview resources; object embeds remain disabled.

## Verification record

Executed on 10 December 2026:

- **120/120 automated tests passed**, including 19 viewer tests with actual PDF parsing/text, 9 folder-workflow checks and 25 document API/upload/review tests. Existing Auth, scanner and shared workflow tests also passed.
- **76/76 hosted rollback-only database checks passed**. The response was `PASS: personal document review authorization and state`. The suite exercised actual `anon` and `authenticated` roles, owner and cross-owner commands, private/direct-write grants, unconfirmed/banned/deleted/anonymous identities, suspension, inactive and absent sessions, readiness, no-op/audit behavior, stale versions and unchanged other metadata.
- A follow-up query confirmed zero synthetic test users, sessions, folders, documents and audit events remained after rollback. No Storage objects or email requests were part of this SQL suite. Session expiration and an absent-row check were used; actual Auth session-deletion/sign-out lifecycle is not claimed as tested here.
- The first SQL test request expired while awaiting tool confirmation and provided no execution result. The retried suite restricted all permission-denial mutations to exact synthetic owner/document IDs, removed the synthetic session deletion, and returned the observed 76-check pass.
- Security advisors matched the pre-change baseline: intentional private/control tables with no client RLS policies, and the existing disabled leaked-password-protection warning. See [Supabase password protection guidance](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection). No new security advisory was introduced by the migration.
- The production Vite build succeeded with the viewer, PDF engine and parsing worker loaded separately from the initial app. The engine chunk remains above Vite's advisory 500 kB threshold; it is lazy-loaded when needed.
- Integrated browser QA used temporary synthetic, in-memory API fixtures. Seven-page PDF navigation, last-page jump, zoom, fit width, embedded page text, JPEG preview, damaged/protected PDF fallback and Word download were exercised. Opening/navigating did not issue review writes.
- Explicit review changed the checklist and next action; a stale command refreshed without overwriting the current choice; a lost mutation response refreshed to the actual saved fixture state. An access-denied download closed the viewer and cleared the private workspace. Escape removed all canvases/dialogs and restored focus to the contextual control.
- At a 390 × 844 phone-width layout, contextual referral upload stayed in Referrals despite a different general selection. Contextual consent scanning generated and saved a PDF in Consent forms, and the next action advanced to Report. Missing optional supporting files did not block the “All current files reviewed” state. The full-screen viewer measured 390 × 844; its buttons were at least 44 px high.

The temporary fixture routes and files are removed before publication. Browser checks used an injected adapter, while the database authorization/state checks ran against the hosted development project. This release did not repeat the separate live-byte Storage runner or external email round trip. Historical Build 0.5–0.7 verification remains in its original documents and is not represented as newly rerun here.

## Boundaries

This release does not add OCR, automatic crop/perspective correction, file versions, archive, invitations, MFA, clinical recommendations, e-signatures, sharing or production patient-data authorization. A phone-width browser check is not a physical iPhone/Safari camera or PDF check. Existing scanner and Auth verification limits still apply.
