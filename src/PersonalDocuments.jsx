import { Component, lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { CalendarDays, Camera, CheckCircle2, ChevronDown, ChevronRight, ClipboardList, CloudUpload, Download, Eye, FileCheck2, FileText, FolderClosed, FolderOpen, LoaderCircle, LockKeyhole, LogOut, Menu, Plus, RefreshCw, Search, ShieldCheck, Upload, Users, X } from 'lucide-react'
import { supabase } from './supabase'
import { attachmentFilename, completeDocumentUpload, createDocumentsApi, describeDocumentFile, documentAccessRevoked, DocumentsError } from './documents-api'
import DocumentScanner from './DocumentScanner'
import { canPreviewDocument, documentReviewVersion, folderWorkflow, isDocumentReviewed } from './folder-workflow'
import { DOCUMENT_TIME_ZONE, documentSavedDate, documentMonthKey, groupDocumentsByMonth } from './document-months'
import './documents.css'

const DocumentViewer = lazy(() => import('./DocumentViewer'))
const realApi = createDocumentsApi(supabase)
const ACCEPT = '.pdf,.docx,.png,.jpg,.jpeg,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/png,image/jpeg'
const CATEGORIES = [
  { id: 'other', label: 'HMR documents', singular: 'HMR document', icon: FileText, tone: 'teal', hint: 'Notes and supporting documents' },
  { id: 'consent', label: 'Consent forms', singular: 'consent form', icon: ShieldCheck, tone: 'violet', hint: 'Consent documents for this HMR' },
  { id: 'referral', label: 'Referrals', singular: 'referral', icon: ClipboardList, tone: 'blue', hint: 'Referral letters and attachments' },
  { id: 'report', label: 'Reports', singular: 'report', icon: FileCheck2, tone: 'amber', hint: 'Your saved report documents' },
]
const labelFor = kind => CATEGORIES.find(category => category.id === kind)?.label || 'Documents'
const dateLabel = value => value ? new Date(value).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: DOCUMENT_TIME_ZONE }) : 'Not recorded'
const messageOf = error => error?.message || 'The request could not be completed. Please try again.'
const sizeLabel = value => value >= 1024 * 1024 ? `${(value / (1024 * 1024)).toFixed(1)} MiB` : value >= 1024 ? `${Math.ceil(value / 1024)} KiB` : `${value} B`
const fileType = name => name.split('.').at(-1)?.toUpperCase() || 'FILE'
const initials = name => (name || 'PA').split(' ').filter(Boolean).slice(0, 2).map(value => value[0]).join('')
const busyPhase = phase => ['reserving', 'checking', 'uploading', 'confirming'].includes(phase)
const reservationFor = doc => ({ documentId: doc.id, bucket: doc.bucket, path: doc.path, expiresAt: doc.expiresAt })
const descriptorFor = doc => ({ fileName: doc.fileName, mimeType: doc.mimeType, sizeBytes: doc.sizeBytes })

function Brand() { return <div className="brand connected-brand"><span className="brand-mark"><Plus size={26} strokeWidth={3}/><span/></span><span>pharmassist<span className="brand-sub">CONNECTED CARE</span></span></div> }

function ViewerLoadState({ onClose, failed = false, returnFocusElement }) {
  const button = useRef(null), close = useRef(onClose); close.current = onClose
  useEffect(() => {
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'; button.current?.focus()
    const keyboard = event => {
      if (event.key === 'Escape') { event.preventDefault(); close.current() }
      if (event.key === 'Tab') { event.preventDefault(); button.current?.focus() }
    }
    document.addEventListener('keydown', keyboard)
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', keyboard); if (returnFocusElement?.isConnected && !returnFocusElement.disabled) returnFocusElement.focus() }
  }, [])
  return <div className="modal-backdrop"><section className="modal doc-viewer-loading" role="dialog" aria-modal="true" aria-labelledby="doc-viewer-loading-title"><div className="doc-loading">{failed ? <FileText size={30}/> : <LoaderCircle size={30} className="spin"/>}<h2 id="doc-viewer-loading-title">{failed ? 'The viewer could not open' : 'Opening your document'}</h2><p>{failed ? 'Try again, or download the file to open it on your device.' : 'Loading the viewer. Your file stays private to your account.'}</p></div><footer className="modal-actions doc-viewer-loading-actions"><button ref={button} className="button secondary" onClick={onClose}>Close</button></footer></section></div>
}
class ViewerBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? <ViewerLoadState failed onClose={this.props.onClose} returnFocusElement={this.props.returnFocusElement}/> : this.props.children }
}

function GettingStarted() {
  return <ol className="doc-start-steps" aria-label="How to use your document workspace">
    <li><span>1</span><div><strong>Create a folder</strong><p>Use a fictional patient or case label.</p></div></li>
    <li><span>2</span><div><strong>Choose a document type</strong><p>HMR document, consent, referral or report.</p></div></li>
    <li><span>3</span><div><strong>Save and download</strong><p>Choose a file. Download it once saved.</p></div></li>
  </ol>
}

