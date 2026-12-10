import { inspectScanImage } from './document-scanner.js'

export const PDFJS_VERSION = '6.5.438'
export const VIEWER_LIMITS = Object.freeze({ maxFileBytes: 20 * 1024 * 1024, maxPdfPages: 500, maxCanvasPixels: 8_000_000, maxCanvasEdge: 8192, maxCssEdge: 16000, maxCssPixels: 40_000_000, maxImagePixels: 40_000_000, maxImageEdge: 12000, maxPageText: 50000, minZoom: .5, maxZoom: 3, maxDeviceScale: 2 })
export class ViewerError extends Error {
  constructor(message, code = 'VIEWER_ERROR') { super(message); this.name = 'ViewerError'; this.code = code }
}
const abortError = () => new ViewerError('Document preview was closed.', 'ABORTED')
const checkAbort = signal => { if (signal?.aborted) throw abortError() }
export const isViewerCancellation = error => ['ABORTED', 'RenderingCancelledException', 'AbortException', 'AbortError'].includes(error?.code) || ['RenderingCancelledException', 'AbortException', 'AbortError'].includes(error?.name)
export function friendlyViewerError(error) {
  if (error instanceof ViewerError) return error
  if (isViewerCancellation(error)) return abortError()
  if (error?.name === 'PasswordException') return new ViewerError('This PDF is password protected. Download the original and open it in your PDF app.', 'PASSWORD_REQUIRED')
  if (error?.code === 'INPUT_TOO_LARGE') return new ViewerError('This image is too large to preview on this device. Download the original to view it.', 'IMAGE_LIMIT')
  if (['AUTH_REQUIRED', 'FORBIDDEN', '42501', 'PGRST301', 'PGRST303', 'IDENTITY_MISMATCH'].includes(error?.code) || [401, 403].includes(error?.httpStatus)) return new ViewerError('Access to this file is no longer available. Close the viewer and refresh your workspace.', 'ACCESS_DENIED')
  if (['InvalidPDFException', 'FormatError'].includes(error?.name)) return new ViewerError('This PDF could not be displayed. It may be damaged or use an unsupported format. You can still download the original.', 'INVALID_PDF')
  return new ViewerError('The preview could not be loaded. Try again, or download the original file to open it in another app.', 'PREVIEW_FAILED')
}

export function documentPreviewKind(document) {
  if (document?.mimeType === 'application/pdf') return 'pdf'
  if (['image/jpeg', 'image/png'].includes(document?.mimeType)) return 'image'
  return 'download'
}
export function validateViewerBlob(blob, document) {
  if (!(blob instanceof Blob) || !blob.size || blob.size > VIEWER_LIMITS.maxFileBytes) throw new ViewerError('This file is too large or empty. Download the original to open it in another app.', 'FILE_LIMIT')
  if (blob.size !== document?.sizeBytes) throw new ViewerError('The file size has changed. Close the viewer, refresh your folder and try again.', 'FILE_CHANGED')
  if (blob.type && blob.type !== 'application/octet-stream' && blob.type !== document.mimeType) throw new ViewerError('The file type could not be confirmed. Download the original to inspect it.', 'FILE_CHANGED')
  return documentPreviewKind(document)
}
function cancellable(promise, signal, release = () => {}) {
  return new Promise((resolve, reject) => {
    let settled = false
    const cancel = () => { if (!settled) { settled = true; signal?.removeEventListener('abort', cancel); reject(abortError()) } }
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) cancel()
    Promise.resolve(promise).then(value => {
      if (settled) { release(value); return }
      settled = true; signal?.removeEventListener('abort', cancel); resolve(value)
    }, error => { if (!settled) { settled = true; signal?.removeEventListener('abort', cancel); reject(error) } })
  })
}
export function viewerCanvasLayout(width, height, { availableWidth = 800, zoom = 1, pixelRatio = 1 } = {}) {
  if (![width, height].every(value => Number.isFinite(value) && value > 0) || width > 100000 || height > 100000 || Math.max(width / height, height / width) > 50) throw new ViewerError('This page has unsupported dimensions. Download the original to view it.', 'PAGE_LIMIT')
  const safeWidth = Number.isFinite(availableWidth) ? Math.max(160, Math.min(availableWidth, 1800)) : 800
  const safeZoom = Number.isFinite(zoom) ? Math.max(VIEWER_LIMITS.minZoom, Math.min(zoom, VIEWER_LIMITS.maxZoom)) : 1
  const desiredScale = safeWidth / width * safeZoom
  const cssScale = Math.min(desiredScale, VIEWER_LIMITS.maxCssEdge / width, VIEWER_LIMITS.maxCssEdge / height, Math.sqrt(VIEWER_LIMITS.maxCssPixels / (width * height)))
  const cssWidth = width * cssScale, cssHeight = height * cssScale
  const ratio = Number.isFinite(pixelRatio) ? Math.max(1, Math.min(pixelRatio, VIEWER_LIMITS.maxDeviceScale)) : 1
  const outputScale = Math.min(ratio, Math.sqrt(VIEWER_LIMITS.maxCanvasPixels / (cssWidth * cssHeight)), VIEWER_LIMITS.maxCanvasEdge / cssWidth, VIEWER_LIMITS.maxCanvasEdge / cssHeight)
  return { cssWidth, cssHeight, width: Math.max(1, Math.floor(cssWidth * outputScale)), height: Math.max(1, Math.floor(cssHeight * outputScale)), renderScale: cssScale * outputScale, zoom: safeZoom, limited: cssScale < desiredScale }
}
export function nearbyPageNumbers(current, total, count = 5) {
  if (!Number.isSafeInteger(total) || total < 1) return []
  const length = Math.min(Math.max(1, count), 5, total), start = Math.max(1, Math.min(current - Math.floor(length / 2), total - length + 1))
  return Array.from({ length }, (_, index) => start + index)
}

