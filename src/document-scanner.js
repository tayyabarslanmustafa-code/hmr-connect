/** Local photo normalization and PDF assembly. No uploads or browser persistence. */
const MiB = 1024 * 1024
export const SCAN_LIMITS = Object.freeze({ maxPages: 20, maxInputBytes: 20 * MiB, maxOutputBytes: 20 * MiB, maxTotalImageBytes: 20 * MiB, maxLongEdge: 2000, maxSourcePixels: 40_000_000, maxSourceEdge: 12000 })
const A4 = Object.freeze({ width: 595.28, height: 841.89, margin: 24 })
const FORMATS = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp', heic: 'heif', heif: 'heif' }
const MIMES = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heif', 'image/heif': 'heif' }
const CANONICAL_MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heif: 'image/heic' }

export class ScanError extends Error {
  constructor(message, code = 'SCAN_ERROR') { super(message); this.name = 'ScanError'; this.code = code }
}
const aborted = () => new ScanError('Scanning was cancelled.', 'ABORTED')
const checkAbort = signal => { if (signal?.aborted) throw aborted() }

/** Late browser work is discarded, and late image bitmaps are closed after abort. */
function cancellable(promise, signal, release = () => {}) {
  return new Promise((resolve, reject) => {
    let done = false
    const cancel = () => { if (!done) { done = true; signal?.removeEventListener('abort', cancel); reject(aborted()) } }
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) cancel()
    Promise.resolve(promise).then(value => {
      if (done) { release(value); return }
      done = true; signal?.removeEventListener('abort', cancel); resolve(value)
    }, error => { if (!done) { done = true; signal?.removeEventListener('abort', cancel); reject(error) } })
  })
}
const nextTask = signal => cancellable(new Promise(resolve => setTimeout(resolve, 0)), signal)

export function normalizeScanFileName(value = 'Scanned document.pdf') {
  if (typeof value !== 'string') throw new ScanError('Enter a name for your PDF.', 'INVALID_FILENAME')
  const base = value.trim().replace(/\.pdf$/i, '').trim()
  if (!base || /^\.+$/.test(base) || /[\x00-\x1f\x7f/\\<>:"|?*]/.test(base)) throw new ScanError('Use a PDF name without folder separators or special filename characters.', 'INVALID_FILENAME')
  const name = `${base}.pdf`
  if (name.length > 180) throw new ScanError('Keep the PDF filename within 180 characters, including .pdf.', 'INVALID_FILENAME')
  return name
}

export function validateScanInput(file) {
  if (!file || typeof file.slice !== 'function' || typeof file.arrayBuffer !== 'function' || !Number.isSafeInteger(file.size) || file.size <= 0) throw new ScanError('Choose a non-empty photo to add a page.', 'INVALID_IMAGE')
  if (file.size > SCAN_LIMITS.maxInputBytes) throw new ScanError('This photo is larger than 20 MiB. Choose a smaller photo or take a new picture at a lower resolution.', 'INPUT_TOO_LARGE')
  const type = String(file.type || '').toLowerCase(), name = String(file.name || '')
  const extension = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase()
  const fromName = extension ? FORMATS[extension] : null
  const fromType = MIMES[type]
  if (extension && !fromName || type && type !== 'application/octet-stream' && !fromType || !fromName && !fromType) throw new ScanError('Choose a JPEG, PNG or WebP photo. HEIC photos work only when your browser can open them. PDFs can be uploaded directly.', 'UNSUPPORTED_IMAGE')
  if (fromName && fromType && fromName !== fromType) throw new ScanError('The photo type does not match its filename. Export it as JPEG or PNG and try again.', 'INVALID_IMAGE')
  return { format: fromType || fromName, originalName: name || 'Captured page' }
}

function sourceDimensions(width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) throw new ScanError('The photo dimensions could not be read. Choose another photo.', 'INVALID_IMAGE')
  if (width > SCAN_LIMITS.maxSourceEdge || height > SCAN_LIMITS.maxSourceEdge || width * height > SCAN_LIMITS.maxSourcePixels) throw new ScanError('This photo has too many pixels to scan on this device. Use a photo below 40 megapixels, with neither side above 12,000 pixels.', 'INPUT_TOO_LARGE')
}

export function scaledScanDimensions(width, height) {
  sourceDimensions(width, height)
  const scale = Math.min(1, SCAN_LIMITS.maxLongEdge / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** Signature checks happen before asking the browser to decode the image. */
export function inspectScanImage(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const text = (offset, length) => String.fromCharCode(...b.subarray(offset, offset + length))
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let result
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    result = { format: 'jpeg' }
    let offset = 2
    while (offset + 4 <= b.length && b[offset] === 0xff) {
      while (b[offset] === 0xff) offset += 1
      const marker = b[offset++]
      if (marker === 0xda || marker === 0xd9) break
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue
      if (offset + 2 > b.length) break
      const length = view.getUint16(offset)
      if (length < 2) throw new ScanError('This JPEG photo is damaged. Choose another photo.', 'INVALID_IMAGE')
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && offset + 7 <= b.length) { result.height = view.getUint16(offset + 3); result.width = view.getUint16(offset + 5); break }
      offset += length
    }
  } else if (b.length >= 24 && b[0] === 0x89 && text(1, 3) === 'PNG' && b[4] === 13 && b[5] === 10 && b[6] === 26 && b[7] === 10 && text(12, 4) === 'IHDR') {
    result = { format: 'png', width: view.getUint32(16), height: view.getUint32(20) }
  } else if (b.length >= 20 && text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') {
    result = { format: 'webp' }
    const chunk = text(12, 4)
    if (chunk === 'VP8X' && b.length >= 30) {
      if (b[20] & 2) throw new ScanError('Choose a still photo instead of an animated WebP image.', 'UNSUPPORTED_IMAGE')
      result.width = 1 + b[24] + (b[25] << 8) + (b[26] << 16); result.height = 1 + b[27] + (b[28] << 8) + (b[29] << 16)
    } else if (chunk === 'VP8 ' && b.length >= 30 && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      result.width = view.getUint16(26, true) & 0x3fff; result.height = view.getUint16(28, true) & 0x3fff
    } else if (chunk === 'VP8L' && b.length >= 25 && b[20] === 0x2f) {
      result.width = 1 + b[21] + ((b[22] & 0x3f) << 8); result.height = 1 + ((b[22] & 0xc0) >> 6) + (b[23] << 2) + ((b[24] & 0x0f) << 10)
    }
  } else if (b.length >= 20 && text(4, 4) === 'ftyp') {
    const length = Math.min(view.getUint32(0), b.length), brands = [text(8, 4)]
    for (let offset = 16; offset + 4 <= length; offset += 4) brands.push(text(offset, 4))
    if (!brands.some(brand => ['avif', 'avis'].includes(brand)) && brands.some(brand => ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand))) result = { format: 'heif' }
  }
  if (!result) throw new ScanError('This file is not a supported photo. Choose a JPEG, PNG or WebP image.', 'UNSUPPORTED_IMAGE')
  if (result.width !== undefined && result.height !== undefined) sourceDimensions(result.width, result.height)
  return result
}

