import test from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument, PDFName, decodePDFRawStream } from 'pdf-lib'
import { createScanPdf, inspectScanImage, normalizeScanFileName, prepareScanPage, scaledScanDimensions, scanPagePlacement, SCAN_LIMITS, stripScanJpegMetadata, validateScanInput } from '../src/document-scanner.js'

// Small, real JPEG fixtures: a colored corner makes their orientation visible in render QA.
const landscape = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAQACADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAYI/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/EABUBAQEAAAAAAAAAAAAAAAAAAAUG/8QAHBEAAQMFAAAAAAAAAAAAAAAAABQWYmOhouHi/9oADAMBAAIRAxEAPwCOG2gcglbZYuyjlyACJHH/2Q==', 'base64'))
const portrait = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAgABADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAgH/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/EABUBAQEAAAAAAAAAAAAAAAAAAAQG/8QAGhEBAAEFAAAAAAAAAAAAAAAAAAQGQUOCwf/aAAwDAQACEQMRAD8AzNeqCl6q2qMW3AolwBJGv//Z', 'base64'))
const progressive = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wgARCAAQACADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAUH/8QAFQEBAQAAAAAAAAAAAAAAAAAABAX/2gAMAwEAAhADEAAAAYzbRrAJj//EABQQAQAAAAAAAAAAAAAAAAAAADD/2gAIAQEAAQUCD//EABgRAAIDAAAAAAAAAAAAAAAAABAVYqHh/9oACAEDAQE/AW0Lwf/EABYRAAMAAAAAAAAAAAAAAAAAABATYf/aAAgBAgEBPwFFH//EABQQAQAAAAAAAAAAAAAAAAAAADD/2gAIAQEABj8CD//EABQQAQAAAAAAAAAAAAAAAAAAADD/2gAIAQEAAT8hD//aAAwDAQACAAMAAAAQ/wDP/8QAFBEBAAAAAAAAAAAAAAAAAAAAEP/aAAgBAwEBPxAD/8QAFxEAAwEAAAAAAAAAAAAAAAAAEBHh8P/aAAgBAgEBPxDSo//EABQQAQAAAAAAAAAAAAAAAAAAADD/2gAIAQEAAT8QD//Z', 'base64'))
const page = (bytes = landscape, rotation = 0) => ({ id: 'page-a', blob: new Blob([bytes], { type: 'image/jpeg' }), width: bytes === portrait ? 16 : 32, height: bytes === portrait ? 32 : 16, rotation, originalName: 'TEST original-name.jpg' })
const concat = (...parts) => Uint8Array.from(Buffer.concat(parts.map(part => Buffer.from(part))))
const deferred = () => { let resolve; const promise = new Promise(value => { resolve = value }); return { promise, resolve } }
const approx = (actual, expected, epsilon = .0001) => assert.ok(Math.abs(actual - expected) < epsilon, `${actual} should be near ${expected}`)
function replaceGlobal(t, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key])
}
function mockCanvas(t, { output = new Blob([portrait], { type: 'image/jpeg' }), encode } = {}) {
  const calls = [], canvases = []
  class Canvas {
    constructor(width, height) { this.width = width; this.height = height; canvases.push(this) }
    getContext(type, options) {
      calls.push(['context', type, options])
      return { set fillStyle(value) { calls.push(['fillStyle', value]) }, fillRect: (...args) => calls.push(['fillRect', ...args]), drawImage: (...args) => calls.push(['drawImage', ...args]) }
    }
    async convertToBlob(options) { calls.push(['encode', options]); return encode ? encode(options) : output }
  }
  replaceGlobal(t, 'OffscreenCanvas', Canvas)
  return { calls, canvases }
}
function jpegWithMetadata(bytes, marker = 0xe1) {
  const text = Buffer.from('Exif\0\0TEST-PATIENT-GPS-camera-metadata')
  const segment = concat([0xff, marker, (text.length + 2) >> 8, (text.length + 2) & 255], text)
  return concat(bytes.subarray(0, 2), segment, bytes.subarray(2), Buffer.from('TEST-TRAILER'))
}
function imageFor(pdf, pdfPage) {
  const objects = pdfPage.node.Resources().lookup(PDFName.of('XObject'))
  return pdf.context.lookup(objects.get(objects.keys()[0]))
}
function contentFor(pdf, pdfPage) {
  const contents = pdfPage.node.Contents()
  const streams = typeof contents.asArray === 'function' ? contents.asArray().map(ref => pdf.context.lookup(ref)) : [contents]
  return streams.map(stream => Buffer.from(decodePDFRawStream(stream).decode()).toString()).join('\n')
}
function matrixFor(content) {
  let result = [1, 0, 0, 1, 0, 0]
  for (const line of content.split('\n').filter(line => line.endsWith(' cm'))) {
    const m = line.split(' ').slice(0, 6).map(Number), [a, b, c, d, e, f] = result
    result = [a*m[0]+c*m[1], b*m[0]+d*m[1], a*m[2]+c*m[3], b*m[2]+d*m[3], a*m[4]+c*m[5]+e, b*m[4]+d*m[5]+f]
  }
  return result
}