export function pdfDocumentOptions(data, assetBase) {
  return {
    data,
    cMapUrl: `${assetBase}cmaps/`, cMapPacked: true,
    standardFontDataUrl: `${assetBase}standard_fonts/`, wasmUrl: `${assetBase}wasm/`, iccUrl: `${assetBase}iccs/`,
    useWorkerFetch: true, useWasm: true,
    enableXfa: false, disableWorkerRendering: true, enableWebGPU: false,
    isImageDecoderSupported: false, maxImageSize: VIEWER_LIMITS.maxImagePixels,
    canvasMaxAreaInBytes: VIEWER_LIMITS.maxCanvasPixels * 4,
    disableAutoFetch: true, disableStream: true, disableRange: true,
    stopAtErrors: true, verbosity: 0,
  }
}
let enginePromise
async function loadPdfEngine() {
  // The legacy distribution supplies standard-library shims needed on older phones.
  if (!enginePromise) enginePromise = Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')]).then(([engine, worker]) => {
    if (engine.version !== PDFJS_VERSION) throw new ViewerError('The PDF viewer needs a refresh. Reload Pharmassist and try again.', 'ENGINE_VERSION')
    engine.GlobalWorkerOptions.workerSrc = worker.default
    return engine
  }).catch(error => { enginePromise = null; throw error })
  return enginePromise
}
function localAssetBase() {
  const appBase = new URL(import.meta.env?.BASE_URL || '/', globalThis.location?.origin || 'http://localhost')
  return new URL(`pdfjs-assets/${PDFJS_VERSION}/`, appBase).href
}
function sizeCanvas(canvas, layout) {
  canvas.width = layout.width; canvas.height = layout.height
  if (canvas.style) { canvas.style.width = `${layout.cssWidth}px`; canvas.style.height = `${layout.cssHeight}px` }
}
function clearCanvas(canvas) { if (canvas) { canvas.width = 0; canvas.height = 0 } }

