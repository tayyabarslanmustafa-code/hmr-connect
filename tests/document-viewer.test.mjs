import test from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { ViewerError, VIEWER_LIMITS, PDFJS_VERSION, createPdfPageRenderer, documentPreviewKind, extractPageText, friendlyViewerError, nearbyPageNumbers, openDocumentPreview, openImagePreview, openPdfPreview, pdfDocumentOptions, validateViewerBlob, viewerCanvasLayout } from '../src/document-viewer.js'

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const flush = () => new Promise(resolve => setImmediate(resolve))
const pdfBlob = () => new Blob(['%PDF-1.7\nTEST synthetic preview'], { type: 'application/pdf' })
const pngBlob = () => new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aH9sAAAAASUVORK5CYII=', 'base64')], { type: 'image/png' })
const fileFor = blob => ({ id: 'test-document', fileName: 'TEST document.pdf', sizeBytes: blob.size, mimeType: blob.type })
const canvas = () => ({ width: 0, height: 0, style: {} })
function replaceGlobal(t, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key])
}
function fakeEngine(pdf, { error = null, pending = null } = {}) {
  const state = { destroyed: 0, options: null, started: deferred() }
  const engine = { AnnotationMode: { ENABLE: 1 }, getDocument(options) {
    state.options = options; state.started.resolve()
    return { promise: pending || (error ? Promise.reject(error) : Promise.resolve(pdf)), async destroy() { state.destroyed++ } }
  } }
  return { state, engineLoader: async () => engine }
}
const hasCode = code => error => error.code === code