test('input gates reject empty, oversized, executable, SVG, GIF and mismatched photos', () => {
  assert.equal(validateScanInput(new File([landscape], 'photo.JPG', { type: 'image/jpeg' })).format, 'jpeg')
  assert.equal(validateScanInput(new File([landscape], 'photo.jpg', { type: '' })).format, 'jpeg')
  for (const [name, type] of [['photo.svg','image/svg+xml'],['photo.gif','image/gif'],['payload.exe','image/jpeg'],['photo.png','image/jpeg']]) assert.throws(() => validateScanInput(new File([landscape], name, { type })))
  assert.throws(() => validateScanInput(new File([], 'empty.jpg', { type: 'image/jpeg' })), error => error.code === 'INVALID_IMAGE')
  assert.throws(() => validateScanInput({ name: 'large.jpg', type: 'image/jpeg', size: SCAN_LIMITS.maxInputBytes + 1, arrayBuffer() {}, slice() {} }), error => error.code === 'INPUT_TOO_LARGE')
})

test('magic signatures reject SVG disguised as JPEG and check dimensions before decode', async t => {
  replaceGlobal(t, 'createImageBitmap', () => assert.fail('invalid signatures must not reach the decoder'))
  await assert.rejects(() => prepareScanPage(new File(['<svg><script/></svg>'], 'photo.jpg', { type: 'image/jpeg' })), error => error.code === 'UNSUPPORTED_IMAGE')
  const png = new Uint8Array(32); png.set([137,80,78,71,13,10,26,10]); png.set(Buffer.from('IHDR'),12)
  const view = new DataView(png.buffer); view.setUint32(16, 20000); view.setUint32(20, 20000)
  await assert.rejects(() => prepareScanPage(new File([png], 'huge.png', { type: 'image/png' })), error => error.code === 'INPUT_TOO_LARGE')
  assert.deepEqual(inspectScanImage(landscape), { format: 'jpeg', width: 32, height: 16 })
})

test('dimensions stay within memory limits and downsample without distorting the aspect ratio', () => {
  assert.deepEqual(scaledScanDimensions(4000, 3000), { width: 2000, height: 1500 })
  assert.deepEqual(scaledScanDimensions(1000, 1600), { width: 1000, height: 1600 })
  assert.throws(() => scaledScanDimensions(8000, 6000), error => error.code === 'INPUT_TOO_LARGE')
  assert.throws(() => scaledScanDimensions(12001, 1), error => error.code === 'INPUT_TOO_LARGE')
  assert.throws(() => scaledScanDimensions(0, 100), error => error.code === 'INVALID_IMAGE')
})

test('prepared pages use browser EXIF orientation once, white pixels and metadata-free JPEG output', async t => {
  const { calls, canvases } = mockCanvas(t)
  let closes = 0
  replaceGlobal(t, 'createImageBitmap', async (blob, options) => {
    assert.equal(blob.type, 'image/jpeg'); assert.deepEqual(options, { imageOrientation: 'from-image' })
    // The decoder has already applied the phone orientation to this landscape file.
    return { width: 16, height: 32, close() { closes++ } }
  })
  const prepared = await prepareScanPage(new File([jpegWithMetadata(landscape)], 'TEST source.jpg', { type: 'image/jpeg' }))
  assert.equal(prepared.width, 16); assert.equal(prepared.height, 32); assert.equal(prepared.rotation, 0)
  assert.equal(prepared.blob.type, 'image/jpeg'); assert.equal(prepared.originalName, 'TEST source.jpg')
  assert.ok(calls.findIndex(call => call[0] === 'fillRect') < calls.findIndex(call => call[0] === 'drawImage'))
  assert.deepEqual(calls.find(call => call[0] === 'fillStyle'), ['fillStyle', '#ffffff'])
  assert.equal(closes, 1); assert.equal(canvases[0].width, 0); assert.equal(canvases[0].height, 0)
  assert.equal(Buffer.from(await prepared.blob.arrayBuffer()).includes(Buffer.from('TEST-PATIENT')), false)
})