/** Remove all JPEG application/comment segments and trailing bytes after the image. */
export function stripScanJpegMetadata(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) throw new ScanError('A scan page could not be encoded as JPEG.', 'INVALID_IMAGE')
  const parts = [b.subarray(0, 2)]
  let offset = 2, ended = false
  while (offset < b.length) {
    const start = offset
    if (b[offset++] !== 0xff) throw new ScanError('The JPEG page could not be read. Retake this page.', 'INVALID_IMAGE')
    while (b[offset] === 0xff) offset += 1
    const marker = b[offset++]
    if (marker === 0xd9) { parts.push(b.subarray(start, offset)); ended = true; break }
    if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) { parts.push(b.subarray(start, offset)); continue }
    if (offset + 2 > b.length) break
    const length = (b[offset] << 8) + b[offset + 1]
    if (length < 2 || offset + length > b.length) break
    offset += length
    if (!(marker >= 0xe0 && marker <= 0xef || marker === 0xfe)) parts.push(b.subarray(start, offset))
    if (marker === 0xda) {
      const scanStart = offset
      while (offset < b.length) {
        if (b[offset] !== 0xff) { offset += 1; continue }
        const next = b[offset + 1]
        if (next === 0x00 || next >= 0xd0 && next <= 0xd7) { offset += 2; continue }
        break
      }
      parts.push(b.subarray(scanStart, offset))
    }
  }
  if (!ended) throw new ScanError('The photo did not finish encoding. Try adding this page again.', 'INVALID_IMAGE')
  const output = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let position = 0
  for (const part of parts) { output.set(part, position); position += part.length }
  return output
}

