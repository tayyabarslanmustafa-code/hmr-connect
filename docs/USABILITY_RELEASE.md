# Build 0.6 — Easier accounts and HMR documents

Verified 10 December 2026, Australia/Melbourne. This release improves the existing private Pharmassist development Site and preserves the Sydney database, owner-scoped file access and synthetic-data boundaries.

## User-facing changes

- Prominent **Sign in** and **Create account** tabs, readable forms and password visibility controls.
- Field-specific validation, clear error guidance and expandable help explaining the separate ChatGPT Site gate and Pharmassist account.
- A dedicated email-confirmation step with the entered address, change-address action and an explicit resend button with a 60-second local cooldown.
- A reset-link request, a password-recovery form and a clear completion screen. Request acknowledgments do not claim that an email arrived or reveal whether an account exists.
- A first-folder guide and one required fictional patient/case label. The optional title defaults to **Home Medicines Review**.
- A compact **Add a document** panel: select the document type, then **Choose file to save**. The file selector identifies its selected category and folder.
- Filename/type search within each HMR folder, compact category filters and descriptive download actions.
- Clearer recovery wording for unfinished or expired uploads, preserving the existing reservation/finalization rules.
- A shorter phone account layout, readable body text, larger touch controls and improved keyboard handling for the mobile menu and forms.

## Authentication correctness

An in-memory bridge subscribes immediately after client creation so the SDK's initial `PASSWORD_RECOVERY` event is not missed before React mounts. URL flags and browser storage do not establish recovery authority. The bridge preserves the same recovery session across normal refresh/remount events and invalidates it on logout or another login session.

A password update uses a stateless request with the captured recovery bearer, rather than asking the shared SDK client to reload a possibly replaced session. The returned identity and active recovery context must match before success is shown. Provider response details and credentials are not echoed into the interface. The existing approved root redirect is retained.

## Executed verification

| Check | Result |
| --- | --- |
| Full automated application suite | **67/67 passed**, including 18 focused auth-flow checks and the existing document/workflow tests |
| Production build | **Passed** through the Sites build helper; Vite 6.0.5, 1,657 modules |
| Account browser review | Desktop and 390 × 844 phone-frame layout; sign-in/signup controls; inline errors; show/hide; confirmation and resend; manual email entry; reset request; recovery mismatch and completion |
| Document browser review | First folder with default title; document-type selector and enabled/disabled chooser; filename search and category filtering; clearing filters; phone menu Escape/focus return |
| Browser file interaction | A synthetic PDF passed through the new chooser, displayed as saved in the intended category, and downloaded with bytes matching the original |
| Integrated application entry | The normal real-client entry rendered the new signed-out screen |
| Packaging hygiene | Temporary QA pages were removed; the production bundle contains no QA route, synthetic adapter or sample password marker |

Browser form submissions and document operations used temporary, isolated component adapters. They did not send real authentication emails, change passwords or write files to the live database. The 390-pixel iframe checks verify responsive layout in the available browser, not a physical iPhone/Safari test. The earlier live database and real Storage verification remains recorded separately in [VERIFICATION_PERSONAL_DOCUMENTS.md](VERIFICATION_PERSONAL_DOCUMENTS.md); it was not repeated for this UI release.

The auth tests cover early recovery events, component remounts, stale initial reads, session changes, invalid email links, incomplete responses, neutral errors and cooldown behavior. A deferred identity-switch regression proves that a replacement account's token cannot be used for the recovery password write.

## Remaining boundaries

External confirmation-email delivery and the complete emailed password-reset journey remain unverified. Email delivery depends on the project's existing mail configuration and limits. No provider, redirect or authentication configuration was changed by this release.

The Site remains owner-private; another pharmacist requires Site access as well as an application account. Professional credentials are not verified by signup. Use fictional TEST labels and sample documents only. Existing production requirements remain in [PRODUCTION_BACKLOG.md](PRODUCTION_BACKLOG.md).

Publication is tracked by the native Sites deployment result and the existing draft pull request, which records the published source commit. This file records the checks completed before packaging.
