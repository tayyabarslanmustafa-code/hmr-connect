import { useEffect, useId, useRef, useState } from 'react'
import { AlertCircle, Check, CheckCircle2, Download, FileText, Image as ImageIcon, LoaderCircle, LockKeyhole, Maximize, Minus, Plus, Type, X } from 'lucide-react'
import { documentPreviewKind, friendlyViewerError, isViewerCancellation, nearbyPageNumbers, openDocumentPreview, VIEWER_LIMITS } from './document-viewer'
import './viewer.css'

const fileSize = bytes => bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MiB` : `${Math.max(1, Math.ceil(bytes / 1024))} KiB`
const typeLabel = type => type === 'application/pdf' ? 'PDF document' : type === 'image/jpeg' ? 'JPEG image' : type === 'image/png' ? 'PNG image' : 'Word document'

/** Private bytes arrive through the parent loader; no document URL leaves this component. */
export default function DocumentViewer({ document: file, identityKey, loadBlob, onClose, onDownload, onReviewChange, reviewBusy = false, reviewed = false, returnFocusElement = null, folderContext = null }) {
  const titleId = useId(), helpId = useId(), pageInputId = useId(), jumpErrorId = useId(), folderContextId = useId()
  const folderDescription = [folderContext?.patientLabel, folderContext?.reference].filter(value => typeof value === 'string' && value.trim()).join(' · ')
  const scope = `${identityKey}:${file.id}:${file.path || ''}:${file.mimeType}:${file.sizeBytes}`
  const kind = documentPreviewKind(file)
  const [state, setState] = useState({ scope, status: kind === 'download' ? 'download' : 'loading', kind, pageCount: 0 })
  const [attempt, setAttempt] = useState(0), [pageNumber, setPageNumber] = useState(1), [jump, setJump] = useState('1'), [zoom, setZoom] = useState(1)
  const [rendering, setRendering] = useState(false), [pageError, setPageError] = useState(''), [jumpError, setJumpError] = useState(''), [limited, setLimited] = useState(false)
  const [renderedKey, setRenderedKey] = useState('')
  const [width, setWidth] = useState(700), [showText, setShowText] = useState(false), [pageText, setPageText] = useState(null), [action, setAction] = useState(''), [actionError, setActionError] = useState('')
  const modal = useRef(null), mainScroller = useRef(null), canvas = useRef(null), scroller = useRef(null), textToggle = useRef(null), resource = useRef(null), lifetime = useRef(0), currentScope = useRef(scope), renderNumber = useRef(0), actionLock = useRef(false)
  const callbacks = useRef({ loadBlob, onClose, onDownload, onReviewChange }); callbacks.current = { loadBlob, onClose, onDownload, onReviewChange }
  currentScope.current = scope
  const visible = state.scope === scope ? state : { scope, status: 'loading', kind, pageCount: 0 }
  const ready = visible.status === 'ready', pdf = visible.kind === 'pdf'
  const renderKey = `${scope}:${attempt}:${pageNumber}:${width}:${zoom}`

  useEffect(() => {
    const opener = returnFocusElement || window.document.activeElement, previousOverflow = window.document.body.style.overflow
    window.document.body.style.overflow = 'hidden'
    modal.current?.querySelector('[data-viewer-close]')?.focus()
    const keys = event => {
      if (event.key === 'Escape') { event.preventDefault(); callbacks.current.onClose(); return }
      if (event.key !== 'Tab' || !modal.current) return
      const controls = [...modal.current.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),summary,[tabindex="0"]')].filter(element => element.getClientRects().length)
      if (!controls.length) { event.preventDefault(); modal.current.focus(); return }
      if (event.shiftKey && (window.document.activeElement === controls[0] || !modal.current.contains(window.document.activeElement))) { event.preventDefault(); controls.at(-1).focus() }
      else if (!event.shiftKey && (window.document.activeElement === controls.at(-1) || !modal.current.contains(window.document.activeElement))) { event.preventDefault(); controls[0].focus() }
    }
    window.document.addEventListener('keydown', keys)
    return () => {
      window.document.body.style.overflow = previousOverflow
      window.document.removeEventListener('keydown', keys)
      if (opener?.isConnected && !opener.disabled) opener.focus()
    }
  }, [returnFocusElement])

  useEffect(() => {
    const controller = new AbortController(), generation = ++lifetime.current
    let handle = null
    const current = () => !controller.signal.aborted && currentScope.current === scope && lifetime.current === generation
    setPageNumber(1); setJump('1'); setZoom(1); setPageError(''); setJumpError(''); setLimited(false); setRenderedKey(''); setShowText(false); setPageText(null); setActionError(''); setAction(''); actionLock.current = false
    setState({ scope, kind, status: kind === 'download' ? 'download' : 'loading', pageCount: 0 })
    if (kind !== 'download') {
      ;(async () => {
        try {
          const blob = await callbacks.current.loadBlob(file, { signal: controller.signal })
          if (!current()) return
          handle = await openDocumentPreview(blob, file, { signal: controller.signal })
          if (!current()) { await handle.destroy(); return }
          resource.current = handle
          setState({ scope, status: 'ready', kind: handle.kind, pageCount: handle.pageCount })
        } catch (error) {
          if (current() && !isViewerCancellation(error)) setState({ scope, kind, status: 'error', pageCount: 0, error: friendlyViewerError(error).message })
        }
      })()
    }
    return () => { controller.abort(); lifetime.current += 1; renderNumber.current += 1; actionLock.current = false; if (resource.current === handle) resource.current = null; void handle?.destroy() }
  }, [scope, attempt, kind])

  useEffect(() => {
    const element = scroller.current
    if (!element) return
    const measure = () => {
      if (!element.clientWidth) return // The phone text view temporarily hides the canvas.
      const style = window.getComputedStyle(element)
      setWidth(Math.max(160, element.clientWidth - parseFloat(style.paddingLeft || 0) - parseFloat(style.paddingRight || 0)))
    }
    measure()
    if (typeof ResizeObserver === 'function') { const observer = new ResizeObserver(measure); observer.observe(element); return () => observer.disconnect() }
    window.addEventListener('resize', measure); return () => window.removeEventListener('resize', measure)
  }, [ready, scope])

  useEffect(() => {
    if (!ready || !resource.current || !canvas.current) return
    const controller = new AbortController(), request = ++renderNumber.current, generation = lifetime.current
    setRendering(true); setPageError(''); setLimited(false)
    resource.current.renderPage(canvas.current, pageNumber, { availableWidth: width, zoom, pixelRatio: window.devicePixelRatio || 1, signal: controller.signal }).then(layout => {
      if (!controller.signal.aborted && currentScope.current === scope && lifetime.current === generation && renderNumber.current === request) { setRendering(false); setLimited(layout.limited); setRenderedKey(renderKey) }
    }).catch(error => {
      if (!controller.signal.aborted && currentScope.current === scope && lifetime.current === generation && renderNumber.current === request) { setRendering(false); if (!isViewerCancellation(error)) setPageError(friendlyViewerError(error).message) }
    })
    return () => controller.abort()
  }, [ready, scope, attempt, pageNumber, width, zoom])

  useEffect(() => {
    if (!ready || !pdf || !showText || !resource.current?.readText) { setPageText(null); return }
    const controller = new AbortController(), generation = lifetime.current
    setPageText({ scope, pageNumber, loading: true })
    resource.current.readText(pageNumber, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted && currentScope.current === scope && lifetime.current === generation) setPageText({ scope, pageNumber, ...value })
    }).catch(error => {
      if (!controller.signal.aborted && currentScope.current === scope && lifetime.current === generation && !isViewerCancellation(error)) setPageText({ scope, pageNumber, error: 'Text from this page could not be read. The page preview and original download are still available.' })
    })
    return () => controller.abort()
  }, [ready, pdf, showText, pageNumber, scope, attempt])

  function goToPage(value) {
    if (!Number.isInteger(value) || value < 1 || value > visible.pageCount) { setJumpError(`Enter a page from 1 to ${visible.pageCount}.`); return }
    setPageNumber(value); setJump(String(value)); setJumpError('')
    if (scroller.current) { scroller.current.scrollTop = 0; scroller.current.scrollLeft = 0 }
    if (mainScroller.current) { mainScroller.current.scrollTop = 0; mainScroller.current.scrollLeft = 0 }
  }
  async function fileAction(type) {
    if (actionLock.current) return
    actionLock.current = true; setAction(type); setActionError('')
    const generation = lifetime.current, capturedScope = scope
    try {
      const result = type === 'download' ? await callbacks.current.onDownload(file) : await callbacks.current.onReviewChange(file, !reviewed)
      if (result?.error) throw result.error
    } catch (error) {
      const knownReviewError = error?.name === 'DocumentsError' && (error.code === 'VERSION_CONFLICT' || error.outcomeUnknown)
      if (currentScope.current === capturedScope && lifetime.current === generation) setActionError(type === 'review' ? knownReviewError && typeof error.message === 'string' ? error.message : 'The review status could not be confirmed. Close the viewer and refresh your folder before trying again.' : friendlyViewerError(error).message)
    } finally {
      if (currentScope.current === capturedScope && lifetime.current === generation) { actionLock.current = false; setAction('') }
    }
  }
  const text = pageText?.scope === scope && pageText.pageNumber === pageNumber ? pageText : null

  return <div className="viewer-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) callbacks.current.onClose() }}><section className="document-viewer" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={folderDescription ? `${folderContextId} ${helpId}` : helpId} ref={modal} tabIndex={-1}>
    <header className="viewer-header"><span className="viewer-file-icon">{kind === 'image' ? <ImageIcon size={25}/> : <FileText size={25}/>}</span><div className="viewer-file-title"><p>DOCUMENT VIEWER</p><h2 id={titleId} title={file.fileName}>{file.fileName}</h2>{folderDescription && <div className="viewer-folder-context" id={folderContextId}>HMR folder: {folderDescription}</div>}<span>{typeLabel(file.mimeType)} · {fileSize(file.sizeBytes)}{ready && pdf ? ` · ${visible.pageCount} page${visible.pageCount === 1 ? '' : 's'}` : ''}</span></div><button className="viewer-icon-button" data-viewer-close type="button" aria-label="Close document viewer" onClick={() => callbacks.current.onClose()}><X size={22}/></button></header>
    <div className="viewer-main" ref={mainScroller}>
    {ready && <div className="viewer-toolbar">{pdf && <div className="viewer-page-controls"><button type="button" className="viewer-button" disabled={pageNumber === 1} onClick={() => goToPage(pageNumber - 1)}>Previous</button><form onSubmit={event => { event.preventDefault(); goToPage(Number(jump)) }}><label htmlFor={pageInputId}>Page</label><input id={pageInputId} type="number" inputMode="numeric" min={1} max={visible.pageCount} value={jump} onChange={event => setJump(event.target.value)} aria-invalid={Boolean(jumpError)} aria-describedby={jumpError ? jumpErrorId : undefined} aria-label={`Page number, 1 to ${visible.pageCount}`}/><span>of {visible.pageCount}</span><button className="viewer-button viewer-go" type="submit">Go</button></form><button className="viewer-button" type="button" disabled={pageNumber === visible.pageCount} onClick={() => goToPage(pageNumber + 1)}>Next</button><span className="viewer-page-announcement" aria-live="polite">Page {pageNumber} of {visible.pageCount}</span></div>}<div className="viewer-zoom-controls"><div className="viewer-zoom-stepper"><button className="viewer-icon-button" type="button" aria-label="Zoom out" disabled={zoom <= VIEWER_LIMITS.minZoom} onClick={() => setZoom(value => Math.max(VIEWER_LIMITS.minZoom, Math.round((value - .25) * 100) / 100))}><Minus size={18}/></button><span aria-label={`Zoom ${Math.round(zoom * 100)} percent of fitted width`}>{Math.round(zoom * 100)}%</span><button className="viewer-icon-button" type="button" aria-label="Zoom in" disabled={zoom >= VIEWER_LIMITS.maxZoom} onClick={() => setZoom(value => Math.min(VIEWER_LIMITS.maxZoom, Math.round((value + .25) * 100) / 100))}><Plus size={18}/></button></div><button type="button" className="viewer-button viewer-fit-button" onClick={() => setZoom(1)} aria-label="Fit page to available width"><Maximize size={16}/><span className="viewer-wide-label">Fit width</span><span className="viewer-compact-label">Fit</span></button>{pdf && <button type="button" ref={textToggle} className={`viewer-button ${showText ? 'selected' : ''}`} onClick={() => setShowText(value => !value)} aria-expanded={showText} aria-label={showText ? 'Hide embedded page text' : 'Show embedded page text'}><Type size={17}/><span className="viewer-wide-label">Page text</span><span className="viewer-compact-label">Text</span></button>}</div></div>}
    {jumpError && <p id={jumpErrorId} className="viewer-inline-error" role="alert">{jumpError}</p>}
    {actionError && <p className="viewer-inline-error" role="alert">{actionError}</p>}
    <div className={`viewer-body ${showText ? 'with-text' : ''}`}>
      {visible.status === 'loading' && <div className="viewer-placeholder" role="status"><LoaderCircle size={32} className="spin"/><h3>Opening your document</h3><p>Loading the private file from your account.</p></div>}
      {visible.status === 'error' && <div className="viewer-placeholder"><AlertCircle size={34}/><h3>Preview unavailable</h3><p role="alert">{visible.error}</p><button className="viewer-button" onClick={() => { modal.current?.querySelector('[data-viewer-close]')?.focus(); setAttempt(value => value + 1) }}>Try preview again</button></div>}
      {visible.status === 'download' && <div className="viewer-placeholder"><FileText size={38}/><h3>Open this document in your document app</h3><p>Word documents are available as a download. The original file will open in an app that supports its format.</p><button className="viewer-button primary" type="button" disabled={Boolean(action)} onClick={() => fileAction('download')}><Download size={18}/>{action === 'download' ? 'Downloading…' : 'Download original'}</button></div>}
      <div className={`viewer-display ${ready ? '' : 'hidden'}`}>
        {pdf && visible.pageCount > 1 && <nav className="viewer-page-strip" aria-label="Nearby pages">{nearbyPageNumbers(pageNumber, visible.pageCount).map(number => <button type="button" key={number} className={number === pageNumber ? 'active' : ''} onClick={() => goToPage(number)} aria-current={number === pageNumber ? 'page' : undefined} aria-label={`Show page ${number}`}><FileText size={17}/><span>{number}</span></button>)}<span aria-live="polite">Page {pageNumber} of {visible.pageCount}</span></nav>}
        <div className="viewer-canvas-scroll" ref={scroller} tabIndex={ready ? 0 : -1} aria-label="Document page, scroll to see the full page">
          <div className="viewer-page-sheet" style={{ visibility: renderedKey === renderKey && !pageError ? 'visible' : 'hidden' }}><canvas ref={canvas} key={scope} role="img" aria-label={pdf ? `${file.fileName}, page ${pageNumber}` : file.fileName}/></div>
          {rendering && <div className="viewer-rendering" role="status"><LoaderCircle size={18} className="spin"/>Preparing {pdf ? `page ${pageNumber}` : 'image'}…</div>}
          {pageError && <div className="viewer-page-error" role="alert"><AlertCircle size={22}/><p>{pageError}</p></div>}
        </div>
        {limited && <p className="viewer-limit-note">The preview size is limited for this unusually large page. Download the original for more detail.</p>}
      </div>
      {ready && pdf && showText && <aside className="viewer-text-panel" tabIndex={0} aria-label={`Text from page ${pageNumber}`}><div><h3>Text from page {pageNumber}</h3><button className="viewer-icon-button" type="button" aria-label="Close page text" onClick={() => { setShowText(false); textToggle.current?.focus() }}><X size={18}/></button></div><p>This is text embedded in the PDF. No text recognition is applied to scanned images.</p>{text?.loading ? <p role="status">Reading page text…</p> : text?.error ? <p role="alert">{text.error}</p> : text?.text ? <><pre>{text.text}</pre>{text.truncated && <p>The text display is limited for this page. Download the original for the full content.</p>}</> : <div className="viewer-text-empty"><Type size={24}/><p>No embedded text was found on this page. You can read it in the page preview.</p></div>}</aside>}
    </div>
    </div>
    <footer className="viewer-footer"><div><span className={`viewer-review-state ${reviewed ? 'reviewed' : ''}`}>{reviewed ? <CheckCircle2 size={17}/> : <FileText size={17}/>} {reviewed ? 'Marked as reviewed' : 'Not marked as reviewed'}</span><p id={helpId}><LockKeyhole size={13}/>Private file. Original unchanged. Download it if anything appears missing.</p></div><div className="viewer-footer-actions"><button className="viewer-button" type="button" disabled={Boolean(action)} onClick={() => fileAction('download')} aria-label={`Download original ${file.fileName}`}><Download size={18}/>{action === 'download' ? 'Downloading…' : 'Download original'}</button>{onReviewChange && <button className={`viewer-button ${reviewed ? '' : 'primary'}`} type="button" disabled={reviewBusy || Boolean(action)} onClick={() => fileAction('review')}>{reviewBusy || action === 'review' ? <LoaderCircle className="spin" size={18}/> : <Check size={18}/>} {reviewBusy || action === 'review' ? 'Saving review…' : reviewed ? 'Mark as not reviewed' : 'Mark as reviewed'}</button>}</div></footer>
  </section></div>
}