async function decodePhoto(blob, format, signal) {
  const bitmapAPI = globalThis.createImageBitmap
  if (typeof bitmapAPI === 'function') {
    try {
      const bitmap = await cancellable(bitmapAPI(blob, { imageOrientation: 'from-image' }), signal, value => value.close())
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
    } catch (error) { checkAbort(signal); if (error?.code === 'ABORTED') throw error }
  }
  if (typeof globalThis.Image !== 'function' || typeof URL.createObjectURL !== 'function') throw new ScanError(format === 'heif' ? 'This browser cannot open the HEIC photo. Export it as JPEG or PNG, or take a new photo.' : 'This browser cannot prepare photos for scanning. Try a current browser or upload an existing PDF.', 'UNSUPPORTED_IMAGE')
  return new Promise((resolve, reject) => {
    const image = new Image(), url = URL.createObjectURL(blob)
    let finished = false, closed = false
    const close = () => { if (!closed) { closed = true; image.onload = null; image.onerror = null; image.src = ''; URL.revokeObjectURL(url); signal?.removeEventListener('abort', cancel) } }
    const cancel = () => { if (!finished) { finished = true; close(); reject(aborted()) } }
    image.decoding = 'async'
    image.onload = () => { if (finished) return; finished = true; signal?.removeEventListener('abort', cancel); resolve({ source: image, width: image.naturalWidth, height: image.naturalHeight, close }) }
    image.onerror = () => { if (finished) return; finished = true; close(); reject(new ScanError(format === 'heif' ? 'This browser could not open the HEIC photo. Export it as JPEG or PNG, or take a new photo.' : 'This photo could not be opened. Choose another photo or export it as JPEG or PNG.', 'UNSUPPORTED_IMAGE')) }
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) { cancel(); return }
    image.src = url
  })
}

function createCanvas(width, height) {
  let canvas
  if (typeof document !== 'undefined' && document.createElement) canvas = document.createElement('canvas')
  else if (typeof OffscreenCanvas === 'function') canvas = new OffscreenCanvas(width, height)
  else throw new ScanError('This browser cannot prepare a scan. Try a current browser or upload an existing PDF.', 'UNSUPPORTED_IMAGE')
  canvas.width = width; canvas.height = height
  return canvas
}
function canvasJpeg(canvas) {
  if (typeof canvas.convertToBlob === 'function') return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 })
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob !== 'function') { reject(new ScanError('JPEG export is not available in this browser.', 'UNSUPPORTED_IMAGE')); return }
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new ScanError('This page could not be prepared. Try a smaller photo.', 'INVALID_IMAGE')), 'image/jpeg', 0.88)
  })
}

export async function prepareScanPage(file, { signal } = {}) {
  checkAbort(signal)
  const input = validateScanInput(file)
  const header = new Uint8Array(await cancellable(file.slice(0, 256 * 1024).arrayBuffer(), signal))
  const inspected = inspectScanImage(header)
  if (inspected.format !== input.format) throw new ScanError('The photo content does not match its file type. Export it as JPEG or PNG and try again.', 'INVALID_IMAGE')
  let decoded = null, canvas = null
  try {
    decoded = await decodePhoto(new Blob([file], { type: CANONICAL_MIME[inspected.format] }), inspected.format, signal)
    checkAbort(signal)
    const dimensions = scaledScanDimensions(decoded.width, decoded.height)
    canvas = createCanvas(dimensions.width, dimensions.height)
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new ScanError('This browser could not create a scan page. Try a smaller photo or another browser.', 'UNSUPPORTED_IMAGE')
    context.fillStyle = '#ffffff'; context.fillRect(0, 0, dimensions.width, dimensions.height)
    context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high'
    context.drawImage(decoded.source, 0, 0, dimensions.width, dimensions.height)
    decoded.close(); decoded = null
    checkAbort(signal)
    const encoded = await cancellable(canvasJpeg(canvas), signal)
    if (!encoded || encoded.type !== 'image/jpeg' || !encoded.size) throw new ScanError('This browser could not export the page as JPEG. Try another browser or upload an existing PDF.', 'UNSUPPORTED_IMAGE')
    if (encoded.size > SCAN_LIMITS.maxTotalImageBytes) throw new ScanError('This scan page is too large. Try a smaller photo.', 'INPUT_TOO_LARGE')
    const bytes = stripScanJpegMetadata(new Uint8Array(await cancellable(encoded.arrayBuffer(), signal)))
    checkAbort(signal)
    return { id: crypto.randomUUID(), blob: new Blob([bytes], { type: 'image/jpeg' }), ...dimensions, originalName: input.originalName, rotation: 0 }
  } catch (error) {
    if (error instanceof ScanError) throw error
    checkAbort(signal)
    throw new ScanError('This page could not be prepared. Try another photo or a smaller JPEG or PNG.', 'INVALID_IMAGE')
  } finally { decoded?.close(); if (canvas) { canvas.width = 0; canvas.height = 0 } }
}