test('private Blob validation catches stale metadata, empty or oversized files and routes only supported previews', () => {
  const blob = pdfBlob(), document = fileFor(blob)
  assert.equal(validateViewerBlob(blob, document), 'pdf')
  assert.equal(documentPreviewKind({ mimeType: 'image/png' }), 'image')
  assert.equal(documentPreviewKind({ mimeType: 'image/jpeg' }), 'image')
  for (const mimeType of ['image/svg+xml', 'text/html', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']) assert.equal(documentPreviewKind({ mimeType }), 'download')
  assert.throws(() => validateViewerBlob(blob, { ...document, sizeBytes: blob.size + 1 }), hasCode('FILE_CHANGED'))
  assert.throws(() => validateViewerBlob(blob, { ...document, mimeType: 'image/png' }), hasCode('FILE_CHANGED'))
  assert.throws(() => validateViewerBlob(new Blob([]), { sizeBytes: 0 }), hasCode('FILE_LIMIT'))
  const oversized = new Blob([new Uint8Array(VIEWER_LIMITS.maxFileBytes + 1)])
  assert.throws(() => validateViewerBlob(oversized, { sizeBytes: oversized.size }), hasCode('FILE_LIMIT'))
  const generic = new Blob(['bytes'], { type: 'application/octet-stream' })
  assert.equal(validateViewerBlob(generic, { sizeBytes: generic.size, mimeType: 'application/pdf' }), 'pdf')
})

test('PDF options use supplied private bytes and same-origin auxiliary assets with bounded image memory', () => {
  const bytes = new Uint8Array([1, 2]), base = `https://pharmassist.example/pdfjs-assets/${PDFJS_VERSION}/`
  const options = pdfDocumentOptions(bytes, base)
  assert.equal(options.data, bytes); assert.equal('url' in options, false)
  for (const key of ['cMapUrl', 'standardFontDataUrl', 'wasmUrl', 'iccUrl']) {
    assert.equal(new URL(options[key]).origin, 'https://pharmassist.example')
    assert.ok(options[key].endsWith('/'))
  }
  assert.equal(options.enableXfa, false); assert.equal(options.disableWorkerRendering, true)
  assert.equal(options.maxImageSize, 40_000_000); assert.ok(options.canvasMaxAreaInBytes <= 32_000_000)
  assert.equal(options.isImageDecoderSupported, false)
})

test('page layouts preserve aspect ratio while bounding canvas pixels, CSS edges and pathological geometry', () => {
  for (const [width, height, availableWidth, zoom, pixelRatio] of [[595,842,1200,3,4],[100,5000,1800,3,2],[5000,100,1800,3,2],[40000,50000,160,1,1]]) {
    const result = viewerCanvasLayout(width, height, { availableWidth, zoom, pixelRatio })
    assert.ok(result.width * result.height <= VIEWER_LIMITS.maxCanvasPixels)
    assert.ok(Math.max(result.width, result.height) <= VIEWER_LIMITS.maxCanvasEdge)
    assert.ok(Math.max(result.cssWidth, result.cssHeight) <= VIEWER_LIMITS.maxCssEdge)
    assert.ok(result.cssWidth * result.cssHeight <= VIEWER_LIMITS.maxCssPixels + .01)
    assert.ok(Math.abs(result.cssWidth / result.cssHeight - width / height) < .00001)
  }
  assert.equal(viewerCanvasLayout(100, 5000, { availableWidth: 1800, zoom: 3 }).limited, true)
  for (const [width, height] of [[0,1],[-1,5],[Infinity,1],[1,100000],[100001,100001]]) assert.throws(() => viewerCanvasLayout(width, height), hasCode('PAGE_LIMIT'))
  assert.equal(viewerCanvasLayout(600,800,{zoom:99}).zoom, 3)
  assert.equal(viewerCanvasLayout(600,800,{zoom:0}).zoom, .5)
})

test('nearby page navigation remains bounded at document edges', () => {
  assert.deepEqual(nearbyPageNumbers(1,7),[1,2,3,4,5])
  assert.deepEqual(nearbyPageNumbers(4,7),[2,3,4,5,6])
  assert.deepEqual(nearbyPageNumbers(7,7),[3,4,5,6,7])
  assert.deepEqual(nearbyPageNumbers(1,1),[1])
  assert.deepEqual(nearbyPageNumbers(1,0),[])
  assert.ok(nearbyPageNumbers(40,500,200).length <= 5)
})

test('preview failures explain password, invalid PDF and access issues without exposing raw provider content', () => {
  assert.equal(friendlyViewerError({ name: 'PasswordException', message: 'secret string' }).code, 'PASSWORD_REQUIRED')
  assert.equal(friendlyViewerError({ name: 'InvalidPDFException' }).code, 'INVALID_PDF')
  assert.equal(friendlyViewerError({ code: 'FORBIDDEN' }).code, 'ACCESS_DENIED')
  assert.equal(friendlyViewerError({ httpStatus: 401 }).code, 'ACCESS_DENIED')
  const unknown = friendlyViewerError(new Error('PRIVATE TOKEN OR FILE CONTENT'))
  assert.equal(unknown.message.includes('PRIVATE TOKEN'), false)
  const known = new ViewerError('A safe actionable message', 'TEST')
  assert.equal(friendlyViewerError(known), known)
})

test('actual pinned PDF.js reads page count and embedded text from an original PDF without modifying it', async () => {
  const source = await PDFDocument.create(), font = await source.embedFont(StandardFonts.Helvetica)
  source.addPage([595,842]).drawText('TEST referral page one', { x: 40, y: 760, size: 18, font })
  source.addPage([595,842]).drawText('TEST report page two', { x: 40, y: 760, size: 18, font })
  const bytes = await source.save(), blob = new Blob([bytes], { type: 'application/pdf' })
  const engine = await import('pdfjs-dist/legacy/build/pdf.mjs')
  assert.equal(engine.version, PDFJS_VERSION)
  const preview = await openDocumentPreview(blob, fileFor(blob), { engineLoader: async () => engine, assetBase: new URL('../public/pdfjs-assets/6.5.438/', import.meta.url).href })
  try {
    assert.equal(preview.kind, 'pdf'); assert.equal(preview.pageCount, 2)
    assert.match((await preview.readText(1)).text, /TEST referral page one/)
    assert.match((await preview.readText(2)).text, /TEST report page two/)
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), bytes)
  } finally { await preview.destroy() }
  await assert.rejects(() => preview.readText(1), hasCode('ABORTED'))
})