function SavedDocumentsPanel({ documents, monthFilter, onMonthChange, categoryFilter, onCategoryChange, fileSearch, onSearchChange, onClearFilters, showFolders = false, foldersById, onOpenFolder, onAllFolders, renderViewAction, onDownload, onReviewChange, actionBusy, emptyHint }) {
  const id = useId()
  // Build choices from the whole saved scope so search/type filters never hide months.
  const months = groupDocumentsByMonth(documents)
  const query = fileSearch.trim().toLowerCase()
  const filtered = documents.filter(doc => (monthFilter === 'all' || documentMonthKey(doc) === monthFilter)
    && (categoryFilter === 'all' || doc.kind === categoryFilter)
    && `${doc.fileName} ${labelFor(doc.kind)}`.toLowerCase().includes(query))
  const groups = groupDocumentsByMonth(filtered)
  const filtersActive = Boolean(query) || categoryFilter !== 'all' || monthFilter !== 'all'
  return <section className="panel doc-files-panel" aria-labelledby={`${id}-title`}>
    <div className="section-title"><div><h2 id={`${id}-title`}>Saved documents <span className="count-pill">{documents.length}</span></h2><p id={`${id}-month-help`}>Grouped by upload month (Melbourne time).</p><p className="doc-month-explanation">Uses when the file was saved. Dates written inside referrals or scans do not change the grouping.</p></div></div>
    {documents.length > 0 && <div className="doc-files-tools">
      <div className="doc-month-toolbar">
        <div className="doc-file-search-label"><label htmlFor={`${id}-search`}>Find a file</label><div className="search-input"><Search size={19}/><input id={`${id}-search`} value={fileSearch} onChange={event => onSearchChange(event.target.value)} placeholder={showFolders ? 'Search across saved files' : 'Search files in this folder'} aria-label={showFolders ? 'Search saved files across your HMR folders' : 'Search saved files in this folder'}/>{fileSearch && <button className="clear-search" aria-label="Clear file search" onClick={() => onSearchChange('')}><X size={18}/></button>}</div></div>
        <label className="doc-month-field" htmlFor={`${id}-month`}><span>Month / year</span><span className="doc-select-wrap"><select id={`${id}-month`} value={monthFilter} onChange={event => onMonthChange(event.target.value)} aria-describedby={`${id}-month-help`}><option value="all">All months ({documents.length})</option>{months.map(month => <option key={month.key} value={month.key}>{month.label} ({month.documents.length})</option>)}</select><ChevronDown size={18} aria-hidden="true"/></span></label>
      </div>
      <div className="doc-category-filters" role="group" aria-label="Filter saved files by document type"><button className={categoryFilter === 'all' ? 'selected' : ''} aria-pressed={categoryFilter === 'all'} onClick={() => onCategoryChange('all')}>All files <span>{documents.length}</span></button>{CATEGORIES.map(category => { const count = documents.filter(doc => doc.kind === category.id).length; return <button key={category.id} className={categoryFilter === category.id ? 'selected' : ''} aria-pressed={categoryFilter === category.id} onClick={() => onCategoryChange(category.id)}>{category.label}<span>{count}</span></button> })}</div>
      <div className="doc-filter-summary"><p role="status" aria-live="polite">{filtered.length} of {documents.length} saved file{documents.length === 1 ? '' : 's'} shown</p>{filtersActive && <button className="button secondary" onClick={onClearFilters}>Clear file filters</button>}</div>
    </div>}
    {groups.length ? <div className="doc-month-groups">{groups.map(month => <section className="doc-month-group" key={month.key} aria-labelledby={`${id}-month-${month.key}`}>
      <header className="doc-month-heading"><h3 id={`${id}-month-${month.key}`}><CalendarDays size={19}/>{month.label}</h3><span>{month.documents.length} file{month.documents.length === 1 ? '' : 's'}</span></header>
      <div className="doc-file-list">{month.documents.map(doc => {
        const folder = showFolders ? foldersById.get(doc.hmrId) : null
        const context = folder ? ` in ${folder.patientLabel} (${folder.reference})` : ''
        const savedAt = documentSavedDate(doc)
        return <article className="doc-file-row" key={doc.id} aria-labelledby={`${id}-file-${doc.id}`}>
          <span className="doc-file-format"><FileText size={22}/><small>{fileType(doc.fileName)}</small></span>
          <div className="doc-file-main"><strong id={`${id}-file-${doc.id}`}>{doc.fileName}</strong><p>{labelFor(doc.kind)} <span>·</span> {sizeLabel(doc.sizeBytes)}</p><p>{savedAt ? `Uploaded ${dateLabel(savedAt)}` : 'Upload date not recorded'}</p><span className={`doc-review-state ${isDocumentReviewed(doc) ? 'reviewed' : ''}`}>{isDocumentReviewed(doc) ? <CheckCircle2 size={16}/> : <FileCheck2 size={16}/>} {isDocumentReviewed(doc) ? `Reviewed ${dateLabel(doc.reviewedAt)}` : 'Not reviewed'}</span>
            {folder && <div className="doc-file-folder"><span className="doc-file-folder-label"><FolderClosed size={16}/><span>{folder.patientLabel}<small>{folder.reference}</small></span></span><button className="button secondary" onClick={() => onOpenFolder(folder.id)} aria-label={`Open HMR folder for ${folder.patientLabel} (${folder.reference})`}>Open HMR folder</button></div>}
          </div>
          <div className="doc-file-actions" role="group" aria-label={`Actions for ${doc.fileName}${context}`}>{renderViewAction(doc, false, context)}{canPreviewDocument(doc) && <button className="button secondary" disabled={Boolean(actionBusy)} onClick={() => onDownload(doc)} aria-label={`Download ${doc.fileName}${context}`}>{actionBusy === `download:${doc.id}` ? <LoaderCircle size={17} className="spin"/> : <Download size={17}/>}Download</button>}<button className="button doc-review-button" disabled={Boolean(actionBusy)} onClick={() => onReviewChange(doc, !isDocumentReviewed(doc)).catch(() => {})} aria-label={`${isDocumentReviewed(doc) ? 'Mark as not reviewed' : 'Mark as reviewed'}: ${doc.fileName}${context}`}>{actionBusy === `review:${doc.id}` && <LoaderCircle size={17} className="spin"/>}{actionBusy === `review:${doc.id}` ? 'Saving review…' : isDocumentReviewed(doc) ? 'Mark as not reviewed' : 'Mark as reviewed'}</button></div>
        </article>
      })}</div>
    </section>)}</div> : <div className="empty-state"><FileText size={31}/><h3>{filtersActive ? 'No files match these filters' : 'No files saved yet'}</h3><p>{filtersActive ? 'Try another month, filename or document type, or clear the file filters.' : showFolders ? 'Open an HMR folder to add a document. Saved files will appear here by month.' : emptyHint}</p>{showFolders && !filtersActive && <button className="button secondary" onClick={onAllFolders}><FolderClosed size={17}/>My HMR folders</button>}</div>}
  </section>
}

function FolderDialog({ busy, onClose, onCreate }) {
  const [patientLabel, setPatientLabel] = useState('TEST '), [title, setTitle] = useState(''), [error, setError] = useState(''), [invalidField, setInvalidField] = useState('')
  const box = useRef(null), titleOptions = useRef(null), lock = useRef(false), request = useRef(null), closeRef = useRef(onClose), busyRef = useRef(busy)
  closeRef.current = onClose; busyRef.current = busy
  useEffect(() => {
    const previous = document.activeElement, overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const input = box.current?.querySelector('input')
    input?.focus(); input?.setSelectionRange(input.value.length, input.value.length)
    const keyboard = event => {
      if (event.key === 'Escape' && !busyRef.current) { event.preventDefault(); closeRef.current() }
      if (event.key !== 'Tab') return
      const controls = [...box.current.querySelectorAll('button:not([disabled]),input:not([disabled]),summary')].filter(control => control.getClientRects().length)
      if (!controls.length) { event.preventDefault(); box.current.focus(); return }
      if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1).focus() }
      else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus() }
    }
    document.addEventListener('keydown', keyboard)
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', keyboard); previous?.focus() }
  }, [])
  async function submit(event) {
    event.preventDefault(); if (busy || lock.current) return
    setError(''); setInvalidField('')
    const payload = { patientLabel: patientLabel.trim(), title: title.trim() || 'Home Medicines Review' }
    if (!/^TEST[\s_:-]/i.test(payload.patientLabel) || payload.patientLabel.length < 6 || payload.patientLabel.length > 120 || /[\x00-\x1f\x7f]/.test(payload.patientLabel)) {
      setError('Enter a fictional label beginning with TEST, for example TEST Alex Example.')
      setInvalidField('patientLabel'); box.current.querySelector('#doc-patient-label')?.focus(); return
    }
    if (payload.title.length < 2 || payload.title.length > 160 || /[\x00-\x1f\x7f]/.test(payload.title)) {
      setError('Use a folder title of 2–160 characters, or leave it blank for Home Medicines Review.')
      setInvalidField('title'); titleOptions.current.open = true; box.current.querySelector('#doc-folder-name')?.focus(); return
    }
    lock.current = true
    const signature = JSON.stringify(payload)
    if (request.current?.signature !== signature) request.current = { signature, id: crypto.randomUUID() }
    try { await onCreate(payload, request.current.id) }
    catch (err) { setError(messageOf(err)); if (!err.outcomeUnknown) request.current = null }
    finally { lock.current = false }
  }
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <section className="modal doc-folder-modal" role="dialog" aria-modal="true" aria-labelledby="doc-folder-dialog-title" aria-describedby="doc-folder-dialog-description" tabIndex={-1} ref={box}>
      <header className="modal-header"><div><h2 id="doc-folder-dialog-title">Create an HMR folder</h2><p id="doc-folder-dialog-description">Give it a label, then add your documents.</p></div><button className="icon-button" onClick={onClose} disabled={busy} aria-label="Close folder dialog"><X size={21}/></button></header>
      <form onSubmit={submit} noValidate>
        <div className="modal-body">
          {error && <div className="error-banner" id="doc-folder-error" role="alert">{error}</div>}
          <label className="field" htmlFor="doc-patient-label"><span>Fictional patient or case label <b>Required</b></span><input id="doc-patient-label" value={patientLabel} onChange={event => setPatientLabel(event.target.value)} maxLength={120} required disabled={busy} placeholder="TEST Alex Example" aria-invalid={invalidField === 'patientLabel' || undefined} aria-describedby={invalidField === 'patientLabel' ? 'doc-label-help doc-folder-error' : 'doc-label-help'}/><small id="doc-label-help">Keep TEST at the start. Use a sample name or case number, never a real patient's details.</small></label>
          <details className="doc-optional-title" ref={titleOptions}><summary><span>Folder title <small>Optional</small><strong>{title.trim() || 'Home Medicines Review'}</strong></span><ChevronDown size={18}/></summary><label className="field" htmlFor="doc-folder-name"><span>Custom title</span><input id="doc-folder-name" value={title} onChange={event => setTitle(event.target.value)} maxLength={160} disabled={busy} placeholder="Home Medicines Review" aria-invalid={invalidField === 'title' || undefined} aria-describedby={invalidField === 'title' ? 'doc-title-help doc-folder-error' : 'doc-title-help'}/><small id="doc-title-help">Leave blank to use Home Medicines Review.</small></label></details>
          <p className="doc-folder-next"><Upload size={18}/><span>Next, upload or scan a document. This folder stays private to your account.</span></p>
        </div>
        <footer className="modal-actions"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>Cancel</button><button className="button primary" type="submit" disabled={busy}>{busy ? <LoaderCircle size={17} className="spin"/> : <FolderOpen size={17}/>} {busy ? 'Creating folder…' : 'Create folder'}</button></footer>
      </form>
    </section>
  </div>
}