/** Rotation is clockwise, matching the page controls and thumbnail transform. */
export function scanPagePlacement(width, height, rotation = 0) {
  sourceDimensions(width, height)
  if (![0, 90, 180, 270].includes(rotation)) throw new ScanError('Rotate scan pages in quarter turns.', 'INVALID_IMAGE')
  const swapped = rotation === 90 || rotation === 270
  const rotatedWidth = swapped ? height : width, rotatedHeight = swapped ? width : height
  const scale = Math.min((A4.width - 2 * A4.margin) / rotatedWidth, (A4.height - 2 * A4.margin) / rotatedHeight)
  const drawWidth = width * scale, drawHeight = height * scale
  const left = (A4.width - rotatedWidth * scale) / 2, bottom = (A4.height - rotatedHeight * scale) / 2
  const x = left + (rotation === 180 ? drawWidth : rotation === 270 ? drawHeight : 0)
  const y = bottom + (rotation === 90 ? drawWidth : rotation === 180 ? drawHeight : 0)
  return { x, y, width: drawWidth, height: drawHeight, rotation: -rotation, bounds: { x: left, y: bottom, width: rotatedWidth * scale, height: rotatedHeight * scale }, pageWidth: A4.width, pageHeight: A4.height }
}

export async function createScanPdf(pages, { fileName = 'Scanned document.pdf', onProgress, signal } = {}) {
  checkAbort(signal)
  const name = normalizeScanFileName(fileName)
  if (!Array.isArray(pages) || !pages.length) throw new ScanError('Add at least one photo before creating your PDF.', 'EMPTY_SCAN')
  if (pages.length > SCAN_LIMITS.maxPages) throw new ScanError('Keep each scan to 20 pages or fewer. Save additional pages in another PDF.', 'TOO_MANY_PAGES')
  let totalBytes = 0
  for (const page of pages) {
    if (!page?.blob || page.blob.type !== 'image/jpeg' || typeof page.blob.arrayBuffer !== 'function' || !Number.isSafeInteger(page.blob.size) || page.blob.size <= 0) throw new ScanError('A scan page is incomplete. Remove it and add the photo again.', 'INVALID_IMAGE')
    sourceDimensions(page.width, page.height)
    if (Math.max(page.width, page.height) > SCAN_LIMITS.maxLongEdge) throw new ScanError('A scan page has not been resized. Remove it and add the photo again.', 'INVALID_IMAGE')
    scanPagePlacement(page.width, page.height, page.rotation ?? 0)
    totalBytes += page.blob.size
  }
  if (totalBytes > SCAN_LIMITS.maxTotalImageBytes) throw new ScanError('These pages are too large for one PDF. Remove some pages and save them as a separate scan.', 'OUTPUT_TOO_LARGE')
  const progress = (phase, completed) => { checkAbort(signal); if (typeof onProgress === 'function') onProgress({ phase, completed, total: pages.length }); checkAbort(signal) }
  progress('assembling', 0)
  const { PDFDocument, degrees } = await cancellable(import('pdf-lib'), signal)
  checkAbort(signal)
  const pdf = await PDFDocument.create({ updateMetadata: false })
  for (let index = 0; index < pages.length; index += 1) {
    checkAbort(signal)
    const page = pages[index], bytes = stripScanJpegMetadata(new Uint8Array(await cancellable(page.blob.arrayBuffer(), signal)))
    let image
    try { image = await cancellable(pdf.embedJpg(bytes), signal) }
    catch (error) { if (error instanceof ScanError) throw error; throw new ScanError('One scan page could not be added to the PDF. Remove that page and try again.', 'INVALID_IMAGE') }
    if (image.width !== page.width || image.height !== page.height) throw new ScanError('A scan page has changed. Remove it and add the photo again.', 'INVALID_IMAGE')
    const placement = scanPagePlacement(image.width, image.height, page.rotation ?? 0)
    const output = pdf.addPage([placement.pageWidth, placement.pageHeight])
    output.drawImage(image, { x: placement.x, y: placement.y, width: placement.width, height: placement.height, rotate: degrees(placement.rotation) })
    progress('assembling', index + 1)
    await nextTask(signal)
  }
  progress('saving', pages.length)
  const bytes = await cancellable(pdf.save({ useObjectStreams: true, addDefaultPage: false, objectsPerTick: 10 }), signal)
  checkAbort(signal)
  if (bytes.length > SCAN_LIMITS.maxOutputBytes) throw new ScanError('The PDF is larger than 20 MiB. Remove some pages and save them in a second PDF.', 'OUTPUT_TOO_LARGE')
  if (typeof File !== 'function') throw new ScanError('This browser cannot create the PDF file. Try a current browser.', 'UNSUPPORTED_IMAGE')
  return new File([bytes], name, { type: 'application/pdf', lastModified: Date.now() })
}