test('invalid signatures never start a PDF worker and Word documents stay download only', async () => {
  const invalid = new Blob(['<html>not a PDF</html>'], { type: 'application/pdf' })
  await assert.rejects(() => openPdfPreview(invalid, { engineLoader: () => assert.fail('bad header must not load PDF.js') }), hasCode('INVALID_PDF'))
  const word = new Blob(['TEST docx'], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
  await assert.rejects(() => openDocumentPreview(word, fileFor(word)), hasCode('DOWNLOAD_ONLY'))
})

test('password protected, corrupt and over-limit PDFs destroy their loading worker before falling back', async () => {
  for (const [error, expected] of [[{ name: 'PasswordException' },'PASSWORD_REQUIRED'],[{ name: 'InvalidPDFException' },'INVALID_PDF']]) {
    const fake = fakeEngine(null, { error })
    await assert.rejects(() => openPdfPreview(pdfBlob(), fake), hasCode(expected))
    assert.equal(fake.state.destroyed, 1)
  }
  const large = fakeEngine({ numPages: VIEWER_LIMITS.maxPdfPages + 1 })
  await assert.rejects(() => openPdfPreview(pdfBlob(), large), hasCode('PAGE_LIMIT'))
  assert.equal(large.state.destroyed, 1)
})

test('closing a PDF while loading destroys the worker and does not return a late document', async () => {
  const pending = deferred(), controller = new AbortController(), fake = fakeEngine(null, { pending: pending.promise })
  const loading = openPdfPreview(pdfBlob(), { ...fake, signal: controller.signal })
  await fake.state.started.promise; controller.abort()
  await assert.rejects(() => loading, hasCode('ABORTED'))
  assert.equal(fake.state.destroyed, 1)
  pending.resolve({ numPages: 1 }); await flush()
  assert.equal(fake.state.destroyed, 1)
})

test('rapid page changes cancel and settle the old render before reusing its canvas; only latest queued page renders', async () => {
  const first = deferred(), started = deferred(), pageCalls = [], renderCalls = [], cleaned = []
  let active = false, cancellations = 0, width = 0, height = 0
  const surface = { style: {}, get width() { return width }, set width(value) { assert.equal(active,false,'must not resize an active render'); width=value }, get height() { return height }, set height(value) { assert.equal(active,false,'must not resize an active render'); height=value } }
  const pdf = { async getPage(number) {
    pageCalls.push(number)
    return {
      getViewport: ({scale}) => ({width: 600*scale,height: 800*scale}), cleanup() { cleaned.push(number) },
      render(options) {
        assert.equal(active,false); renderCalls.push(number); assert.equal(options.canvas,surface)
        if (number === 1) { active=true; started.resolve(); return { promise: first.promise.finally(() => { active=false }), cancel() { cancellations++ } } }
        return { promise: Promise.resolve(), cancel() {} }
      },
    }
  } }
  const renderer = createPdfPageRenderer(pdf)
  const renderingFirst = renderer.render(surface,1), rejectedFirst = assert.rejects(renderingFirst,hasCode('ABORTED'))
  await started.promise
  const renderingSecond = renderer.render(surface,2), rejectedSecond = assert.rejects(renderingSecond,hasCode('ABORTED'))
  const renderingLast = renderer.render(surface,3)
  await flush(); assert.deepEqual(renderCalls,[1]); assert.ok(cancellations >= 1)
  first.reject({ name:'RenderingCancelledException' })
  await rejectedFirst; await rejectedSecond; await renderingLast
  assert.deepEqual(pageCalls,[1,3]); assert.deepEqual(renderCalls,[1,3]); assert.deepEqual(cleaned,[1,3])
  await renderer.destroy(); assert.equal(surface.width,0); assert.equal(surface.height,0)
})

test('closing during a deferred page lookup prevents canvas mutation and still cleans the page', async () => {
  const pending = deferred(), started = deferred(), surface = canvas(); let cleaned = 0, rendered = 0
  const renderer = createPdfPageRenderer({ getPage() { started.resolve(); return pending.promise } })
  const rendering = renderer.render(surface,1), rejected = assert.rejects(rendering,hasCode('ABORTED'))
  await started.promise; const closing = renderer.destroy()
  pending.resolve({ cleanup() { cleaned++ }, render() { rendered++ }, getViewport() { return { width:600,height:800 } } })
  await rejected; await closing
  assert.equal(rendered,0); assert.equal(cleaned,1); assert.equal(surface.width,0)
})

test('page text aborted during getPage never creates a reader and always cleans the resolved page', async () => {
  const pending = deferred(), started = deferred(), controller = new AbortController(); let streams = 0, cleaned = 0
  const fake = fakeEngine({ numPages:1, getPage() { started.resolve(); return pending.promise } })
  const preview = await openPdfPreview(pdfBlob(),fake)
  const reading = preview.readText(1,{signal:controller.signal}), rejected = assert.rejects(reading,hasCode('ABORTED'))
  await started.promise; controller.abort()
  pending.resolve({ streamTextContent() { streams++ }, cleanup() { cleaned++ } })
  await rejected; assert.equal(streams,0); assert.equal(cleaned,1)
  await preview.destroy()
})

test('embedded text is plain text, bounded and cancels a reader on truncation', async () => {
  let cancelled = 0, released = 0, calls = 0
  const reader = { async read() { calls++; return {done:false,value:{items:[{str:'<script>TEST</script>',hasEOL:true},{str:'A'.repeat(1000)}]}} }, async cancel() { cancelled++ }, releaseLock() { released++ } }
  const result = await extractPageText(reader,{limit:60})
  assert.equal(result.truncated,true); assert.ok(result.text.startsWith('<script>TEST</script>\n'))
  assert.ok(result.text.length <= 60); assert.equal(cancelled,1); assert.equal(released,1); assert.equal(calls,1)
})

test('an already-aborted text request cancels and releases its reader without reading', async () => {
  const controller = new AbortController(); controller.abort(); let cancelled = 0, released = 0
  await assert.rejects(() => extractPageText({ read() { assert.fail('must not read an aborted stream') }, async cancel() { cancelled++ }, releaseLock() { released++ } },{signal:controller.signal}),hasCode('ABORTED'))
  assert.equal(cancelled,1); assert.equal(released,1)
})

test('aborting a pending text stream closes it and never exposes the eventual text', async () => {
  const controller = new AbortController(); let cancelled = 0
  const stream = new ReadableStream({ cancel() { cancelled++ } }), reader = stream.getReader()
  const reading = extractPageText(reader,{signal:controller.signal}), rejected = assert.rejects(reading,hasCode('ABORTED'))
  controller.abort(); await rejected
  assert.equal(cancelled,1); assert.equal(stream.locked,false)
})

test('image preview applies browser orientation once, paints white, preserves bytes and releases its pixel buffer', async t => {
  const blob = pngBlob(), bytes = await blob.arrayBuffer(), controller = new AbortController(), calls = []; let closed = 0
  replaceGlobal(t,'createImageBitmap',async (received,options) => {
    assert.equal(received,blob); assert.deepEqual(options,{imageOrientation:'from-image'})
    return {width:2400,height:3200,close() {closed++}}
  })
  const surface = {...canvas(), getContext(type,options) { assert.equal(type,'2d'); assert.equal(options.alpha,false); return {set fillStyle(value) {calls.push(['fill',value])},fillRect() {calls.push(['white'])},drawImage() {calls.push(['image'])}} }}
  const preview = await openImagePreview(blob,{signal:controller.signal})
  const layout = await preview.renderPage(surface,1,{availableWidth:1000,zoom:2,pixelRatio:2})
  assert.deepEqual(calls,[['fill','#ffffff'],['white'],['image']]); assert.ok(layout.width*layout.height <= VIEWER_LIMITS.maxCanvasPixels)
  assert.deepEqual(await blob.arrayBuffer(),bytes)
  controller.abort(); assert.equal(closed,1); assert.equal(surface.width,0); assert.equal(surface.height,0)
  await assert.rejects(() => preview.renderPage(surface,1),hasCode('ABORTED'))
})

test('cancelled image decoding closes a bitmap that resolves after the viewer is gone', async t => {
  const pending = deferred(), started = deferred(), controller = new AbortController(); let closed = 0
  replaceGlobal(t,'createImageBitmap',() => {started.resolve();return pending.promise})
  const opening = openImagePreview(pngBlob(),{signal:controller.signal}), rejected = assert.rejects(opening,hasCode('ABORTED'))
  await started.promise; controller.abort(); await rejected
  pending.resolve({width:1,height:1,close() {closed++}}); await flush()
  assert.equal(closed,1)
})

test('image signatures and decoded dimensions prevent unsafe or oversized image canvases', async t => {
  let decoded = 0, closed = 0
  replaceGlobal(t,'createImageBitmap',async () => {decoded++;return {width:12000,height:12000,close() {closed++}}})
  await assert.rejects(() => openImagePreview(new Blob(['<svg><script/></svg>'],{type:'image/png'})))
  assert.equal(decoded,0)
  await assert.rejects(() => openImagePreview(pngBlob()),hasCode('IMAGE_LIMIT'))
  assert.equal(decoded,1); assert.equal(closed,1)
})

test('HTML image fallback revokes temporary object URLs on decode failure and abort', async t => {
  replaceGlobal(t,'createImageBitmap',undefined)
  const revoked = [], started = deferred(); let attempt = 0
  t.mock.method(URL,'createObjectURL',() => `blob:private-${++attempt}`)
  t.mock.method(URL,'revokeObjectURL',url => revoked.push(url))
  replaceGlobal(t,'Image',class { set src(value) { if (!value) return; if (attempt===1) queueMicrotask(() => this.onerror?.()); else started.resolve() } })
  await assert.rejects(() => openImagePreview(pngBlob()),hasCode('UNSUPPORTED_IMAGE'))
  const controller = new AbortController(), opening = openImagePreview(pngBlob(),{signal:controller.signal}), rejected = assert.rejects(opening,hasCode('ABORTED'))
  await started.promise; controller.abort(); await rejected
  assert.deepEqual(revoked,['blob:private-1','blob:private-2'])
})
