import { useEffect, useRef, useState } from 'react'
import { Camera, CheckCircle2, Download, FileImage, Images, LoaderCircle, Plus, Trash2, X } from 'lucide-react'
import { SCAN_LIMITS, createScanPdf, normalizeScanFileName, prepareScanPage } from './document-scanner'
import './scanner.css'

const messageOf = error => error?.message || 'This photo could not be processed. Try a JPEG or PNG photo.'
const cancelled = error => error?.code === 'ABORTED' || error?.name === 'AbortError'
const abortError = () => Object.assign(new Error('This scan is no longer active.'), { code: 'ABORTED' })

/** Pages and generated PDFs stay in memory; the parent owns the verified upload handoff. */
export default function DocumentScanner({ destination, onSave, onClose, returnFocusElement = null }) {
  const [pages, setPages] = useState([]), [fileName, setFileName] = useState('TEST scanned document.pdf')
  const [busy, setBusy] = useState(''), [progress, setProgress] = useState(null), [error, setError] = useState('')
  const [invalidName, setInvalidName] = useState(false), [failures, setFailures] = useState([]), [notice, setNotice] = useState(''), [discardPrompt, setDiscardPrompt] = useState(false)
  const box = useRef(null), cameraInput = useRef(null), keepButton = useRef(null), nameInput = useRef(null)
  const pagesRef = useRef([]), operation = useRef(null), active = useRef(false), revision = useRef(0), pdfCache = useRef(null)
  const urls = useRef(new Set()), timers = useRef(new Set()), closeRequest = useRef(null), closeCallback = useRef(onClose), saveCallback = useRef(onSave), discardRef = useRef(false)
  closeCallback.current = onClose; saveCallback.current = onSave; discardRef.current = discardPrompt

  function replacePages(next) {
    pagesRef.current = next; revision.current += 1; pdfCache.current = null; setPages(next)
  }
  function revoke(url) { URL.revokeObjectURL(url); urls.current.delete(url) }
  function begin(kind) {
    if (!active.current || operation.current) return null
    const next = { id: crypto.randomUUID(), controller: new AbortController(), kind }
    operation.current = next; setBusy(kind); setError(''); setInvalidName(false); setFailures([]); setNotice(''); setProgress(null)
    return next
  }
  const current = op => active.current && operation.current === op && !op.controller.signal.aborted
  function finish(op) {
    if (operation.current !== op) return
    operation.current = null
    if (active.current) { setBusy(''); setProgress(null) }
  }
  function requestClose() {
    if (discardRef.current) { setDiscardPrompt(false); return }
    if (pagesRef.current.length || operation.current) {
      operation.current?.controller.abort()
      setDiscardPrompt(true)
    } else closeCallback.current()
  }
  closeRequest.current = requestClose

  useEffect(() => {
    active.current = true
    const previous = returnFocusElement || document.activeElement, overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'; cameraInput.current?.focus()
    const keyboard = event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRequest.current() }
      if (event.key !== 'Tab') return
      const controls = [...box.current.querySelectorAll('button:not([disabled]),input:not([disabled]),summary')].filter(control => control.getClientRects().length)
      if (!controls.length) { event.preventDefault(); box.current.focus(); return }
      if (event.shiftKey && (document.activeElement === controls[0] || !box.current.contains(document.activeElement))) { event.preventDefault(); controls.at(-1).focus() }
      else if (!event.shiftKey && (document.activeElement === controls.at(-1) || !box.current.contains(document.activeElement))) { event.preventDefault(); controls[0].focus() }
    }
    document.addEventListener('keydown', keyboard)
    return () => {
      active.current = false; operation.current?.controller.abort(); operation.current = null
      pagesRef.current = []; pdfCache.current = null
      urls.current.forEach(url => URL.revokeObjectURL(url)); urls.current.clear()
      timers.current.forEach(timer => clearTimeout(timer)); timers.current.clear()
      document.body.style.overflow = overflow; document.removeEventListener('keydown', keyboard); if (previous?.isConnected && !previous.disabled) previous.focus()
    }
  }, [])
  useEffect(() => {
    if (discardPrompt) keepButton.current?.focus()
    else if (active.current) {
      if (cameraInput.current && !cameraInput.current.disabled) cameraInput.current.focus()
      else box.current?.querySelector('button:not([disabled])')?.focus()
    }
  }, [discardPrompt])
  useEffect(() => { if (invalidName && !busy && active.current) nameInput.current?.focus() }, [invalidName, busy])

  async function addPhotos(event) {
    const files = Array.from(event.currentTarget.files || [])
    event.currentTarget.value = ''
    if (!files.length || operation.current) return
    const remaining = SCAN_LIMITS.maxPages - pagesRef.current.length
    if (files.length > remaining) { setError(`You can add ${remaining} more page${remaining === 1 ? '' : 's'}. Choose fewer photos, or remove a page first.`); return }
    const op = begin('preparing'); if (!op) return
    const rejected = []; let added = 0
    try {
      for (let index = 0; index < files.length; index += 1) {
        if (!current(op)) throw abortError()
        setProgress({ phase: 'preparing', completed: index, total: files.length })
        try {
          const page = await prepareScanPage(files[index], { signal: op.controller.signal })
          if (!current(op)) throw abortError()
          const totalBytes = pagesRef.current.reduce((sum, entry) => sum + entry.blob.size, 0) + page.blob.size
          if (totalBytes > SCAN_LIMITS.maxTotalImageBytes) throw new Error('These photos are too large for one scan. Remove a page or create a separate PDF.')
          const previewUrl = URL.createObjectURL(page.blob); urls.current.add(previewUrl)
          replacePages([...pagesRef.current, { ...page, previewUrl }]); added += 1
        } catch (err) {
          if (cancelled(err) || !current(op)) throw err
          rejected.push({ name: files[index].name || `Photo ${index + 1}`, message: messageOf(err) })
        }
        if (current(op)) setProgress({ phase: 'preparing', completed: index + 1, total: files.length })
      }
      if (current(op)) {
        setFailures(rejected)
        setNotice(`${added} page${added === 1 ? '' : 's'} added.${rejected.length ? ` ${rejected.length} photo${rejected.length === 1 ? '' : 's'} could not be added; see below.` : ' Check that every page is clear and in the right order.'}`)
      }
    } catch (err) { if (active.current && !cancelled(err) && current(op)) setError(messageOf(err)) }
    finally { finish(op) }
  }
  function rotatePage(id) {
    if (operation.current) return
    replacePages(pagesRef.current.map(page => page.id === id ? { ...page, rotation: (page.rotation + 90) % 360 } : page))
  }
  function movePage(id, direction) {
    if (operation.current) return
    const next = [...pagesRef.current], index = next.findIndex(page => page.id === id), target = index + direction
    if (index < 0 || target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    replacePages(next); setNotice(`Page moved to position ${target + 1}.`)
  }
  function removePage(id) {
    if (operation.current) return
    const page = pagesRef.current.find(item => item.id === id)
    if (page) revoke(page.previewUrl)
    replacePages(pagesRef.current.filter(item => item.id !== id)); setNotice('Page removed from this scan.'); setError('')
  }
  async function generate(intent) {
    if (!pagesRef.current.length) { setError('Take a photo or add photos before creating your PDF.'); return }
    const op = begin(intent); if (!op) return
    try {
      const normalizedName = normalizeScanFileName(fileName)
      const signature = revision.current
      let file = pdfCache.current?.revision === signature && pdfCache.current?.name === normalizedName ? pdfCache.current.file : null
      if (!file) {
        file = await createScanPdf(pagesRef.current, { fileName: normalizedName, signal: op.controller.signal, onProgress: next => { if (current(op)) setProgress(next) } })
        if (!current(op)) throw abortError()
        pdfCache.current = { revision: signature, name: normalizedName, file }
      }
      if (!current(op)) throw abortError()
      if (intent === 'save') {
        setProgress({ phase: 'handoff', completed: pagesRef.current.length, total: pagesRef.current.length })
        const accepted = await saveCallback.current(file, { signal: op.controller.signal })
        if (!current(op)) return
        if (!accepted) throw new Error('The upload could not start. Your scan is still here; try saving again.')
        // Parent closes only after the real File is retained in its upload task.
      } else {
        const url = URL.createObjectURL(file); urls.current.add(url)
        const link = document.createElement('a'); link.href = url; link.download = file.name; link.hidden = true
        document.body.appendChild(link); link.click(); link.remove()
        const timer = setTimeout(() => { revoke(url); timers.current.delete(timer) }, 60000); timers.current.add(timer)
        setNotice('PDF download started. It has not been saved to your account.'); setFileName(file.name)
      }
    } catch (err) {
      if (active.current && !cancelled(err) && current(op)) { setError(messageOf(err)); if (err.code === 'INVALID_FILENAME') setInvalidName(true) }
    } finally { finish(op) }
  }
  const full = pages.length >= SCAN_LIMITS.maxPages
  const statusText = progress?.phase === 'handoff' ? 'Checking your folder access and starting the upload…' : busy === 'preparing' ? `Preparing photos: ${progress?.completed || 0} of ${progress?.total || 0}…` : progress?.phase === 'saving' ? 'Finishing your PDF…' : busy ? `Creating your PDF${progress ? `: ${progress.completed} of ${progress.total} pages` : ''}…` : ''

  return <div className="modal-backdrop scanner-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) requestClose() }}>
    <section className="modal scanner-modal" role="dialog" aria-modal="true" aria-labelledby="scanner-title" aria-describedby="scanner-destination" tabIndex={-1} ref={box}>
      <header className="modal-header"><div><h2 id="scanner-title">Scan document</h2><p id="scanner-destination" title={`${destination.patientLabel} · ${destination.categoryLabel}`}><strong>{destination.patientLabel}</strong><span> · </span>{destination.categoryLabel}</p></div><button type="button" className="icon-button" onClick={requestClose} aria-label="Close scanner"><X size={22}/></button></header>
      {discardPrompt ? <>
        <div className="modal-body scanner-discard"><h3>Discard this scan?</h3><p role="alert">These pages have not been saved to your account. Closing will clear them from the scanner.</p><p>If you downloaded the PDF, that copy stays on your device.</p></div>
        <footer className="modal-actions"><button type="button" className="button secondary" ref={keepButton} onClick={() => setDiscardPrompt(false)}>Keep scanning</button><button type="button" className="button scanner-discard-button" onClick={() => { operation.current?.controller.abort(); closeCallback.current() }}>Discard scan</button></footer>
      </> : <>
        <div className="modal-body scanner-body">
          <p className="scanner-local-note">Processed on this device. Choose <strong>Save PDF to folder</strong> to start saving; we’ll confirm when it’s saved. Use sample documents only.</p>
          <div className="scanner-capture-controls">
            <label className={`button primary scanner-file-input ${busy || full ? 'disabled' : ''}`}><Camera size={19}/>Take photo<input ref={cameraInput} type="file" accept="image/*" capture="environment" disabled={Boolean(busy) || full} aria-label="Take photo" onChange={addPhotos}/></label>
            <label className={`button secondary scanner-file-input ${busy || full ? 'disabled' : ''}`}><Images size={19}/>Add photos<input type="file" accept="image/*" multiple disabled={Boolean(busy) || full} aria-label="Add photos" onChange={addPhotos}/></label>
            <span className="scanner-page-count">{pages.length} of {SCAN_LIMITS.maxPages} pages</span>
          </div>
          <details className="scanner-camera-help"><summary>Camera and photo tips</summary><p>Camera options depend on your device. If the camera is unavailable or blocked, use Add photos to choose existing images. JPEG and PNG work best.</p></details>
          {full && <p className="scanner-limit-note">You have reached {SCAN_LIMITS.maxPages} pages. Remove a page to add another, or save this PDF and start a new scan.</p>}
          {busy && <div className="scanner-progress" role="status" aria-live="polite"><LoaderCircle size={20} className="spin"/><p>{statusText}</p></div>}
          {notice && !busy && <p className="scanner-notice" role="status"><CheckCircle2 size={18}/><span>{notice}</span></p>}
          {error && !invalidName && <div className="error-banner scanner-error" id="scanner-error" role="alert">{error}</div>}
          {failures.length > 0 && <div className="error-banner scanner-error" role="alert"><strong>Some photos were not added</strong><ul>{failures.map((item, index) => <li key={`${item.name}-${index}`}><strong>{item.name}</strong>: {item.message}</li>)}</ul><p>Try exporting those photos as JPEG or PNG, then add them again.</p></div>}
          {pages.length ? <>
            <div className="scanner-review-heading"><h3>Review your pages</h3><p>Check that the text is readable, all corners are visible and the order is right.</p></div>
            <ol className="scanner-pages" aria-label="Pages in PDF order">{pages.map((page, index) => {
              const quarterTurn = page.rotation % 180 !== 0
              const ratio = quarterTurn ? page.height / page.width : page.width / page.height
              return <li className="scanner-page" key={page.id}>
                <div className="scanner-page-heading"><strong>Page {index + 1}</strong><span>{page.rotation ? `${page.rotation}° clockwise` : 'Original orientation'}</span></div>
                <div className="scanner-page-stage"><div className="scanner-page-preview" style={{ aspectRatio: ratio, '--scan-page-ratio': ratio }}><img src={page.previewUrl} alt={`Scanned page ${index + 1} from ${page.originalName}`} style={{ width: `${quarterTurn ? page.width / page.height * 100 : 100}%`, transform: `translate(-50%, -50%) rotate(${page.rotation}deg)` }}/></div></div>
                <div className="scanner-page-actions"><button type="button" className="button secondary" disabled={Boolean(busy)} onClick={() => rotatePage(page.id)} aria-label={`Rotate page ${index + 1} clockwise`}>Rotate</button><button type="button" className="button secondary" disabled={Boolean(busy) || index === 0} onClick={() => movePage(page.id, -1)} aria-label={`Move page ${index + 1} earlier`}>Earlier</button><button type="button" className="button secondary" disabled={Boolean(busy) || index === pages.length - 1} onClick={() => movePage(page.id, 1)} aria-label={`Move page ${index + 1} later`}>Later</button><button type="button" className="button secondary scanner-remove" disabled={Boolean(busy)} onClick={() => removePage(page.id)} aria-label={`Remove page ${index + 1}`}><Trash2 size={16}/>Remove</button></div>
              </li>
            })}</ol>
          </> : <section className="scanner-empty"><span><FileImage size={38}/></span><h3>Add your first page</h3><p>Lay the sample document flat, use good light and keep all corners in view. Add another photo for each page.</p></section>}
          <label className="field scanner-filename" htmlFor="scanner-file-name"><span>PDF filename</span><input id="scanner-file-name" ref={nameInput} value={fileName} maxLength={180} disabled={Boolean(busy)} onChange={event => { setFileName(event.target.value); pdfCache.current = null; if (invalidName) { setInvalidName(false); setError('') } }} aria-invalid={invalidName || undefined} aria-describedby={invalidName ? 'scanner-name-help scanner-name-error' : 'scanner-name-help'}/><small id="scanner-name-help">The .pdf extension is added automatically. Up to 180 characters including .pdf.</small>{invalidName && error && <small id="scanner-name-error" className="scanner-name-error" role="alert">{error}</small>}</label>
          <p className="scanner-output-note">Image-only PDF: text is not searchable. Check that every page is readable before saving.</p>
        </div>
        <footer className="modal-actions scanner-footer"><p>{pages.length} page{pages.length === 1 ? '' : 's'} · Review before saving</p><div><button type="button" className="button secondary" disabled={!pages.length || Boolean(busy)} onClick={() => generate('download')}><Download size={18}/>Download PDF</button><button type="button" className="button primary" disabled={!pages.length || Boolean(busy)} onClick={() => generate('save')}>{busy === 'save' ? <LoaderCircle size={18} className="spin"/> : <Plus size={18}/>} {busy === 'save' ? 'Preparing to save…' : 'Save PDF to folder'}</button></div></footer>
      </>}
    </section>
  </div>
}