test('an unsupported canvas export cannot masquerade as a prepared JPEG and resources are released', async t => {
  const { canvases } = mockCanvas(t, { output: new Blob(['png fallback'], { type: 'image/png' }) })
  let closes = 0
  replaceGlobal(t, 'createImageBitmap', async () => ({ width: 32, height: 16, close() { closes++ } }))
  await assert.rejects(() => prepareScanPage(new File([landscape], 'photo.jpg', { type: 'image/jpeg' })), error => error.code === 'UNSUPPORTED_IMAGE')
  assert.equal(closes, 1); assert.equal(canvases[0].width, 0)
})

test('cancellation rejects promptly and closes a bitmap that resolves later', async t => {
  const decode = deferred(), started = deferred(), controller = new AbortController()
  let closes = 0
  replaceGlobal(t, 'createImageBitmap', () => { started.resolve(); return decode.promise })
  const preparing = prepareScanPage(new File([landscape], 'photo.jpg', { type: 'image/jpeg' }), { signal: controller.signal })
  await started.promise; controller.abort()
  await assert.rejects(() => preparing, error => error.code === 'ABORTED')
  decode.resolve({ width: 32, height: 16, close() { closes++ } })
  await Promise.resolve(); await Promise.resolve()
  assert.equal(closes, 1)
})

test('cancellation during canvas export releases its pixel buffer and never returns the late page', async t => {
  const output = deferred(), started = deferred(), controller = new AbortController()
  const { canvases } = mockCanvas(t, { encode: () => { started.resolve(); return output.promise } })
  replaceGlobal(t, 'createImageBitmap', async () => ({ width: 16, height: 32, close() {} }))
  const preparing = prepareScanPage(new File([portrait], 'photo.jpg', { type: 'image/jpeg' }), { signal: controller.signal })
  await started.promise; controller.abort()
  await assert.rejects(() => preparing, error => error.code === 'ABORTED')
  assert.equal(canvases[0].width, 0); assert.equal(canvases[0].height, 0)
  output.resolve(new Blob([portrait], { type: 'image/jpeg' })); await Promise.resolve()
})

test('HTML image fallback revokes its temporary source URL on decode failure', async t => {
  replaceGlobal(t, 'createImageBitmap', undefined)
  const created = [], revoked = []
  t.mock.method(URL, 'createObjectURL', () => { created.push('blob:source'); return 'blob:source' })
  t.mock.method(URL, 'revokeObjectURL', value => revoked.push(value))
  replaceGlobal(t, 'Image', class { set src(value) { if (value) queueMicrotask(() => this.onerror?.()) } })
  await assert.rejects(() => prepareScanPage(new File([landscape], 'photo.jpg', { type: 'image/jpeg' })), error => error.code === 'UNSUPPORTED_IMAGE')
  assert.deepEqual(created, ['blob:source']); assert.deepEqual(revoked, ['blob:source'])
})

test('HEIC is attempted only through browser decoders and failure gives an actionable fallback', async t => {
  const heic = new Uint8Array(24); new DataView(heic.buffer).setUint32(0,24); heic.set(Buffer.from('ftypheic'),4); heic.set(Buffer.from('heicmif1'),16)
  assert.equal(inspectScanImage(heic).format, 'heif')
  let attempts = 0
  replaceGlobal(t, 'createImageBitmap', async () => { attempts++; throw new Error('codec not available') })
  replaceGlobal(t, 'Image', undefined)
  await assert.rejects(() => prepareScanPage(new File([heic], 'photo.heic', { type: 'image/heic' })), error => error.code === 'UNSUPPORTED_IMAGE' && /HEIC/.test(error.message) && /JPEG or PNG/.test(error.message))
  assert.equal(attempts, 1)
})

test('JPEG app/comment metadata and trailing payload are stripped without changing image data', () => {
  const clean = stripScanJpegMetadata(landscape)
  assert.deepEqual(stripScanJpegMetadata(jpegWithMetadata(landscape)), clean)
  assert.deepEqual(stripScanJpegMetadata(jpegWithMetadata(landscape, 0xfe)), clean)
  assert.deepEqual(inspectScanImage(clean), { format: 'jpeg', width: 32, height: 16 })
  assert.throws(() => stripScanJpegMetadata(landscape.subarray(0, landscape.length - 2)), error => error.code === 'INVALID_IMAGE')
})

