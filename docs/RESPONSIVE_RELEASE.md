# Build 0.9 — Desktop, tablet and phone

## 0.9.1 correction — production workspace styles

The 0.9.0 component checks below did not exercise the production entry point. A phone screenshot showed the folder rendered as a native button with overlapping labels. The 0.9.0 build emitted the required stylesheet, but the minified conditional import chose the demo's preload dependencies instead of loading the connected component styles. This affected accounts, personal folders and scanning. It was a release-loading issue, not specific to one phone model.

Each application mode now loads its own ordered group of imports. The connected route requests the base, shared and component styles before rendering. The mobile folder card separates its document status from a full-width **Open folder** action; the whole card remains a single accessible button.

Verification for 0.9.1:

- The production build completed (1,847 modules). Run `node scripts/verify-workspace-build.mjs` after a connected production build. It checks the stylesheet links and requested Vite preload indices, not just the files present on disk. It rejected the archived 0.9.0 release for missing account, folder and scanner selectors and passed the corrected build.
- Chromium loaded the built sign-in page with all three expected stylesheets; the demo loaded independently. A separate minified build using the same entry and a synthetic data transport displayed one sample folder. Its four generated stylesheets were byte-identical to the corresponding production files. The sample transport and the preview are outside the release.
- The sample card showed no horizontal page overflow at 320, 390, 430, 768, 1024 or 1440px. At 390px, the corrected card separated status and action by 14px with a 44px action area. Opening the folder displayed its checklist; the scanner filled the 390×844 viewport. The final heading-to-actions gap was 15px.
- The 120 existing tests passed. No database, file, permission or account changes were required. These checks are not a physical iPhone test.

## Release scope

Build 0.9.0 makes the connected pharmacist workspace adapt to desktop, tablet and phone screens. It covers account access, personal HMR folders, uploads, the file checklist, saved files, the scanner, the document viewer and shared referral navigation/listing.

The release changes presentation and keyboard focus handling. It does not change the database schema, authentication contract, ownership rules, Storage operations, review semantics or document processing limits. The Site remains owner-private and the application remains a synthetic development workspace.

## Resulting behavior

- The sidebar remains visible above 960px. Smaller screens use a dismissible drawer; returning to desktop closes it and restores normal page scrolling.
- Folder checklist panels and saved-file actions respond to their actual container width. This avoids cramped controls at laptop widths where the sidebar still occupies space. Stacked layouts are the fallback when container queries are unavailable.
- Long folder labels and filenames wrap within their panels. File actions form a stable group below or beside the metadata, depending on available space.
- Account inputs use 16px text. Main action controls are at least 44px high. The smallest viewport no longer gains horizontal overflow from a fixed body minimum width and a classic vertical scrollbar.
- Phone scanners and viewers fill the available viewport. The content scrolls independently of the main action footer. Landscape layouts reduce header space and preserve reachable actions.
- PDF page, zoom and text controls use compact labels on narrow screens. Phone text mode uses the full reading area; larger screens can show embedded text beside the PDF page. This remains embedded PDF text, not OCR.
- Scanner previews bound the full rotated page. Camera guidance is an expandable disclosure, and photo import remains available.
- Shared referrals use labelled cards at 960px and below, and a wrapping table on desktop. Mobile navigation contains keyboard focus, makes the background inert, supports Escape and restores focus on close. Hidden navigation does not remain keyboard-accessible.
- Viewer retry focuses its persistent Close control, and keyboard trapping recovers if a conditional control disappears. Invalid page numbers are associated with their error message.
- The viewport supports display cutouts without disabling user zoom. Dynamic viewport height and safe-area padding are applied to the shell and document dialogs.

## Executed verification — 10 December 2026

Browser checks used the actual React components in a temporary, local fixture harness with fictional TEST labels, sample files and in-memory callbacks. No real patient records, credentials or outbound account emails were used. The harness and fixtures are removed before packaging.

| Area | Executed check | Result |
| --- | --- | --- |
| Personal folder detail | 320×740, 360×800, 390×844, 430×932, 768×1024, 1024×768, 1440×900 and 1920×1080, with a long filename | No horizontal page overflow or main-content overflow at the checked sizes; saved-file action heights were at least 44px |
| Personal navigation | Narrow-screen open, Shift+Tab wrap, Escape, focus restoration, then resize to 1024px | Drawer closed, keyboard focus returned appropriately and body scroll lock cleared |
| Folder creation | Open and submit a fictional folder at 568×320 | Dialog stayed between 12px and 308px, used a scrollable content surface, and the create action produced the new in-memory folder |
| PDF viewer | Three-page sample PDF at 320px; next page; embedded text toggle and close | Page 2 rendered, text used the phone reading area and controls remained within the viewport |
| Landscape viewer | 844×390 and 568×320; zoom at 125% on the shorter screen | Footer remained at the viewport bottom; zoom overflow stayed inside the viewer's scrolling content |
| Scanner | Import a sample JPEG, rotate it, inspect at 320px, resize to 568×320 and save | Whole-page preview stayed bounded; no horizontal page overflow; 48px-high footer actions remained reachable; generated PDF appeared as a fifth saved file in the in-memory fixture |
| Account creation | 320×740, 390×844, 768×1024, 1024×768, 1440×900 and 568×320 | No horizontal overflow; all inputs measured 16px and buttons at least 44px high |
| Sign-in and confirmation | 320px, including a long synthetic email address | Form stayed within the page; no account submission was performed |
| Shared referral list | 320×740, 390×844, 768×1024, 1024×768, 1440×900 and 1920×1080, including long unbroken labels | Cards appeared through tablet width, table appeared on desktop, with no horizontal page or main-content overflow |
| Shared navigation/actions | Open a synthetic referral, open drawer, Shift+Tab, Escape and desktop resize | Correct referral callback; focus containment/restoration worked; resize cleared the modal state, background inertness and body scroll lock |

The existing automated suite passed **120/120 tests**, including account/recovery boundaries, document ownership and upload confirmation, scanner/PDF processing, viewer cancellation, checklist/review semantics and shared workflow permissions. No database migration or hosted SQL test run was needed for this presentation release; Build 0.8's hosted database verification remains historical evidence in `FOLDER_RELEASE.md`.

The official Site production build completed successfully with **1,847 modules**, and `git diff --check` passed. The existing PDF.js bundle-size advisory remains; PDF viewing and its worker are loaded separately from the main application. Temporary QA entry points and synthetic fixture assets were excluded from the production package.

## Verification limits

Viewport checks were performed in Chromium through the managed preview. They establish layout and interaction behavior at those sizes; they are not physical iPhone/iPad/Android or Safari tests. Real camera selection, hardware cutouts, virtual-keyboard behavior, mobile browser chrome and the complete authentication/email round trip still need device checks. The scanner save check used the fixture adapter; existing server-confirmed Storage behavior was not changed by this release.

All production and privacy limits documented in the README remain applicable. A reviewed file is a manual file-review mark and does not establish clinical completion.
