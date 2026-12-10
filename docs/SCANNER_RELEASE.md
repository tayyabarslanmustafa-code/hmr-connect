# Build 0.7 — Camera documents to PDF

## User flow

Inside a personal HMR folder, choose a document category and select **Scan document**. The scanner offers a single-photo **Take photo** control and a separate multiple-photo import control. Photographs become ordered PDF pages. The user can review the pages, rotate them in quarter turns, move them earlier or later, remove unwanted pages and choose a PDF filename.

The scanner can download a local PDF or hand the PDF to the existing folder upload flow. It captures the selected account, folder and category when opened. The save action must still have current access to that captured destination. No schema, Storage-policy or authentication configuration change is required.

This remains the existing synthetic development workspace. Only fictional TEST labels and sample documents are authorized. It is not a rollout for identifiable patient records.

## Conversion and limits

| Item | Behavior |
| --- | --- |
| Pages per PDF | 1–20 |
| Input photo size | At most 20 MiB per photo |
| Input dimensions | At most 40 megapixels; neither side above 12,000 pixels |
| Normalized page | JPEG, long edge at most 2,000 pixels, white background, quality 0.88 |
| Supported input | JPEG, PNG and still WebP; HEIC/HEIF only if the browser can decode it |
| Unsupported input | PDFs go through ordinary upload; SVG, GIF, animated WebP and unsupported/malformed image contents are rejected |
| Page layout | One photo per portrait A4 PDF page, proportional fit, 24-point margins |
| Combined normalized photos | At most 20 MiB before PDF generation |
| Final PDF | At most 20 MiB, application/pdf, filename at most 180 characters including .pdf |
| Text | Image-based pages; no OCR, searchable text layer, document tagging or clinical interpretation |
| Page edges | No automatic cropping, document-edge detection or perspective correction |

Input declarations and signatures are checked before decoding. Header dimensions are checked when available, and decoded dimensions are checked again. EXIF orientation is handled by the browser during image decoding. Each image is drawn onto a white canvas and resized before JPEG encoding. JPEG application/comment segments and trailing bytes are removed from normalized images before embedding. No patient labels, source filenames or location metadata are added to PDF document metadata.

The PDF dependency is pinned at pdf-lib 1.17.1, bundled with the app and loaded only when needed. Photo processing is sequential. Cancellation ignores late work and releases image/preview resources. This describes application behavior; browsers may manage Blob backing storage themselves.

## Saving and recovery

Photos and generated files are not sent to an outside conversion service. The application does not persist scan drafts in localStorage or IndexedDB. Only an explicit folder-save action hands the generated File to the existing reserve/check/upload/finalize pipeline.

An accepted save retains the PDF File in that pipeline's in-memory retry slot. Uncertain responses do not cause a second reservation or overwrite a ready file. The interface reports **Saved** only after finalization confirms the expected MIME type and byte size. Closing the scanner, signing out, changing accounts or losing access clears its local previews; the accepted upload has the same lifecycle and recovery rules as an ordinary document upload.

## Verification

| Check | Result |
| --- | --- |
| Full automated application suite | **86/86 passed**, including 19 scanner tests and all 67 existing auth/document/workflow tests |
| Real PDF assembly/readback tests | Passed page order, every quarter-turn transform, A4 bounds, filename rules, metadata removal, cancellation and final size including serialization overhead |
| Desktop browser capture/import flow | Passed camera-input attributes, multiple-photo selection, recoverable corrupt-image feedback, page rotation and reordering, filename normalization, close/keep confirmation, local download and folder-save handoff |
| Generated/saved/downloaded PDF | **Identical bytes**: 320,913-byte, 3-page A4 PDF saved through the isolated document adapter under Consent forms |
| Rendered PDF content | Visually confirmed rotated/reordered first page, upright EXIF-oriented second page and white-background transparent PNG third page; no corners clipped |
| PDF document metadata | No Info metadata dictionary in the actual browser-generated sample |
| Phone layout at 390 × 844 | Passed capture/import controls, full-width page preview, remove-page action, filename validation, modal keyboard containment and focus restoration; no horizontal overflow; minimum button height 44 pixels |
| Interrupted PDF upload | Passed synthetic first-upload failure, retained generated PDF and retry; one reservation and one resulting saved Reports document |
| Discard scan | Passed discard warning, Keep scanning, confirmed discard, and reopening with zero retained pages |
| Desktop modal geometry | Verified 940-pixel width after correcting stylesheet-order specificity |
| Filename error placement | Verified the phone error appears beside its field, is linked through aria-describedby and returns focus to that field |
| Normal application entry | Real configured client rendered the expected signed-out account screen after scanner checks |
| Production build | **Passed** through the Sites build helper: Vite 6.0.5, 1,841 modules, separate lazy PDF chunk |

The byte-match sample SHA-256 was `acc507e5e1a4f93d45a484b1eedde570a5c840947c57656c930139c324b5fa3e`. The checks used synthetic content; the sample is not a patient record.

The browser check uses isolated component adapters and synthetic photos. It does not create live accounts, send authentication emails or write test files to the live database. The previously executed real Storage authorization/byte checks are recorded separately in [VERIFICATION_PERSONAL_DOCUMENTS.md](VERIFICATION_PERSONAL_DOCUMENTS.md).

## Device boundary

The native capture input requests an outward-facing camera. The browser and device decide whether to open the camera or a picker; the separate photo-import option remains available. A physical iPhone/Android camera, operating-system permission prompts, mobile browser memory pressure and physical-device download behavior require device confirmation. A responsive desktop-browser iframe is not a physical-device test.

## Primary implementation references

- [W3C HTML Media Capture](https://www.w3.org/TR/html-media-capture/): capture is a camera-facing preference.
- [MDN file input](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input/file): capture, accept and multiple attributes.
- [MDN createImageBitmap](https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap): orientation-aware image decoding.
- [HTML canvas serialization](https://html.spec.whatwg.org/multipage/canvas.html#serialising-bitmaps-to-a-file): canvas export behavior.
- [PDF-LIB PDFDocument](https://pdf-lib.js.org/docs/api/classes/pdfdocument): JPEG embedding and PDF serialization.
- [WAI-ARIA modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/): focus placement, containment and restoration.