test('progressive JPEG image scans survive stripping, including metadata between scans', async () => {
  const sos = progressive.findIndex((value,index)=>value===0xff&&progressive[index+1]===0xda)
  let next = sos+2+(progressive[sos+2]<<8)+progressive[sos+3]
  while(next<progressive.length && !(progressive[next]===0xff && progressive[next+1]!==0x00 && !(progressive[next+1]>=0xd0&&progressive[next+1]<=0xd7))) next++
  const secret=Buffer.from('TEST intermediate scan metadata'), segment=concat([0xff,0xe1,0,secret.length+2],secret)
  const decorated=concat(progressive.subarray(0,next),segment,progressive.subarray(next))
  const cleaned=stripScanJpegMetadata(decorated)
  assert.deepEqual(cleaned,stripScanJpegMetadata(progressive))
  const result=await createScanPdf([{...page(),blob:new Blob([decorated],{type:'image/jpeg'})}])
  const pdf=await PDFDocument.load(await result.arrayBuffer(),{updateMetadata:false})
  assert.equal(pdf.getPageCount(),1)
  assert.deepEqual(imageFor(pdf,pdf.getPages()[0]).contents,cleaned)
})

test('decoded dimension limits also release formats whose dimensions were unavailable in the header', async t => {
  let closed=0
  replaceGlobal(t,'createImageBitmap',async()=>({width:8000,height:6000,close(){closed++}}))
  await assert.rejects(()=>prepareScanPage(new File([landscape],'photo.jpg',{type:'image/jpeg'})),error=>error.code==='INPUT_TOO_LARGE')
  assert.equal(closed,1)
})

test('HTML image fallback abort releases its source URL before decode completes', async t => {
  replaceGlobal(t,'createImageBitmap',undefined)
  const started=deferred(), revoked=[], controller=new AbortController()
  t.mock.method(URL,'createObjectURL',()=> 'blob:pending-image')
  t.mock.method(URL,'revokeObjectURL',value=>revoked.push(value))
  replaceGlobal(t,'Image',class {set src(value){if(value)started.resolve()}})
  const pending=prepareScanPage(new File([landscape],'photo.jpg',{type:'image/jpeg'}),{signal:controller.signal})
  await started.promise; controller.abort()
  await assert.rejects(()=>pending,error=>error.code==='ABORTED')
  assert.deepEqual(revoked,['blob:pending-image'])
})

test('PDF filenames normalize extension and match the existing 180-character upload limit', () => {
  assert.equal(normalizeScanFileName(), 'Scanned document.pdf')
  assert.equal(normalizeScanFileName('  Consent form.PDF  '), 'Consent form.pdf')
  assert.equal(normalizeScanFileName('Referral scan'), 'Referral scan.pdf')
  assert.equal(normalizeScanFileName('a'.repeat(176)).length, 180)
  for (const name of ['', '   ', '.pdf', '../scan', 'a/b', 'a\\b', 'scan\nname', 'a'.repeat(177)]) assert.throws(() => normalizeScanFileName(name), error => error.code === 'INVALID_FILENAME')
})

test('A4 placement uses the real rotated bounds, preserves aspect ratio and stays inside margins', () => {
  for (const rotation of [0,90,180,270]) {
    const p = scanPagePlacement(1600,2000,rotation)
    approx(p.width/p.height, .8)
    assert.ok(p.bounds.x >= 24 - .0001 && p.bounds.y >= 24 - .0001)
    assert.ok(p.bounds.x+p.bounds.width <= p.pageWidth-24+.0001)
    assert.ok(p.bounds.y+p.bounds.height <= p.pageHeight-24+.0001)
    approx(p.bounds.x*2+p.bounds.width,p.pageWidth); approx(p.bounds.y*2+p.bounds.height,p.pageHeight)
  }
  assert.throws(() => scanPagePlacement(100,200,45), error => error.code === 'INVALID_IMAGE')
})

