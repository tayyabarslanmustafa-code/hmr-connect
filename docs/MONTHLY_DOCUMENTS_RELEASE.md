# Build 0.10 — Monthly document organization

Release date: 11 December 2026 (Australia/Melbourne).

## User behavior

**Documents by month** is available from the personal sidebar and a visible button on **My HMR folders**. It shows confirmed saved files across the signed-in account’s HMR folders. Each row names its folder and reference and has **Open HMR folder**, View/Download and the existing explicit review action. The default signed-in screen remains the folder index.

Saved documents inside each HMR folder use the same panel and month grouping. A **Month / year** selector combines with document-type buttons and filename/type search. Month choices and counts come from the full current scope; the result count describes the filtered list. **Clear file filters** resets all three filters.

Month headings are newest first, such as **December 2026**, **November 2026**, **January 2026** and **December 2025**. Years remain distinct. Rows within a month are newest first, with deterministic ID ordering for equal saved timestamps.

## Date contract

- Use a valid `finalizedAt` timestamp first, otherwise a valid `createdAt` timestamp.
- Resolve calendar months using `Australia/Melbourne`, including daylight-saving changes, independently of browser or server local time.
- Require an explicit timezone and a real calendar date. Malformed, missing and zone-less timestamps do not become the current date or the Unix epoch.
- Place records without a usable date under **Date unavailable**, last.
- Include only `status === 'ready'`. Incomplete uploads retain their separate recovery controls.
- Use the saved/upload completion date, not the date written in the referral, consent form, report or scan. Reviewing a file does not change its month.
- Retain original document objects and return new group arrays without mutating input records.

The caller scopes records to the signed-in account and known owned HMR folders. Month grouping does not change file ownership or provide an alternate way to fetch bytes.

## Navigation and recovery

Changing account, folder or view resets month, category and filename filters. Creating a folder from the monthly view opens the new folder. Confirmed uploads clear file filters without switching the current location, so an older-month or type filter cannot hide a newly saved file. The existing guarded refresh path also clears these filters when it discovers an uncertain upload has already been saved.

View, Download and Review keep the existing session, lifetime, document-ID/HMR-ID and review-version checks. Global action labels include folder context to distinguish matching filenames. The viewer also receives the owning folder label and reference as read-only context.

## Executed verification

- **128/128 automated tests passed**, including eight new month tests plus the existing Auth/recovery, upload/ownership/review, scanner/PDF, viewer cancellation and workflow suites.
- Month tests cover Melbourne month/year rollover, +10/+11 offsets, DST ordering, finalization preference and creation fallback, malformed dates, separate years, ready-only groups, stable ties, sub-millisecond order, immutability and identical output under UTC, Los Angeles and Tokyo host timezones.
- The official Sites production build passed with **1,848 modules**. The connected-entry build check verified that base, connected and personal workspace styles remain in the production preload list.
- Browser QA used the real production entry, React components, adapter and generated CSS, with only the Supabase transport replaced in an isolated build outside the repository. All generated stylesheets matched the production output byte-for-byte. The local fixture contained two fictional HMR folders, seven ready files, a reserved upload, matching filenames in different folders, a Melbourne midnight/month boundary, distinct years and one unusable date.
- The global view showed five correctly ordered groups and seven ready files. The reserved file appeared only under **Uploads to finish** inside its folder. A file finalized on 30 November UTC appeared under 1 December in Melbourne.
- November + Reports produced one matching file; a non-matching filename produced the no-results state. Clear filters restored the full scope. Month choices retained full-scope counts while other filters changed.
- Reviewing the November report from the global view updated that exact folder’s record while leaving it in November. Opening its HMR folder selected the correct folder and reset all file filters.
- An actual synthetic PDF passed through the existing reserve/check/upload/finalize adapter flow in the local transport fixture while November, Consent and filename filters were active. After confirmation, all filters cleared, the new December report appeared, the folder count rose from four to five and the global count rose from seven to eight.
- The final viewer opened the selected cross-folder PDF, showed its owning HMR label/reference and rendered its embedded text. At 320px the dialog had no horizontal overflow and the action footer stayed within the 844px viewport. Closing restored focus to the exact folder-qualified View button.
- The unmodified production sign-in entry loaded with all three required stylesheets at 320px.
- Creating a fictional folder from the monthly view opened the created folder and its empty saved-file state.
- Global monthly layout checks at **320, 390, 768, 1024 and 1440px** found no page horizontal overflow. The month selector was 48px high, file/folder action targets were at least 44px high and search text was 16px. Long folder names wrapped inside the rows.

## Scope

No database migration, schema, storage-path, file-byte, dependency, account, permission or audience changes are included. Existing saved records are organized from their existing metadata when loaded; no copying or re-uploading is required. The Site retains its owner-private sample-workspace audience.

Hosted SQL and live Supabase Storage checks were not rerun for this presentation-only change. The local browser fixture verifies UI integration and adapter behavior, not a new end-to-end hosted account session. Physical iPhone/iPad/Android and Safari checks remain device verification; the responsive checks above used Chromium. Existing viewer/scanner and production-patient-data limitations remain as documented in earlier release records.