/** Serialize render tasks so a canvas is never reused until the old task has stopped. */
export function createPdfPageRenderer(pdf, { annotationMode = 1 } = {}) {
  let closed = false, sequence = 0, activeTask = null, tail = Promise.resolve(), currentCanvas = null
  return {
    render(canvas, pageNumber, options = {}) {
      const request = ++sequence
      activeTask?.cancel()
      const run = tail.catch(() => {}).then(async () => {
        let page = null, task = null
        const current = () => !closed && request === sequence && !options.signal?.aborted
        const cancel = () => { if (request === sequence) activeTask?.cancel() }
        if (!current()) throw abortError()
        options.signal?.addEventListener('abort', cancel, { once: true })
        try {
          page = await pdf.getPage(pageNumber)
          if (!current()) throw abortError()
          const natural = page.getViewport({ scale: 1 })
          const layout = viewerCanvasLayout(natural.width, natural.height, options)
          currentCanvas = canvas; sizeCanvas(canvas, layout)
          const viewport = page.getViewport({ scale: layout.renderScale })
          task = page.render({ canvas, viewport, annotationMode, background: '#ffffff', intent: 'display' })
          activeTask = task
          await task.promise
          if (!current()) throw abortError()
          return layout
        } catch (error) { throw friendlyViewerError(error) }
        finally { options.signal?.removeEventListener('abort', cancel); if (activeTask === task) activeTask = null; page?.cleanup() }
      })
      tail = run
      return run
    },
    async destroy() { if (closed) return; closed = true; sequence += 1; activeTask?.cancel(); await tail.catch(() => {}); clearCanvas(currentCanvas); currentCanvas = null },
  }
}

export async function extractPageText(reader, { signal, limit = VIEWER_LIMITS.maxPageText } = {}) {
  let text = '', truncated = false
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    if (signal?.aborted) { await reader.cancel(); throw abortError() }
    while (true) {
      checkAbort(signal)
      const { value, done } = await cancellable(reader.read(), signal)
      if (done) break
      for (const item of value?.items || []) {
        if (typeof item.str !== 'string') continue
        const part = item.str.replace(/\u0000/g, '') + (item.hasEOL ? '\n' : ' ')
        if (text.length + part.length > limit) { text += part.slice(0, Math.max(0, limit - text.length)); truncated = true; break }
        text += part
      }
      if (truncated) { await reader.cancel(); break }
    }
    checkAbort(signal)
    return { text: text.trim(), truncated }
  } finally { signal?.removeEventListener('abort', cancel); reader.releaseLock?.() }
}

export async function openPdfPreview(blob, { signal, engineLoader = loadPdfEngine, assetBase = localAssetBase() } = {}) {
  checkAbort(signal)
  let task = null, renderer = null, destroyed = false, pdf = null
  const readers = new Set()
  const destroy = async () => {
    if (destroyed) return
    destroyed = true; signal?.removeEventListener('abort', abort)
    for (const reader of readers) { try { void reader.cancel().catch(() => {}) } catch {} }
    readers.clear()
    await Promise.allSettled([renderer?.destroy(), task?.destroy()])
  }
  const abort = () => { void destroy() }
  signal?.addEventListener('abort', abort, { once: true })
  try {
    const header = new TextDecoder('latin1').decode(await cancellable(blob.slice(0, 1024).arrayBuffer(), signal))
    if (!header.includes('%PDF-')) throw new ViewerError('This file does not contain a readable PDF. Download the original to inspect it.', 'INVALID_PDF')
    const engine = await cancellable(engineLoader(), signal)
    const bytes = new Uint8Array(await cancellable(blob.arrayBuffer(), signal))
    checkAbort(signal)
    task = engine.getDocument(pdfDocumentOptions(bytes, assetBase))
    pdf = await cancellable(task.promise, signal)
    if (destroyed) throw abortError()
    if (!Number.isSafeInteger(pdf.numPages) || pdf.numPages < 1 || pdf.numPages > VIEWER_LIMITS.maxPdfPages) throw new ViewerError('This document has too many pages for in-app preview. Download the original to view it in a PDF app.', 'PAGE_LIMIT')
    // Canvas appearances may include signatures or form values; no interactive layers are created.
    renderer = createPdfPageRenderer(pdf, { annotationMode: engine.AnnotationMode?.ENABLE ?? 1 })
    return {
      kind: 'pdf', pageCount: pdf.numPages,
      renderPage: (canvas, pageNumber, options) => renderer.render(canvas, pageNumber, options),
      async readText(pageNumber, options = {}) {
        checkAbort(signal); checkAbort(options.signal)
        if (destroyed) throw abortError()
        const page = await pdf.getPage(pageNumber)
        let reader = null
        try {
          checkAbort(signal); checkAbort(options.signal)
          if (destroyed) throw abortError()
          reader = page.streamTextContent({ includeMarkedContent: false }).getReader(); readers.add(reader)
          return await extractPageText(reader, options)
        } finally { readers.delete(reader); page.cleanup() }
      },
      destroy,
    }
  } catch (error) { await destroy(); throw friendlyViewerError(error) }
}