test('actual multi-page PDF preserves reordered images, clockwise rotation, A4 layout and privacy', async () => {
  const events = [], pages = [page(portrait,90), page(landscape,180), page(portrait,270), page(landscape,0)]
  pages[1].blob = new Blob([jpegWithMetadata(landscape)], { type:'image/jpeg' })
  const file = await createScanPdf(pages, { fileName:'TEST private filename', onProgress: event => events.push(event) })
  assert.ok(file instanceof File); assert.equal(file.type,'application/pdf'); assert.equal(file.name,'TEST private filename.pdf')
  const bytes = new Uint8Array(await file.arrayBuffer()), pdf = await PDFDocument.load(bytes,{updateMetadata:false})
  assert.equal(pdf.getPageCount(),4)
  assert.equal(pdf.getTitle(),undefined); assert.equal(pdf.getAuthor(),undefined); assert.equal(pdf.getSubject(),undefined)
  assert.equal(Buffer.from(bytes).includes(Buffer.from('TEST-PATIENT')),false)
  assert.equal(Buffer.from(bytes).includes(Buffer.from('TEST private filename')),false)
  for (const [index,pdfPage] of pdf.getPages().entries()) {
    approx(pdfPage.getWidth(),595.28); approx(pdfPage.getHeight(),841.89); assert.equal(pdfPage.getRotation().angle,0)
    const expected = pages[index], image = imageFor(pdf,pdfPage)
    assert.equal(image.dict.get(PDFName.of('Width')).asNumber(),expected.width)
    assert.equal(image.dict.get(PDFName.of('Height')).asNumber(),expected.height)
    const matrix = matrixFor(contentFor(pdf,pdfPage)), [a,b,c,d,e,f] = matrix
    const corners = [[0,0],[1,0],[0,1],[1,1]].map(([x,y])=>[a*x+c*y+e,b*x+d*y+f])
    const placement = scanPagePlacement(expected.width,expected.height,expected.rotation)
    approx(Math.min(...corners.map(value=>value[0])),placement.bounds.x)
    approx(Math.min(...corners.map(value=>value[1])),placement.bounds.y)
    approx(Math.max(...corners.map(value=>value[0])),placement.bounds.x+placement.bounds.width)
    approx(Math.max(...corners.map(value=>value[1])),placement.bounds.y+placement.bounds.height)
    if (expected.rotation===90) assert.ok(b<0 && c>0,'90 degrees is clockwise, not counterclockwise')
    if (expected.rotation===270) assert.ok(b>0 && c<0,'270 degrees matches the clockwise thumbnail')
  }
  assert.deepEqual(events.map(event=>[event.phase,event.completed]),[['assembling',0],['assembling',1],['assembling',2],['assembling',3],['assembling',4],['saving',4]])
})

test('empty scans, too many pages, oversized normalized bytes and changed page dimensions are rejected', async () => {
  await assert.rejects(()=>createScanPdf([]),error=>error.code==='EMPTY_SCAN')
  await assert.rejects(()=>createScanPdf(Array.from({length:21},()=>page())),error=>error.code==='TOO_MANY_PAGES')
  const large = {...page(),blob:{type:'image/jpeg',size:SCAN_LIMITS.maxTotalImageBytes,arrayBuffer(){assert.fail('aggregate check must happen before reading')}}}
  await assert.rejects(()=>createScanPdf([large,page()]),error=>error.code==='OUTPUT_TOO_LARGE')
  await assert.rejects(()=>createScanPdf([{...page(),width:31}]),error=>error.code==='INVALID_IMAGE')
})

test('PDF cancellation before and during assembly never yields a saved File', async () => {
  const before = new AbortController(); before.abort()
  await assert.rejects(()=>createScanPdf([page()],{signal:before.signal}),error=>error.code==='ABORTED')
  const controller = new AbortController()
  await assert.rejects(()=>createScanPdf([page(),page(portrait)],{signal:controller.signal,onProgress:event=>{if(event.phase==='assembling'&&event.completed===1)controller.abort()}}),error=>error.code==='ABORTED')
})

test('the final serialized PDF is checked against 20 MiB, including PDF overhead', async () => {
  // JPEG entropy padding keeps this fixture just inside the normalized-byte cap.
  const padded = new Uint8Array(SCAN_LIMITS.maxTotalImageBytes)
  padded.set(landscape.subarray(0,landscape.length-2)); padded.set([0xff,0xd9],padded.length-2)
  await assert.rejects(()=>createScanPdf([{...page(),blob:new Blob([padded],{type:'image/jpeg'})}]),error=>error.code==='OUTPUT_TOO_LARGE'&&/20 MiB/.test(error.message))
})