/** API injection is for isolated component QA; the normal entry point always uses realApi. */
export default function PersonalDocuments({ session, onSignOut, onOpenShared, api = realApi }) {
  const userId = session.user.id
  const [workspace, setWorkspace] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const [notice, setNotice] = useState(null), [search, setSearch] = useState(''), [selectedId, setSelectedId] = useState(null), [categoryFilter, setCategoryFilter] = useState('all'), [fileSearch, setFileSearch] = useState(''), [uploadKind, setUploadKind] = useState('')
  const [activeView, setActiveView] = useState('folders'), [monthFilter, setMonthFilter] = useState('all')
  const [creating, setCreating] = useState(false), [actionBusy, setActionBusy] = useState(''), [task, setTask] = useState(null), [mobileOpen, setMobileOpen] = useState(false), [signingOut, setSigningOut] = useState(false)
  const [cleanedIds, setCleanedIds] = useState(() => new Set()), [scanner, setScanner] = useState(null), [viewer, setViewer] = useState(null)
  const scannerRef = useRef(null), scannerTriggerRef = useRef(null), scannerReturnRef = useRef(null), transferRef = useRef(null), selectionRef = useRef({ hmrId: selectedId, kind: uploadKind })
  selectionRef.current = { hmrId: selectedId, kind: uploadKind }
  const viewerRef = useRef(null), viewerTriggerRef = useRef(null), contextualUploads = useRef(new WeakMap())
  const sidebarRef = useRef(null)
  const life = useRef({ active: false, generation: 0 }), currentUser = useRef(userId), readSequence = useRef(0), opened = useRef(null)
  const taskRef = useRef(null), fileRef = useRef(null), actionLock = useRef(null), snapshotRef = useRef(null), urls = useRef(new Set()), timers = useRef(new Set())
  currentUser.current = userId
  const stamp = () => ({ userId, generation: life.current.generation })
  const isCurrent = token => life.current.active && currentUser.current === token.userId && life.current.generation === token.generation
  const releaseUrls = () => { urls.current.forEach(url => URL.revokeObjectURL(url)); urls.current.clear(); timers.current.forEach(timer => clearTimeout(timer)); timers.current.clear() }
  const updateTask = next => { taskRef.current = next; setTask(next) }
  const closeScanner = () => {
    if (scannerRef.current) scannerReturnRef.current = { token: scannerRef.current, element: scannerTriggerRef.current }
    scannerRef.current = null; setScanner(null)
  }
  const closeViewer = () => { viewerRef.current = null; setViewer(null) }
  const clearFiles = () => { taskRef.current = null; fileRef.current = null; setTask(null); closeScanner(); closeViewer(); releaseUrls() }

  const refresh = useCallback(async () => {
    const token = { userId, generation: life.current.generation }, sequence = ++readSequence.current
    const current = () => life.current.active && currentUser.current === token.userId && life.current.generation === token.generation && readSequence.current === sequence
    if (!current()) return null
    setLoading(true); setError('')
    try {
      if (!opened.current || opened.current.userId !== userId || opened.current.generation !== token.generation) opened.current = { userId, generation: token.generation, promise: api.openAccount(userId) }
      await opened.current.promise
      if (!current()) return null
      const next = await api.workspace(userId)
      if (!current()) return null
      snapshotRef.current = next; setWorkspace(next)
      if (viewerRef.current && !next.documents.some(doc => doc.id === viewerRef.current.documentId && doc.hmrId === viewerRef.current.hmrId && doc.status === 'ready')) {
        viewerRef.current = null; setViewer(null)
        setNotice({ kind: 'warning', text: 'This file is no longer available. The viewer was closed.' })
      }
      if (scannerRef.current && !next.hmrs.some(hmr => hmr.id === scannerRef.current.hmrId)) {
        scannerRef.current = null; setScanner(null)
        setNotice({ kind: 'warning', text: 'This folder is no longer available. The scan was closed without uploading it.' })
      }
      const savedTask = taskRef.current?.reservation && next.documents.find(doc => doc.id === taskRef.current.reservation.documentId && doc.status === 'ready')
      if (savedTask) { taskRef.current = null; fileRef.current = null; setTask(null); setFileSearch(''); setCategoryFilter('all'); setMonthFilter('all') }
      return next
    } catch (err) {
      if (current()) {
        opened.current = null
        if (documentAccessRevoked(err) || err.code === 'INVALID_RESPONSE') { viewerRef.current = null; setViewer(null); scannerRef.current = null; setScanner(null); snapshotRef.current = null; setWorkspace(null); taskRef.current = null; fileRef.current = null; setTask(null); urls.current.forEach(url => URL.revokeObjectURL(url)); urls.current.clear(); timers.current.forEach(timer => clearTimeout(timer)); timers.current.clear() }
        setError(messageOf(err))
      }
      throw err
    } finally { if (current()) setLoading(false) }
  }, [api, userId])

  useEffect(() => {
    life.current.active = true; life.current.generation += 1
    setWorkspace(null); snapshotRef.current = null; setSearch(''); setSelectedId(null); setActiveView('folders'); setMonthFilter('all'); setCategoryFilter('all'); setFileSearch(''); setUploadKind(''); setMobileOpen(false); setNotice(null); setError(''); setCreating(false); setActionBusy(''); setTask(null); setCleanedIds(new Set()); setSigningOut(false); setScanner(null); scannerRef.current = null; scannerReturnRef.current = null; scannerTriggerRef.current = null; setViewer(null); viewerRef.current = null; viewerTriggerRef.current = null; contextualUploads.current = new WeakMap()
    opened.current = null; taskRef.current = null; fileRef.current = null; actionLock.current = null
    refresh().catch(() => {})
    return () => { viewerRef.current = null; scannerRef.current = null; life.current.active = false; life.current.generation += 1; readSequence.current += 1; opened.current = null; taskRef.current = null; fileRef.current = null; actionLock.current = null; urls.current.forEach(url => URL.revokeObjectURL(url)); urls.current.clear(); timers.current.forEach(timer => clearTimeout(timer)); timers.current.clear() }
  }, [userId, refresh])
  useEffect(() => {
    const focus = () => { if (document.visibilityState === 'visible' && life.current.active && !signingOut) refresh().catch(() => {}) }
    window.addEventListener('focus', focus); document.addEventListener('visibilitychange', focus)
    return () => { window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', focus) }
  }, [refresh, signingOut])

  useEffect(() => {
    if (!mobileOpen) return
    const previous = document.activeElement, overflow = document.body.style.overflow
    const mobile = window.matchMedia('(max-width: 960px)')
    if (!mobile.matches) { setMobileOpen(false); return }
    document.body.style.overflow = 'hidden'
    sidebarRef.current?.querySelector('button')?.focus()
    const keyboard = event => {
      if (event.key === 'Escape') { event.preventDefault(); setMobileOpen(false); return }
      if (event.key !== 'Tab') return
      const controls = [...sidebarRef.current.querySelectorAll('button:not([disabled])')].filter(control => control.getClientRects().length)
      if (!controls.length) return
      if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1).focus() }
      else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus() }
    }
    const resized = event => { if (!event.matches) setMobileOpen(false) }
    document.addEventListener('keydown', keyboard); mobile.addEventListener('change', resized)
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', keyboard); mobile.removeEventListener('change', resized); previous?.focus() }
  }, [mobileOpen])

  useEffect(() => {
    const pending = scannerReturnRef.current
    if (scanner || !pending) return
    if (!isCurrent(pending.token) || !pending.element?.isConnected) { scannerReturnRef.current = null; return }
    const focused = document.activeElement
    if (focused !== document.body && focused !== pending.element && focused !== transferRef.current) { scannerReturnRef.current = null; return }
    if (!pending.element.disabled) { pending.element.focus(); scannerReturnRef.current = null }
    else if (focused === document.body) transferRef.current?.focus()
  }, [scanner, actionBusy, task?.phase, workspace])

  function reportError(err) {
    if (documentAccessRevoked(err)) { snapshotRef.current = null; setWorkspace(null); clearFiles(); opened.current = null }
    setNotice({ kind: 'error', text: messageOf(err) })
  }
  async function reloadAfterSave(text, token) {
    if (!isCurrent(token)) return
    clearFileFilters()
    setNotice({ kind: 'success', text })
    try { await refresh() }
    catch (err) { if (isCurrent(token)) setNotice({ kind: 'warning', text: `${text} The latest folder list could not be loaded. Select Refresh to check your saved records.` }) }
  }
  async function createHmr(payload, requestId) {
    if (actionLock.current) throw new DocumentsError('Another action is still running. Please wait.', { code: 'BUSY' })
    const token = stamp(), lock = Symbol('create-folder')
    actionLock.current = lock; setActionBusy('create')
    try {
      const result = await api.createHmr(payload, requestId)
      if (!isCurrent(token)) return
      setCreating(false); setActiveView('folders'); setSelectedId(result.hmrId); setSearch(''); clearFileFilters(); setUploadKind('')
      await reloadAfterSave('Folder created. Add the referral first, or choose another document type.', token)
    } catch (err) { if (isCurrent(token)) reportError(err); throw err }
    finally { if (actionLock.current === lock) { actionLock.current = null; if (isCurrent(token)) setActionBusy('') } }
  }

  async function runUpload(uploadTask) {
    if (!uploadTask || actionLock.current) return
    const token = stamp(), taskId = uploadTask.id
    const lock = Symbol('upload')
    actionLock.current = lock; setActionBusy('upload')
    const current = () => isCurrent(token) && taskRef.current?.id === taskId
    const update = patch => { if (current()) updateTask({ ...taskRef.current, ...patch }) }
    try {
      const result = await completeDocumentUpload({
        api, hmrId: uploadTask.hmrId, kind: uploadTask.kind, descriptor: uploadTask.descriptor,
        file: fileRef.current?.taskId === taskId ? fileRef.current.file : null,
        requestId: uploadTask.requestId, reservation: uploadTask.reservation,
        isCurrent: current,
        onReservation: reservation => update({ reservation }),
        onStage: phase => update({ phase, error: '', code: '' }),
      })
      if (!current()) return
      fileRef.current = null
      update({ phase: 'saved', reservation: result.reservation, error: '', code: '' })
      await reloadAfterSave(`${uploadTask.descriptor.fileName} was saved in your account.`, token)
    } catch (err) {
      if (!current()) return
      update({ phase: 'attention', error: messageOf(err), code: err.code, outcomeUnknown: Boolean(err.outcomeUnknown) })
      if (documentAccessRevoked(err)) reportError(err)
      else { try { await refresh() } catch {} }
    } finally { if (actionLock.current === lock) { actionLock.current = null; if (isCurrent(token)) setActionBusy('') } }
  }
  function beginFileUpload(file, kind, existing = null, context = null) {
    const token = context || stamp(), hmrId = context?.hmrId || existing?.hmrId || selectedId
    if (!isCurrent(token) || snapshotRef.current?.account.userId !== token.userId) throw new DocumentsError('Your account changed. Reopen the folder before adding a file.', { code: 'SESSION_CHANGED' })
    if (!file || !hmrId || !snapshotRef.current.hmrs.some(hmr => hmr.id === hmrId)) throw new DocumentsError('This folder is no longer available. Refresh your folders and try again.', { code: 'NOT_FOUND' })
    if (!CATEGORIES.some(category => category.id === kind)) throw new DocumentsError('Choose a document type before adding a file.', { code: 'VALIDATION' })
    if (actionLock.current || (taskRef.current && taskRef.current.phase !== 'saved')) throw new DocumentsError('Finish the current upload before adding another file.', { code: 'BUSY' })
    const descriptor = describeDocumentFile(file)
    if (existing && (descriptor.fileName !== existing.fileName || descriptor.mimeType !== existing.mimeType || descriptor.sizeBytes !== existing.sizeBytes)) throw new DocumentsError('Choose the original file with the same name, type and size to resume this upload.', { code: 'VALIDATION' })
    const next = { id: crypto.randomUUID(), requestId: crypto.randomUUID(), hmrId, kind, descriptor, reservation: existing ? reservationFor(existing) : null, phase: 'reserving', error: '' }
    // Retain the actual File before scanner cleanup; the same bytes are retried.
    fileRef.current = { taskId: next.id, file }; updateTask(next); setNotice(null)
    runUpload(next)
    return true
  }
  function rememberUploadTarget(event, context) { contextualUploads.current.set(event.currentTarget, Object.freeze({ ...context })) }
  function chooseFile(event, kind, existing = null, context = null) {
    const input = event.currentTarget, file = input.files?.[0]
    const destination = contextualUploads.current.get(input) || context
    contextualUploads.current.delete(input); input.value = ''
    if (!file) return
    try { beginFileUpload(file, destination?.kind || kind, existing, destination) } catch (err) { reportError(err) }
  }
  function openScanner(event, target = null) {
    if (scannerRef.current || viewerRef.current || actionLock.current || (taskRef.current && taskRef.current.phase !== 'saved')) return
    const targetFolder = target?.hmrId || selectedId, targetKind = target?.kind || uploadKind
    if (selectionRef.current.hmrId !== targetFolder) return
    const folder = snapshotRef.current?.hmrs.find(hmr => hmr.id === targetFolder)
    const category = CATEGORIES.find(item => item.id === targetKind), token = stamp()
    if (!folder || !category || !isCurrent(token) || snapshotRef.current.account.userId !== userId) return
    const next = Object.freeze({ ...token, id: crypto.randomUUID(), hmrId: folder.id, kind: category.id, patientLabel: folder.patientLabel, categoryLabel: category.label })
    selectionRef.current = { hmrId: folder.id, kind: category.id }; setUploadKind(category.id)
    scannerTriggerRef.current = event.currentTarget; scannerReturnRef.current = null
    scannerRef.current = next; setScanner(next); setNotice(null)
  }
  async function saveScan(file, destination, { signal } = {}) {
    const valid = () => !signal?.aborted && isCurrent(destination) && scannerRef.current?.id === destination.id
      && selectionRef.current.hmrId === destination.hmrId && selectionRef.current.kind === destination.kind
    if (!valid()) throw new DocumentsError('This scan is no longer active. Reopen the scanner from your folder.', { code: signal?.aborted ? 'ABORTED' : 'SESSION_CHANGED' })
    // Returning from the native picker may refresh the page data. Verify access
    // again at commit while preserving the original owner/folder/category target.
    const next = await refresh()
    if (!valid()) throw new DocumentsError('This scan is no longer active.', { code: signal?.aborted ? 'ABORTED' : 'SESSION_CHANGED' })
    if (!next) throw new DocumentsError('Your folders are still refreshing. Try Save PDF to folder again.', { code: 'BUSY' })
    if (next.account.userId !== destination.userId || !next.hmrs.some(hmr => hmr.id === destination.hmrId)) throw new DocumentsError('This folder is no longer available to your account.', { code: 'NOT_FOUND' })
    const accepted = beginFileUpload(file, destination.kind, null, destination)
    if (accepted) closeScanner()
    return accepted
  }
  function openDocument(document, event) {
    if (!canPreviewDocument(document)) { download(document); return }
    if (scannerRef.current || actionLock.current) return
    const token = stamp(), current = snapshotRef.current?.documents.find(item => item.id === document.id && item.hmrId === document.hmrId && item.status === 'ready')
    if (!current || !isCurrent(token) || snapshotRef.current.account.userId !== userId) return
    const next = Object.freeze({ ...token, id: crypto.randomUUID(), documentId: current.id, hmrId: current.hmrId })
    viewerTriggerRef.current = event?.currentTarget || null; viewerRef.current = next; setViewer(next)
  }
  const loadViewerBlob = useCallback(async (document, { signal } = {}) => {
    const target = viewerRef.current
    const active = () => target && !signal?.aborted && life.current.active && currentUser.current === target.userId
      && life.current.generation === target.generation && viewerRef.current?.id === target.id
    const currentDocument = () => snapshotRef.current?.account.userId === target?.userId
      ? snapshotRef.current.documents.find(item => item.id === target.documentId && item.hmrId === target.hmrId && item.status === 'ready') : null
    if (!active() || document.id !== target.documentId) throw new DocumentsError('The viewer is no longer active.', { code: 'ABORTED' })
    const current = currentDocument()
    if (!current || current.path !== document.path || current.mimeType !== document.mimeType) throw new DocumentsError('The file changed. Close the viewer and open it again.', { code: 'INVALID_STATE' })
    try {
      const blob = await api.download(current, { signal })
      if (!active() || !currentDocument()) throw new DocumentsError('The viewer is no longer active.', { code: 'ABORTED' })
      return blob
    } catch (err) {
      if (active() && documentAccessRevoked(err)) {
        viewerRef.current = null; setViewer(null); scannerRef.current = null; setScanner(null)
        snapshotRef.current = null; setWorkspace(null); taskRef.current = null; fileRef.current = null; setTask(null); opened.current = null
        urls.current.forEach(url => URL.revokeObjectURL(url)); urls.current.clear(); timers.current.forEach(timer => clearTimeout(timer)); timers.current.clear()
        setNotice({ kind: 'error', text: messageOf(err) })
      }
      throw err
    }
  }, [api, userId])
  async function changeDocumentReview(document, reviewed) {
    if (actionLock.current) throw new DocumentsError('Another action is still running. Please wait.', { code: 'BUSY' })
    const token = stamp(), expectedVersion = documentReviewVersion(document), lock = Symbol('document-review')
    const current = snapshotRef.current?.documents.find(item => item.id === document.id && item.hmrId === document.hmrId && item.status === 'ready')
    if (!isCurrent(token) || !current || snapshotRef.current.account.userId !== token.userId) {
      const unavailable = new DocumentsError('This file is no longer available in your account.', { code: 'NOT_FOUND' })
      if (isCurrent(token)) reportError(unavailable)
      throw unavailable
    }
    actionLock.current = lock; setActionBusy(`review:${document.id}`); setNotice(null)
    try {
      const result = await api.setDocumentReviewed({ documentId: document.id, reviewed, expectedVersion })
      if (!isCurrent(token)) return
      try {
        const latest = await refresh()
        if (isCurrent(token)) setNotice({ kind: latest ? 'success' : 'warning', text: latest ? 'Review change saved. The checklist shows the latest file status.' : 'Review change saved, but the latest checklist has not loaded. Refresh before changing it again.' })
      } catch (refreshError) {
        if (isCurrent(token)) setNotice({ kind: 'warning', text: 'Review change saved, but the latest checklist could not load. Refresh to check the saved status.' })
      }
      return result
    } catch (err) {
      if (!isCurrent(token)) return
      if (documentAccessRevoked(err)) { reportError(err); throw err }
      if (err.outcomeUnknown || err.code === 'VERSION_CONFLICT') {
        let reloaded = false
        try { reloaded = Boolean(await refresh()) } catch {}
        if (!isCurrent(token)) return
        const text = err.code === 'VERSION_CONFLICT'
          ? `The file’s review status changed.${reloaded ? ' The latest status is shown; check it before trying again.' : ' Refresh the folder before trying again.'}`
          : `The review change could not be confirmed.${reloaded ? ' The latest saved status is shown in the checklist.' : ' Refresh to check the saved status before trying again.'}`
        setNotice({ kind: 'warning', text })
        throw new DocumentsError(text, { code: err.code, outcomeUnknown: Boolean(err.outcomeUnknown) })
      }
      reportError(err); throw err
    } finally { if (actionLock.current === lock) { actionLock.current = null; if (isCurrent(token)) setActionBusy('') } }
  }

  async function checkDocument(document, currentTask = null) {
    if (actionLock.current || (taskRef.current && busyPhase(taskRef.current.phase))) return
    const token = stamp(), lock = Symbol('check-upload')
    actionLock.current = lock; setActionBusy(`check:${document.id}`); setNotice(null)
    try {
      const result = await api.finalize(document.id)
      if (!isCurrent(token)) return
      if (result.status === 'ready') {
        if (currentTask && taskRef.current?.id === currentTask.id) { fileRef.current = null; updateTask({ ...currentTask, phase: 'saved', error: '' }) }
        await reloadAfterSave(`${document.fileName} was confirmed as saved.`, token)
      } else {
        const text = result.status === 'rejected' ? 'The upload was rejected. Remove this unfinished upload before choosing the file again.' : result.status === 'abandoned' ? 'This unfinished upload was already removed.' : 'The file is not confirmed yet. Choose the original file to resume it.'
        if (currentTask && taskRef.current?.id === currentTask.id) updateTask({ ...currentTask, phase: 'attention', error: text, code: result.rejectionCode || 'UNCONFIRMED_UPLOAD' })
        setNotice({ kind: 'warning', text }); await refresh()
      }
    } catch (err) {
      if (isCurrent(token)) {
        const text = err.code === 'UPLOAD_NOT_FOUND' ? 'No saved file was found for this upload. Choose the original file to resume it, or remove the unfinished upload.' : messageOf(err)
        if (currentTask && taskRef.current?.id === currentTask.id) updateTask({ ...currentTask, phase: 'attention', error: text, code: err.code })
        if (documentAccessRevoked(err)) reportError(err); else setNotice({ kind: 'warning', text })
      }
    } finally { if (actionLock.current === lock) { actionLock.current = null; if (isCurrent(token)) setActionBusy('') } }
  }
  async function removeIncomplete(document, currentTask = null) {
    if (actionLock.current || (taskRef.current && busyPhase(taskRef.current.phase))) return
    const token = stamp(), lock = Symbol('remove-upload')
    actionLock.current = lock; setActionBusy(`remove:${document?.id || 'attempt'}`); setNotice(null)
    try {
      let reference = document?.id ? reservationFor(document) : currentTask?.reservation
      if (!reference && currentTask) {
        reference = await api.reserveDocument({ hmrId: currentTask.hmrId, kind: currentTask.kind, ...currentTask.descriptor, requestId: currentTask.requestId })
        if (!isCurrent(token)) return
      }
      const abandoned = document?.status === 'abandoned' ? { ...reference, status: 'abandoned' } : await api.abandon(reference.documentId)
      if (!isCurrent(token)) return
      if (currentTask && taskRef.current?.id === currentTask.id) { fileRef.current = null; updateTask(null) }
      try {
        await api.cleanup(abandoned)
        if (!isCurrent(token)) return
        setCleanedIds(previous => new Set([...previous, abandoned.documentId]))
        setNotice({ kind: 'success', text: 'The unfinished upload was removed.' })
      } catch (cleanupError) {
        if (!isCurrent(token)) return
        setNotice({ kind: 'warning', text: 'Removal was requested, but file cleanup could not be confirmed. Use Retry removal for this unfinished upload.' })
      }
      try { await refresh() } catch {}
    } catch (err) { if (isCurrent(token)) { reportError(err); try { await refresh() } catch {} } }
    finally { if (actionLock.current === lock) { actionLock.current = null; if (isCurrent(token)) setActionBusy('') } }
  }
  async function download(document, { propagate = false } = {}) {
    if (actionLock.current) return
    const token = stamp(), lock = Symbol('download')
    actionLock.current = lock; setActionBusy(`download:${document.id}`); setNotice(null)
    try {
      const blob = await api.download(document)
      if (!isCurrent(token)) return
      const url = URL.createObjectURL(blob); urls.current.add(url)
      const link = documentGlobal().createElement('a')
      link.href = url; link.download = attachmentFilename(document.fileName); link.hidden = true
      documentGlobal().body.appendChild(link); link.click(); link.remove()
      const timer = setTimeout(() => { URL.revokeObjectURL(url); urls.current.delete(url); timers.current.delete(timer) }, 60000)
      timers.current.add(timer)
      setNotice({ kind: 'success', text: `Download started for ${document.fileName}.` })
    } catch (err) { if (isCurrent(token)) reportError(err); if (propagate) throw err }
    finally { if (actionLock.current === lock) { actionLock.current = null; if (isCurrent(token)) setActionBusy('') } }
  }
  function documentGlobal() { return window.document }
  async function signOut() {
    life.current.generation += 1; readSequence.current += 1; opened.current = null; snapshotRef.current = null; actionLock.current = null
    clearFiles(); setWorkspace(null); setCreating(false); setActionBusy(''); setNotice(null); setError(''); setSigningOut(true)
    const token = stamp()
    try {
      const result = await onSignOut()
      if (result?.error) throw result.error
    } catch (err) { if (isCurrent(token)) { setSigningOut(false); setError(`Sign-out could not be completed. ${messageOf(err)}`) } }
  }

  const folders = useMemo(() => (workspace?.hmrs || []).filter(hmr => `${hmr.patientLabel} ${hmr.title} ${hmr.reference}`.toLowerCase().includes(search.trim().toLowerCase())).sort((a,b) => b.createdAt.localeCompare(a.createdAt)), [workspace, search])
  const foldersById = useMemo(() => new Map(workspace?.account.userId === userId ? workspace.hmrs.map(hmr => [hmr.id, hmr]) : []), [workspace, userId])
  const allSavedDocuments = useMemo(() => workspace?.account.userId === userId ? workspace.documents.filter(doc => doc.status === 'ready' && foldersById.has(doc.hmrId)) : [], [workspace, userId, foldersById])
  const monthlyView = activeView === 'months'
  const selected = workspace?.hmrs.find(hmr => hmr.id === selectedId)
  const selectedDocuments = workspace?.documents.filter(doc => doc.hmrId === selectedId) || []
  const checklist = folderWorkflow(workspace?.documents || [], selectedId)
  const readyDocuments = workspace?.account.userId === userId ? checklist.readyDocuments : []
  const unfinished = selectedDocuments.filter(doc => doc.status !== 'ready' && !cleanedIds.has(doc.id) && doc.id !== task?.reservation?.documentId)
  const working = Boolean(actionBusy) || busyPhase(task?.phase)
  const uploadBlocked = working || Boolean(scanner) || Boolean(viewer) || Boolean(task && task.phase !== 'saved')
  const name = workspace?.account.displayName || session.user.user_metadata?.display_name || session.user.email || 'Your account'
  const totalSaved = allSavedDocuments.length
  const taskDocument = task ? { id: task.reservation?.documentId, ...task.descriptor, hmrId: task.hmrId, kind: task.kind, ...task.reservation, status: 'reserved' } : null
  const uploadCategory = CATEGORIES.find(category => category.id === uploadKind)
  const viewedDocument = viewer ? workspace?.documents.find(doc => doc.id === viewer.documentId && doc.hmrId === viewer.hmrId && doc.status === 'ready') : null
  const viewedFolder = viewedDocument ? foldersById.get(viewedDocument.hmrId) : null
  function allFolders() { closeViewer(); setActiveView('folders'); setSelectedId(null); clearFileFilters(); setUploadKind(''); setMobileOpen(false) }
  function openMonthlyDocuments() { closeViewer(); setActiveView('months'); setSelectedId(null); clearFileFilters(); setUploadKind(''); setMobileOpen(false) }
  function openFolder(id) { closeViewer(); setActiveView('folders'); setSelectedId(id); clearFileFilters(); setUploadKind(''); setMobileOpen(false) }
  function clearFileFilters() { setFileSearch(''); setCategoryFilter('all'); setMonthFilter('all') }
  function contextUpload(kind, primary = false) {
    const context = Object.freeze({ ...stamp(), hmrId: selected.id, kind })
    const category = CATEGORIES.find(item => item.id === kind)
    return <label className={`button ${primary ? 'primary' : 'secondary'} doc-upload-button ${uploadBlocked ? 'disabled' : ''}`}><Upload size={17}/>Upload<input type="file" accept={ACCEPT} disabled={uploadBlocked} aria-label={`Upload ${category.singular} to ${selected.patientLabel}`} onClick={event => rememberUploadTarget(event, context)} onChange={event => chooseFile(event, kind, null, context)}/></label>
  }
  function viewButton(document, primary = false, context = '') {
    return <button className={`button ${primary ? 'primary' : 'secondary'}`} disabled={working || Boolean(scanner)} onClick={event => openDocument(document, event)} aria-label={`${canPreviewDocument(document) ? 'View' : 'Download'} ${document.fileName}${context}`}>{canPreviewDocument(document) ? <Eye size={17}/> : <Download size={17}/>} {canPreviewDocument(document) ? 'View file' : 'Download file'}</button>
  }
  const savedDocumentsPanel = <SavedDocumentsPanel key={monthlyView ? 'all-months' : selectedId} documents={monthlyView ? allSavedDocuments : readyDocuments} monthFilter={monthFilter} onMonthChange={setMonthFilter} categoryFilter={categoryFilter} onCategoryChange={setCategoryFilter} fileSearch={fileSearch} onSearchChange={setFileSearch} onClearFilters={clearFileFilters} showFolders={monthlyView} foldersById={foldersById} onOpenFolder={openFolder} onAllFolders={allFolders} renderViewAction={viewButton} onDownload={download} onReviewChange={changeDocumentReview} actionBusy={actionBusy} emptyHint={unfinished.length > 0 || task ? 'Check the unfinished upload below or its progress message above.' : 'Use the next action above, or choose a document type and add a file. It will appear here once confirmed.'}/>
  return <div className="app-shell connected-app personal-documents">
    {mobileOpen && <div className="sidebar-overlay" onClick={() => setMobileOpen(false)} aria-hidden="true"/>}
    <aside ref={sidebarRef} id="personal-navigation" className={`sidebar ${mobileOpen ? 'open' : ''}`} role={mobileOpen ? 'dialog' : undefined} aria-modal={mobileOpen || undefined} aria-label="Workspace navigation">
      <div className="doc-sidebar-brand"><Brand/><button className="icon-button doc-navigation-close" onClick={() => setMobileOpen(false)} aria-label="Close navigation"><X size={22}/></button></div>
      <div className="workspace-name"><span className="workspace-icon"><FolderOpen size={19}/></span><span>My documents<small>Personal pharmacist account</small></span></div>
      <p className="nav-heading">MY WORKSPACE</p>
      <nav aria-label="Main navigation"><button className={`nav-item ${!monthlyView ? 'active' : ''}`} aria-current={!monthlyView ? 'page' : undefined} onClick={allFolders}><FolderClosed size={20}/><span>My HMR folders</span>{workspace?.hmrs.length > 0 && <span className="nav-count">{workspace.hmrs.length}</span>}</button><button className={`nav-item ${monthlyView ? 'active' : ''}`} aria-current={monthlyView ? 'page' : undefined} onClick={openMonthlyDocuments}><CalendarDays size={20}/><span>Documents by month</span><span className="nav-count" aria-label={`${totalSaved} saved files`}>{totalSaved}</span></button></nav>
      <p className="nav-heading doc-secondary-heading">TEAM WORKSPACE</p><button className="nav-item" onClick={onOpenShared} disabled={working}><UsersIcon/><span>Shared coordination</span></button>
      <div className="sidebar-bottom"><div className="build-card"><span className="build-tag">PERSONAL FILES</span><h3>A place for every document.</h3><p>HMR documents, consent forms, referrals and reports.</p></div><button className="nav-item" onClick={signOut} disabled={signingOut}><LogOut size={18}/><span>{signingOut ? 'Signing out…' : 'Sign out'}</span></button><div className="sidebar-foot"><LockKeyhole size={15}/><span>Files private to your account</span></div></div>
    </aside>
    <div className="main-shell">
      <header className="topbar"><div className="topbar-left"><button className="icon-button mobile-menu" aria-label="Open navigation" aria-expanded={mobileOpen} aria-controls="personal-navigation" onClick={() => setMobileOpen(true)}><Menu size={22}/></button><span className="breadcrumb">My documents<ChevronRight size={14}/><strong>{monthlyView ? 'By month' : selected ? selected.reference : 'HMR folders'}</strong></span></div><div className="topbar-right"><span className="connected-label"><LockKeyhole size={15}/>Personal workspace</span><div className="connected-user"><span className="avatar">{initials(name)}</span><div><strong>{name}</strong><span>Personal account</span></div></div></div></header>
      <main className="content">
        <div className="preview-note"><ShieldCheck size={18}/><p><strong>Sample workspace.</strong> Fictional TEST labels and sample files only. No real patient information.</p></div>
        {notice && <div className={`connected-notice ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.kind === 'success' ? <CheckCircle2 size={19}/> : <FileText size={19}/>}<p>{notice.text}</p><button className="icon-button" onClick={() => setNotice(null)} aria-label="Dismiss message"><X size={18}/></button></div>}
        {error && <div className="error-banner connected-banner" role="alert">{error}</div>}
        <div className="page-heading doc-page-heading">
          <div><p className="eyebrow">MY DOCUMENTS</p><h1>{monthlyView ? 'Documents by month' : selected ? selected.patientLabel : 'My HMR folders'}</h1><p>{monthlyView ? 'Find saved files across all of your HMR folders, with the newest month first.' : selected ? `${selected.title} · ${selected.reference}` : 'Keep each HMR’s documents together in your own private folder.'}</p></div>
          <div className="heading-actions">
            {(selected || monthlyView) && <button className="button secondary" onClick={allFolders}><FolderClosed size={18}/>All folders</button>}
            {!selected && !monthlyView && workspace && <button className="button secondary doc-months-link" onClick={openMonthlyDocuments}><CalendarDays size={18}/>Documents by month</button>}
            <button className="button secondary doc-refresh" onClick={() => refresh().catch(() => {})} disabled={loading || signingOut} aria-label={loading ? 'Refreshing your folders' : 'Refresh your folders'}><RefreshCw size={18} className={loading ? 'spin' : ''}/><span>{loading ? 'Refreshing…' : 'Refresh'}</span></button>
            {!selected && Boolean(workspace?.hmrs.length) && <button className="button primary" onClick={() => setCreating(true)} disabled={working || signingOut}><Plus size={18}/>New folder</button>}
          </div>
        </div>
        {signingOut ? <div className="doc-loading" role="status"><LoaderCircle className="spin" size={28}/><p>Signing out and clearing this workspace…</p></div> : !workspace ? <div className="panel doc-loading" role="status">{loading ? <><LoaderCircle className="spin" size={28}/><h2>Opening your folders</h2><p>Checking your account and loading your documents.</p></> : <><FolderOpen size={31}/><h2>We couldn't load your folders</h2><p>Check your connection and try again. If your session has ended, sign out and sign back in.</p><button className="button primary" onClick={() => refresh().catch(() => {})}><RefreshCw size={18}/>Try again</button></>}</div> : <>
          {task && <section ref={transferRef} tabIndex={-1} className={`doc-transfer ${task.phase === 'attention' ? 'needs-attention' : ''}`} aria-live="polite">
            <div className="doc-transfer-icon">{task.phase === 'saved' ? <CheckCircle2 size={25}/> : busyPhase(task.phase) ? <LoaderCircle className="spin" size={25}/> : <CloudUpload size={25}/>}</div>
            <div className="doc-transfer-body"><strong>{task.descriptor.fileName}</strong><p>{labelFor(task.kind)} · {sizeLabel(task.descriptor.sizeBytes)} · {workspace.hmrs.find(hmr => hmr.id === task.hmrId)?.patientLabel || 'HMR folder'}</p><span className="doc-transfer-status">{{reserving:'Preparing your file…',checking:'Checking whether this file is already saved…',uploading:'Uploading your file. Keep this page open…',confirming:'Checking that your file saved…',attention:'Your upload needs another step',saved:'Saved. Updating your file list…'}[task.phase]}</span>
              {task.error && <p className="doc-transfer-error">{task.error}</p>}
              {task.phase === 'attention' && <div className="doc-transfer-actions">{!['INVALID_UPLOAD','INVALID_STATE','UPLOAD_EXPIRED'].includes(task.code) && fileRef.current?.taskId === task.id && <button className="button secondary" disabled={working} onClick={() => runUpload(taskRef.current)}>Try saving again</button>}{task.reservation && <button className="button secondary" disabled={working} onClick={() => checkDocument(taskDocument,task)}>Check if saved</button>}<button className="doc-text-button" disabled={working} onClick={() => removeIncomplete(taskDocument?.id ? taskDocument : null, task)}>Discard unfinished upload</button></div>}
            </div>{task.phase === 'saved' && <button className="icon-button" aria-label="Dismiss saved upload" onClick={() => updateTask(null)}><X size={18}/></button>}
          </section>}
          {monthlyView ? savedDocumentsPanel : !selected ? <>
            {workspace.hmrs.length > 0 && <><details className="doc-quick-help"><summary>How it works<ChevronDown size={18}/></summary><GettingStarted/></details><div className="doc-folder-toolbar"><label className="search-input"><Search size={19}/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search your folders" aria-label="Search folders by label, title or reference"/>{search && <button className="clear-search" aria-label="Clear folder search" onClick={() => setSearch('')}><X size={18}/></button>}</label><span>{workspace.hmrs.length} folder{workspace.hmrs.length === 1 ? '' : 's'} <span>·</span> {totalSaved} saved file{totalSaved === 1 ? '' : 's'}</span></div></>}
            {folders.length ? <section className="doc-folder-grid" aria-label="Your HMR folders">{folders.map(hmr => {
              const count = workspace.documents.filter(doc => doc.hmrId === hmr.id && doc.status === 'ready').length
              return <button className="doc-folder-card" key={hmr.id} onClick={() => openFolder(hmr.id)} aria-label={`Open folder for ${hmr.patientLabel}`}><div className="doc-folder-top"><span className="doc-folder-symbol"><FolderOpen size={27}/></span><span>{hmr.reference}</span></div><h2>{hmr.patientLabel}</h2><p>{hmr.title}</p><footer><span><FileText size={16}/>{count ? `${count} saved file${count === 1 ? '' : 's'}` : 'Add your first document'}</span><span className="doc-open-folder">Open folder</span></footer></button>
            })}</section> : <section className="panel doc-empty">
              <span className="doc-empty-icon"><FolderOpen size={36}/></span><h2>{search ? 'No matching folders' : 'Create your first HMR folder'}</h2><p>{search ? 'Try the patient label, folder title or HMR reference.' : 'One folder keeps the files for a fictional patient or case in one place.'}</p>
              {search ? <button className="button secondary" onClick={() => setSearch('')}>Clear search</button> : <><button className="button primary" onClick={() => setCreating(true)} disabled={working}><Plus size={19}/>Create your first folder</button><GettingStarted/><p className="doc-private-note"><LockKeyhole size={15}/>Only your account can access these files.</p></>}
            </section>}
          </> : <>
            <div className="doc-folder-meta"><span><LockKeyhole size={16}/>Private to your account</span><span>Created {dateLabel(selected.createdAt)}</span></div>
            <div className="doc-folder-workflow">
              <section className={`panel doc-next-action ${checklist.nextAction.type === 'reviewed' ? 'files-reviewed' : ''}`} aria-labelledby="doc-next-title">
                <p className="eyebrow">NEXT ACTION</p><h2 id="doc-next-title">{checklist.nextAction.title}</h2><p>{checklist.nextAction.description}</p>
                {checklist.nextAction.type === 'add' && <div className="doc-next-controls">{contextUpload(checklist.nextAction.kind, true)}<button className="button secondary" disabled={uploadBlocked} onClick={event => openScanner(event, { hmrId: selected.id, kind: checklist.nextAction.kind })}><Camera size={17}/>Scan document</button></div>}
                {checklist.nextAction.type === 'review' && <><p className="doc-next-file">{checklist.nextAction.document.fileName}</p><div className="doc-next-controls">{viewButton(checklist.nextAction.document, true)}</div>{!canPreviewDocument(checklist.nextAction.document) && <p className="doc-next-hint">Download this Word file to read it, then use Mark as reviewed in the file list.</p>}</>}
                {checklist.nextAction.type === 'reviewed' && <p className="doc-next-reviewed"><CheckCircle2 size={19}/>{checklist.reviewedCount} uploaded file{checklist.reviewedCount === 1 ? '' : 's'} marked reviewed</p>}
                <p className="doc-next-boundary">This checklist tracks files and manual review. It does not confirm consent validity or clinical completion.</p>
              </section>
              <section className="panel doc-checklist" aria-labelledby="doc-checklist-title"><div className="section-title"><div><h2 id="doc-checklist-title">File checklist</h2><p>Uploaded and Reviewed are separate steps.</p></div></div><ol>{checklist.categories.map(category => <li className="doc-checklist-row" key={category.id}><div className="doc-checklist-copy"><strong>{category.label}{category.optional && <span className="doc-optional-badge">Optional</span>}</strong><p>{category.count ? `${category.count} uploaded · ${category.reviewedCount} reviewed` : category.optional ? 'Add supporting files if you need them.' : 'No saved file in this category yet.'}</p></div><span className={`doc-checklist-status ${category.status}`}>{category.statusLabel}</span><div className="doc-checklist-actions">{category.primaryDocument ? viewButton(category.primaryDocument) : <>{contextUpload(category.id)}<button className="button secondary" disabled={uploadBlocked} onClick={event => openScanner(event, { hmrId: selected.id, kind: category.id })} aria-label={`Scan ${category.singular} for ${selected.patientLabel}`}><Camera size={17}/>Scan</button></>}</div></li>)}</ol></section>
            </div>
            <section className="panel doc-add-panel" aria-labelledby="doc-add-title">
              <div className="doc-add-heading"><span className="doc-add-icon"><CloudUpload size={26}/></span><div><h2 id="doc-add-title">Add a document</h2><p>Choose a type, then upload a file or scan paper pages. We’ll confirm when it’s saved.</p></div></div>
              <div className="doc-add-controls">
                <label className="field" htmlFor="doc-upload-kind"><span>1. Document type</span><span className="doc-select-wrap"><select id="doc-upload-kind" value={uploadKind} onChange={event => setUploadKind(event.target.value)} disabled={uploadBlocked} aria-describedby="doc-upload-help"><option value="">Choose a document type</option>{CATEGORIES.map(category => <option key={category.id} value={category.id}>{category.label}</option>)}</select><ChevronDown size={18} aria-hidden="true"/></span></label>
                <div className="doc-file-choice"><span>2. Add your document</span><div className="doc-file-options"><label className={`button primary doc-upload-button ${uploadBlocked || !uploadKind ? 'disabled' : ''}`}><Upload size={18}/>{busyPhase(task?.phase) ? 'Saving your file…' : 'Choose file to save'}<input type="file" accept={ACCEPT} disabled={uploadBlocked || !uploadKind} aria-label={uploadCategory ? `Upload ${uploadCategory.singular} to ${selected.patientLabel}` : 'Choose a document type before selecting a file'} aria-describedby="doc-upload-help" onClick={event => rememberUploadTarget(event, { ...stamp(), hmrId: selected.id, kind: uploadKind })} onChange={event => chooseFile(event,uploadKind, null, { ...stamp(), hmrId: selected.id, kind: uploadKind })}/></label><button type="button" className="button secondary doc-scan-button" disabled={uploadBlocked || !uploadKind} onClick={openScanner}><Camera size={18}/>Scan document</button></div></div>
              </div>
              <p id="doc-upload-help" className="doc-file-guidance">PDF, Word (.docx), PNG or JPEG · Up to 20 MiB per file.{scanner ? ' Finish or close the current scan before adding another document.' : viewer ? ' Close the document viewer before adding another file.' : uploadBlocked && !busyPhase(task?.phase) ? ' Finish or discard the current upload before adding another.' : !uploadKind ? ' Choose a document type to enable file selection.' : ' Your file will stay in this folder.'}</p>
            </section>
            {savedDocumentsPanel}
            {unfinished.length > 0 && <section className="panel doc-unfinished-panel"><div className="section-title"><div><h2>Uploads to finish <span className="count-pill">{unfinished.length}</span></h2><p>Check if the file saved first. If needed, choose the original file again.</p></div></div>{unfinished.map(doc => {
              const expired = doc.status === 'reserved' && new Date(doc.expiresAt).getTime() <= Date.now()
              return <article className="doc-unfinished-row" key={doc.id}><div><strong>{doc.fileName}</strong><p>{labelFor(doc.kind)} · {sizeLabel(doc.sizeBytes)}</p><p className="doc-unfinished-explanation">{doc.status === 'reserved' ? expired ? 'The upload window ended. Check if it saved, or discard this attempt and add the file again.' : 'This file is not confirmed as saved yet.' : doc.status === 'rejected' ? 'This file could not be accepted. Discard this attempt before adding it again.' : 'Discarded. Retry cleanup to confirm any uploaded file is removed.'}</p></div><div className="doc-unfinished-actions">{doc.status === 'reserved' && <><button className="button secondary" disabled={working || Boolean(task)} onClick={() => checkDocument(doc)}>{actionBusy === `check:${doc.id}` ? <LoaderCircle className="spin" size={17}/> : <RefreshCw size={17}/>}Check if saved</button>{!expired && <label className={`button secondary doc-upload-button ${uploadBlocked ? 'disabled' : ''}`}><Upload size={17}/>Choose original file<input type="file" accept={ACCEPT} disabled={uploadBlocked} aria-label={`Resume ${doc.fileName}`} onChange={event => chooseFile(event,doc.kind,doc)}/></label>}</>}<button className="doc-text-button" disabled={working || Boolean(task)} onClick={() => removeIncomplete(doc)}>{doc.status === 'abandoned' ? 'Retry cleanup' : 'Discard unfinished upload'}</button></div></article>
            })}</section>}
          </>}
        </>}
        <footer className="main-footer"><span>Pharmassist <span className="footer-divider">/</span> Your HMR documents, organized.</span><span>Build 0.10.0 · HMR file workspace</span></footer>
      </main>
    </div>
    {viewer && viewer.userId === userId && viewedDocument && <ViewerBoundary key={`${userId}:${viewer.documentId}:${viewer.id}`} onClose={closeViewer} returnFocusElement={viewerTriggerRef.current}><Suspense fallback={<ViewerLoadState onClose={closeViewer} returnFocusElement={viewerTriggerRef.current}/>}><DocumentViewer document={viewedDocument} identityKey={userId} folderContext={viewedFolder ? { patientLabel: viewedFolder.patientLabel, reference: viewedFolder.reference } : null} loadBlob={loadViewerBlob} onClose={closeViewer} onDownload={doc => download(doc, { propagate: true })} onReviewChange={changeDocumentReview} reviewBusy={Boolean(actionBusy)} reviewed={isDocumentReviewed(viewedDocument)} returnFocusElement={viewerTriggerRef.current}/></Suspense></ViewerBoundary>}
    {scanner && scanner.userId === userId && workspace && <DocumentScanner key={scanner.id} destination={scanner} returnFocusElement={scannerTriggerRef.current} onSave={(file, options) => saveScan(file, scanner, options)} onClose={closeScanner}/>}
    {creating && workspace && <FolderDialog busy={actionBusy === 'create'} onClose={() => setCreating(false)} onCreate={createHmr}/>}
  </div>
}
function UsersIcon() { return <Users size={19}/> }