async function decodeViewerImage(blob, signal) {
  const header = new Uint8Array(await cancellable(blob.slice(0, 256 * 1024).arrayBuffer(), signal))
  const format = inspectScanImage(header)
  if (!['jpeg', 'png'].includes(format.format)) throw new ViewerError('This image format cannot be displayed here. Download the original to view it.', 'UNSUPPORTED_IMAGE')
  if (typeof globalThis.createImageBitmap === 'function') {
    try {
      const bitmap = await cancellable(createImageBitmap(blob, { imageOrientation: 'from-image' }), signal, image => image.close())
      return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
    } catch (error) { checkAbort(signal); if (isViewerCancellation(error)) throw error }
  }
  return new Promise((resolve, reject) => {
    if (typeof globalThis.Image !== 'function') { reject(new ViewerError('This browser could not open the image. Download the original instead.', 'UNSUPPORTED_IMAGE')); return }
    const image = new Image(), url = URL.createObjectURL(blob)
    let settled = false, closed = false
    const close = () => { if (closed) return; closed = true; image.onload = null; image.onerror = null; image.src = ''; URL.revokeObjectURL(url); signal?.removeEventListener('abort', abort) }
    const abort = () => { if (!settled) { settled = true; close(); reject(abortError()) } }
    image.onload = () => { if (settled) return; settled = true; signal?.removeEventListener('abort', abort); resolve({ image, width: image.naturalWidth, height: image.naturalHeight, close }) }
    image.onerror = () => { if (settled) return; settled = true; close(); reject(new ViewerError('This image could not be displayed. Try downloading the original.', 'UNSUPPORTED_IMAGE')) }
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) { abort(); return }
    image.decoding = 'async'; image.src = url
  })
}

export async function openImagePreview(blob, { signal } = {}) {
  checkAbort(signal)
  const source = await decodeViewerImage(blob, signal)
  let closed = false
  const canvases = new Set()
  const destroy = () => { if (closed) return; closed = true; source.close(); for (const canvas of canvases) clearCanvas(canvas); canvases.clear(); signal?.removeEventListener('abort', destroy) }
  signal?.addEventListener('abort', destroy, { once: true })
  if (signal?.aborted) { destroy(); throw abortError() }
  if (!Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height) || source.width < 1 || source.height < 1 || source.width * source.height > VIEWER_LIMITS.maxImagePixels || Math.max(source.width, source.height) > VIEWER_LIMITS.maxImageEdge) { destroy(); throw new ViewerError('This image is too large to preview on this device. Download the original to view it.', 'IMAGE_LIMIT') }
  return {
    kind: 'image', pageCount: 1,
    async renderPage(canvas, _pageNumber, options = {}) {
      checkAbort(signal); checkAbort(options.signal)
      if (closed) throw abortError()
      const layout = viewerCanvasLayout(source.width, source.height, options)
      canvases.add(canvas); sizeCanvas(canvas, layout)
      const context = canvas.getContext('2d', { alpha: false })
      if (!context) throw new ViewerError('This browser could not display the image. Download the original instead.', 'UNSUPPORTED_IMAGE')
      context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(source.image, 0, 0, canvas.width, canvas.height)
      return layout
    },
    destroy,
  }
}

export async function openDocumentPreview(blob, document, options = {}) {
  checkAbort(options.signal)
  const kind = validateViewerBlob(blob, document)
  if (kind === 'pdf') return openPdfPreview(blob, options)
  if (kind === 'image') return openImagePreview(blob, options)
  throw new ViewerError('Download this document to open it in a compatible app.', 'DOWNLOAD_ONLY')
}
