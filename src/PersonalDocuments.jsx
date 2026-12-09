import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, ChevronRight, ClipboardList, CloudUpload, Download, FileCheck2, FileText, FolderClosed, FolderOpen, LoaderCircle, LockKeyhole, LogOut, Menu, Plus, RefreshCw, Search, ShieldCheck, Upload, Users, X } from 'lucide-react'
import { supabase } from './supabase'
import { attachmentFilename, completeDocumentUpload, createDocumentsApi, describeDocumentFile, documentAccessRevoked, DocumentsError } from './documents-api'
import './documents.css'

const realApi = createDocumentsApi(supabase)
const ACCEPT = '.pdf,.docx,.png,.jpg,.jpeg,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/png,image/jpeg'
const CATEGORIES = [
  { id: 'other', label: 'HMR documents', singular: 'HMR document', icon: FileText, tone: 'teal', hint: 'Notes and supporting documents' },
  { id: 'consent', label: 'Consent forms', singular: 'consent form', icon: ShieldCheck, tone: 'violet', hint: 'Consent documents for this HMR' },
  { id: 'referral', label: 'Referrals', singular: 'referral', icon: ClipboardList, tone: 'blue', hint: 'Referral letters and attachments' },
  { id: 'report', label: 'Reports', singular: 'report', icon: FileCheck2, tone: 'amber', hint: 'Your saved report documents' },
]
const labelFor = kind => CATEGORIES.find(category => category.id === kind)?.label || 'Documents'
const dateLabel = value => value ? new Date(value).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Australia/Melbourne' }) : 'Not recorded'
const messageOf = error => error?.message || 'The request could not be completed. Please try again.'
const sizeLabel = value => value >= 1024 * 1024 ? `${(value / (1024 * 1024)).toFixed(1)} MiB` : value >= 1024 ? `${Math.ceil(value / 1024)} KiB` : `${value} B`
const fileType = name => name.split('.').at(-1)?.toUpperCase() || 'FILE'
const initials = name => (name || 'PA').split(' ').filter(Boolean).slice(0, 2).map(value => value[0]).join('')
const busyPhase = phase => ['reserving', 'checking', 'uploading', 'confirming'].includes(phase)
const reservationFor = doc => ({ documentId: doc.id, bucket: doc.bucket, path: doc.path, expiresAt: doc.expiresAt })
const descriptorFor = doc => ({ fileName: doc.fileName, mimeType: doc.mimeType, sizeBytes: doc.sizeBytes })

function Brand() { return <div className="brand connected-brand"><span className="brand-mark"><Plus size={26} strokeWidth={3}/><span/></span><span>pharmassist<span className="brand-sub">CONNECTED CARE</span></span></div> }

function FolderDialog({ busy, onClose, onCreate }) {
  const [patientLabel, setPatientLabel] = useState('TEST '), [title, setTitle] = useState('Home Medicines Review'), [error, setError] = useState('')
  const box = useRef(null), lock = useRef(false), request = useRef(null), closeRef = useRef(onClose), busyRef = useRef(busy)
  closeRef.current = onClose; busyRef.current = busy
  useEffect(() => {
    const previous = document.activeElement, overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'; box.current?.querySelector('input')?.focus()
    const keyboard = event => {
      if (event.key === 'Escape' && !busyRef.current) { event.preventDefault(); closeRef.current() }
      if (event.key !== 'Tab') return
      const controls = [...box.current.querySelectorAll('button:not([disabled]),input:not([disabled])')]
      if (!controls.length) { event.preventDefault(); box.current.focus(); return }
      if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1).focus() }
      else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus() }
    }
    document.addEventListener('keydown', keyboard)
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', keyboard); previous?.focus() }
  }, [])
  async function submit(event) {
    event.preventDefault(); if (busy || lock.current) return
    lock.current = true; setError('')
    const payload = { patientLabel: patientLabel.trim(), title: title.trim() }, signature = JSON.stringify(payload)
    if (request.current?.signature !== signature) request.current = { signature, id: crypto.randomUUID() }
    try { await onCreate(payload, request.current.id) }
    catch (err) { setError(messageOf(err)); if (!err.outcomeUnknown) request.current = null }
    finally { lock.current = false }
  }
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}><section className="modal doc-folder-modal" role="dialog" aria-modal="true" aria-label="Create HMR folder" tabIndex={-1} ref={box}><header className="modal-header"><div><h2>Create an HMR folder</h2><p>Keep this HMR's documents together in your account.</p></div><button className="icon-button" onClick={onClose} disabled={busy} aria-label="Close dialog"><X size={21}/></button></header><form onSubmit={submit}><div className="modal-body">{error && <div className="error-banner" role="alert">{error}</div>}<label className="field"><span>Patient or case label <b>*</b></span><input value={patientLabel} onChange={event => setPatientLabel(event.target.value)} minLength={6} maxLength={120} required disabled={busy} placeholder="TEST Alex Example"/><small>Use a fictional label beginning with TEST in this development build.</small></label><label className="field"><span>Folder title <b>*</b></span><input value={title} onChange={event => setTitle(event.target.value)} minLength={2} maxLength={160} required disabled={busy}/></label><div className="doc-folder-types">{CATEGORIES.map(category => <span key={category.id}><category.icon size={16}/>{category.label}</span>)}</div><p className="field-hint">Your folder and its files are private to your account. Creating a folder does not submit a referral or report.</p></div><footer className="modal-actions"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>Cancel</button><button className="button primary" type="submit" disabled={busy}>{busy ? <LoaderCircle size={17} className="spin"/> : <FolderOpen size={17}/>} {busy ? 'Creating…' : 'Create folder'}</button></footer></form></section></div>
}

/** API injection is for isolated component QA; the normal entry point always uses realApi. */
export default function PersonalDocuments({ session, onSignOut, onOpenShared, api = realApi }) {
  const userId = session.user.id
  const [workspace, setWorkspace] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const [notice, setNotice] = useState(null), [search, setSearch] = useState(''), [selectedId, setSelectedId] = useState(null), [categoryFilter, setCategoryFilter] = useState('all')
  const [creating, setCreating] = useState(false), [actionBusy, setActionBusy] = useState(''), [task, setTask] = useState(null), [mobileOpen, setMobileOpen] = useState(false), [signingOut, setSigningOut] = useState(false)
  const [cleanedIds, setCleanedIds] = useState(() => new Set())
  const life = useRef({ active: false, generation: 0 }), currentUser = useRef(userId), readSequence = useRef(0), opened = useRef(null)
  const taskRef = useRef(null), fileRef = useRef(null), actionLock = useRef(null), snapshotRef = useRef(null), urls = useRef(new Set()), timers = useRef(new Set())
  currentUser.current = userId
  const stamp = () => ({ userId, generation: life.current.generation })
  const isCurrent = token => life.current.active && currentUser.current === token.userId && life.current.generation === token.generation
  const releaseUrls = () => { urls.current.forEach(url => URL.revokeObjectURL(url)); urls.current.clear(); timers.current.forEach(timer => clearTimeout(timer)); timers.current.clear() }
  const updateTask = next => { taskRef.current = next; setTask(next) }
  const clearFiles = () => { taskRef.current = null; fileRef.current = null; setTask(null); releaseUrls() }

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
      const savedTask = taskRef.current?.reservation && next.documents.find(doc => doc.id === taskRef.current.reservation.documentId && doc.status === 'ready')
      if (savedTask) { taskRef.current = null; fileRef.current = null; setTask(null) }
      return next
    } catch (err) {
      if (current()) {
        opened.current = null
        if (documentAccessRevoked(err) || err.code === 'INVALID_RESPONSE') { snapshotRef.current = null; setWorkspace(null); taskRef.current = null; fileRef.current = null; setTask(null); urls.current.forEach(url => URL.revokeObjectURL(url)); urls.current.clear(); timers.current.forEach(timer => clearTimeout(timer)); timers.current.clear() }
        setError(messageOf(err))
      }
      throw err
    } finally { if (current()) setLoading(false) }
  }, [api, userId])

  useEffect(() => {
    life.current.active = true; life.current.generation += 1
    setWorkspace(null); snapshotRef.current = null; setSearch(''); setSelectedId(null); setCategoryFilter('all'); setNotice(null); setError(''); setCreating(false); setActionBusy(''); setTask(null); setCleanedIds(new Set()); setSigningOut(false)
    opened.current = null; taskRef.current = null; fileRef.current = null; actionLock.current = null
    refresh().catch(() => {})
    return () => { life.current.active = false; life.current.generation += 1; readSequence.current += 1; opened.current = null; taskRef.current = null; fileRef.current = null; actionLock.current = null; urls.current.forEach(url => URL.revokeObjectURL(url)); urls.current.clear(); timers.current.forEach(timer => clearTimeout(timer)); timers.current.clear() }
  }, [userId, refresh])
  useEffect(() => {
    const focus = () => { if (document.visibilityState === 'visible' && life.current.active && !signingOut) refresh().catch(() => {}) }
    window.addEventListener('focus', focus); document.addEventListener('visibilitychange', focus)
    return () => { window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', focus) }
  }, [refresh, signingOut])

  function reportError(err) {
    if (documentAccessRevoked(err)) { snapshotRef.current = null; setWorkspace(null); clearFiles(); opened.current = null }
    setNotice({ kind: 'error', text: messageOf(err) })
  }
  async function reloadAfterSave(text, token) {
    if (!isCurrent(token)) return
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
      setCreating(false); setSelectedId(result.hmrId); setSearch(''); setCategoryFilter('all')
      await reloadAfterSave('Your HMR folder was created.', token)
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
  function chooseFile(event, kind, existing = null) {
    const file = event.target.files?.[0]; event.target.value = ''
    if (!file || !selectedId || actionLock.current || (taskRef.current && taskRef.current.phase !== 'saved')) return
    try {
      const descriptor = describeDocumentFile(file)
      if (existing && (descriptor.fileName !== existing.fileName || descriptor.mimeType !== existing.mimeType || descriptor.sizeBytes !== existing.sizeBytes)) throw new DocumentsError('Choose the original file with the same name, type and size to resume this upload.', { code: 'VALIDATION' })
      const next = { id: crypto.randomUUID(), requestId: crypto.randomUUID(), hmrId: existing?.hmrId || selectedId, kind, descriptor, reservation: existing ? reservationFor(existing) : null, phase: 'reserving', error: '' }
      fileRef.current = { taskId: next.id, file }; updateTask(next); setNotice(null)
      runUpload(next)
    } catch (err) { reportError(err) }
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
  async function download(document) {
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
    } catch (err) { if (isCurrent(token)) reportError(err) }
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

  const folders = useMemo(() => (workspace?.hmrs || []).filter(hmr => `${hmr.patientLabel} ${hmr.title} ${hmr.reference}`.toLowerCase().includes(search.toLowerCase())).sort((a,b) => b.createdAt.localeCompare(a.createdAt)), [workspace, search])
  const selected = workspace?.hmrs.find(hmr => hmr.id === selectedId)
  const selectedDocuments = workspace?.documents.filter(doc => doc.hmrId === selectedId) || []
  const saved = selectedDocuments.filter(doc => doc.status === 'ready' && (categoryFilter === 'all' || doc.kind === categoryFilter))
  const unfinished = selectedDocuments.filter(doc => doc.status !== 'ready' && !cleanedIds.has(doc.id) && doc.id !== task?.reservation?.documentId)
  const working = Boolean(actionBusy) || busyPhase(task?.phase)
  const uploadBlocked = working || Boolean(task && task.phase !== 'saved')
  const name = workspace?.account.displayName || session.user.user_metadata?.display_name || session.user.email || 'Your account'
  const totalSaved = workspace?.documents.filter(doc => doc.status === 'ready').length || 0
  const taskDocument = task ? { id: task.reservation?.documentId, ...task.descriptor, hmrId: task.hmrId, kind: task.kind, ...task.reservation, status: 'reserved' } : null
  function allFolders() { setSelectedId(null); setCategoryFilter('all'); setMobileOpen(false) }
  return <div className="app-shell connected-app personal-documents">
    {mobileOpen && <div className="sidebar-overlay" onClick={() => setMobileOpen(false)}/>}
    <aside className={`sidebar ${mobileOpen ? 'open' : ''}`}><Brand/><div className="workspace-name"><span className="workspace-icon"><FolderOpen size={19}/></span><span>My documents<small>Personal pharmacist account</small></span></div><p className="nav-heading">PERSONAL WORKSPACE</p><nav aria-label="Main navigation"><button className="nav-item active" aria-current="page" onClick={allFolders}><FolderClosed size={20}/><span>My HMR folders</span>{workspace?.hmrs.length > 0 && <span className="nav-count">{workspace.hmrs.length}</span>}</button></nav><p className="nav-heading doc-secondary-heading">TEAM WORKSPACE</p><button className="nav-item" onClick={onOpenShared} disabled={working}><UsersIcon/><span>Shared coordination</span></button><div className="sidebar-bottom"><div className="build-card"><span className="build-tag">PERSONAL FILES</span><h3>A place for every document.</h3><p>HMR documents, consent forms, referrals and reports.</p></div><button className="nav-item" onClick={signOut} disabled={signingOut}><LogOut size={18}/><span>{signingOut ? 'Signing out…' : 'Sign out'}</span></button><div className="sidebar-foot"><LockKeyhole size={15}/><span>Files private to your account</span></div></div></aside>
    <div className="main-shell"><header className="topbar"><div className="topbar-left"><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><Menu size={22}/></button><span className="breadcrumb">My documents<ChevronRight size={14}/><strong>{selected ? selected.reference : 'HMR folders'}</strong></span></div><div className="topbar-right"><span className="connected-label"><LockKeyhole size={15}/>Personal workspace</span><div className="connected-user"><span className="avatar">{initials(name)}</span><div><strong>{name}</strong><span>Pharmacist account</span></div></div></div></header>
      <main className="content"><div className="preview-note"><ShieldCheck size={17}/><p><strong>Development workspace.</strong> Use fictional TEST folders and sample files. Your account does not imply verified professional credentials.</p></div>
        {notice && <div className={`connected-notice ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.kind === 'success' ? <CheckCircle2 size={19}/> : <FileText size={19}/>}<p>{notice.text}</p><button className="icon-button" onClick={() => setNotice(null)} aria-label="Dismiss message"><X size={16}/></button></div>}
        {error && <div className="error-banner connected-banner" role="alert">{error}</div>}
        <div className="page-heading doc-page-heading"><div><p className="eyebrow">PHARMASSIST / MY DOCUMENTS</p><h1>{selected ? selected.patientLabel : 'My HMR folders'}</h1><p>{selected ? `${selected.title} · ${selected.reference}` : 'Your HMR documents, consent forms, referrals and reports, together.'}</p></div><div className="heading-actions">{selected && <button className="button secondary" onClick={allFolders}><FolderClosed size={17}/>All folders</button>}<button className="button secondary" onClick={() => refresh().catch(() => {})} disabled={loading || signingOut}><RefreshCw size={17} className={loading ? 'spin' : ''}/>{loading ? 'Refreshing…' : 'Refresh'}</button><button className="button primary" onClick={() => setCreating(true)} disabled={!workspace || working || signingOut}><Plus size={18}/>New HMR folder</button></div></div>
        {signingOut ? <div className="doc-loading" role="status"><LoaderCircle className="spin" size={28}/><p>Signing out and clearing this workspace…</p></div> : !workspace ? <div className="panel doc-loading" role="status">{loading ? <><LoaderCircle className="spin" size={28}/><h2>Opening your document workspace</h2><p>Checking your account and loading your folders.</p></> : <><FolderOpen size={31}/><h2>Your folders could not load</h2><p>Verify your email if needed, then select Refresh to try again.</p></>}</div> : <>
          {task && <section className={`doc-transfer ${task.phase === 'attention' ? 'needs-attention' : ''}`} aria-live="polite"><div className="doc-transfer-icon">{task.phase === 'saved' ? <CheckCircle2 size={25}/> : busyPhase(task.phase) ? <LoaderCircle className="spin" size={25}/> : <CloudUpload size={25}/>}</div><div className="doc-transfer-body"><strong>{task.descriptor.fileName}</strong><p>{labelFor(task.kind)} · {sizeLabel(task.descriptor.sizeBytes)} · {workspace.hmrs.find(hmr => hmr.id === task.hmrId)?.reference || 'HMR folder'}</p><span className="doc-transfer-status">{{reserving:'Preparing your upload…',checking:'Checking whether this file is already saved…',uploading:'Uploading your file…',confirming:'Confirming the saved file…',attention:'This upload needs attention',saved:'Saved — refreshing the file list'}[task.phase]}</span>{task.error && <p className="doc-transfer-error">{task.error}</p>}{task.phase === 'attention' && <div className="doc-transfer-actions">{!['INVALID_UPLOAD','INVALID_STATE','UPLOAD_EXPIRED'].includes(task.code) && fileRef.current?.taskId === task.id && <button className="button secondary small-button" disabled={working} onClick={() => runUpload(taskRef.current)}>Retry upload</button>}{task.reservation && <button className="button secondary small-button" disabled={working} onClick={() => checkDocument(taskDocument,task)}>Check status</button>}<button className="doc-text-button" disabled={working} onClick={() => removeIncomplete(taskDocument?.id ? taskDocument : null, task)}>Remove unfinished upload</button></div>}</div>{task.phase === 'saved' && <button className="icon-button" aria-label="Dismiss saved upload" onClick={() => updateTask(null)}><X size={17}/></button>}</section>}
          {!selected ? <><div className="doc-folder-toolbar"><label className="search-input"><Search size={18}/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search folders, labels or references…" aria-label="Search HMR folders"/>{search && <button className="clear-search" aria-label="Clear search" onClick={() => setSearch('')}><X size={14}/></button>}</label><span>{workspace.hmrs.length} HMR folder{workspace.hmrs.length===1?'':'s'} <span>·</span> {totalSaved} saved file{totalSaved===1?'':'s'}</span></div>{folders.length ? <section className="doc-folder-grid" aria-label="Your HMR folders">{folders.map(hmr => { const count=workspace.documents.filter(doc=>doc.hmrId===hmr.id&&doc.status==='ready').length; return <button className="doc-folder-card" key={hmr.id} onClick={()=>{setSelectedId(hmr.id);setCategoryFilter('all')}}><div className="doc-folder-top"><span className="doc-folder-symbol"><FolderOpen size={27}/></span><span>{hmr.reference}</span></div><h2>{hmr.patientLabel}</h2><p>{hmr.title}</p><footer><span><FileText size={15}/>{count} saved file{count===1?'':'s'}</span><span>{dateLabel(hmr.createdAt)}</span></footer></button>})}</section> : <section className="panel doc-empty"><span className="doc-empty-icon"><FolderOpen size={40}/></span><p className="eyebrow">YOUR PERSONAL DOCUMENT WORKSPACE</p><h2>{search ? 'No folders match your search' : 'Start with your first HMR folder.'}</h2><p>{search ? 'Try a different label, title or reference.' : 'Create a folder, then save the documents you need for that HMR in one place.'}</p>{!search && <><div className="doc-empty-categories">{CATEGORIES.map(category=><span key={category.id}><category.icon size={19}/>{category.label}</span>)}</div><button className="button primary" onClick={()=>setCreating(true)} disabled={working}><Plus size={18}/>Create HMR folder</button></>}</section>}</> : <>
            <div className="doc-folder-meta"><span><FolderOpen size={16}/>Created {dateLabel(selected.createdAt)}</span><span><LockKeyhole size={15}/>Private to your account</span></div>
            <section className="doc-category-grid" aria-label="Document categories">{CATEGORIES.map(category=>{const count=selectedDocuments.filter(doc=>doc.kind===category.id&&doc.status==='ready').length;return <article className={`doc-category ${category.tone} ${categoryFilter===category.id?'selected':''}`} key={category.id}><span className="doc-category-icon"><category.icon size={23}/></span><button className="doc-category-title" onClick={()=>setCategoryFilter(categoryFilter===category.id?'all':category.id)} aria-pressed={categoryFilter===category.id}>{category.label}</button><p>{category.hint}</p><span className="doc-category-count">{count} saved {count===1?'file':'files'}</span><label className={`button secondary doc-upload-button ${uploadBlocked?'disabled':''}`}><Upload size={16}/>Upload<input type="file" accept={ACCEPT} disabled={uploadBlocked} aria-label={`Upload ${category.singular}`} onChange={event=>chooseFile(event,category.id)}/></label></article>})}</section>
            <p className="doc-file-guidance">PDF, DOCX, PNG or JPEG · Up to 20 MiB per file. Files are marked Saved after the upload is confirmed.</p>
            <section className="panel doc-files-panel"><div className="section-title"><div><p className="eyebrow">SAVED IN YOUR ACCOUNT</p><h2>{categoryFilter==='all'?'All documents':labelFor(categoryFilter)}<span className="count-pill">{saved.length}</span></h2></div>{categoryFilter!=='all' && <button className="text-button" onClick={()=>setCategoryFilter('all')}>Show all categories</button>}</div>{saved.length ? <div className="doc-file-list">{saved.map(doc=><article className="doc-file-row" key={doc.id}><span className="doc-file-format"><FileText size={21}/><small>{fileType(doc.fileName)}</small></span><div className="doc-file-main"><strong>{doc.fileName}</strong><p>{labelFor(doc.kind)} <span>·</span> {sizeLabel(doc.sizeBytes)} <span>·</span> {dateLabel(doc.finalizedAt||doc.createdAt)}</p></div><span className="doc-saved"><CheckCircle2 size={15}/>Saved</span><button className="button secondary small-button" disabled={Boolean(actionBusy)} onClick={()=>download(doc)} aria-label={`Download ${doc.fileName}`}>{actionBusy===`download:${doc.id}`?<LoaderCircle size={16} className="spin"/>:<Download size={16}/>}Download</button></article>)}</div> : <div className="empty-state"><FileText size={31}/><h3>No saved documents here yet</h3><p>Choose Upload in one of the categories above.</p></div>}</section>
            {unfinished.length>0 && <section className="panel doc-unfinished-panel"><div className="section-title"><div><p className="eyebrow">CONTINUE OR REMOVE</p><h2>Unfinished uploads <span className="count-pill">{unfinished.length}</span></h2></div></div>{unfinished.map(doc=><article className="doc-unfinished-row" key={doc.id}><div><strong>{doc.fileName}</strong><p>{labelFor(doc.kind)} · {sizeLabel(doc.sizeBytes)} · {doc.status==='reserved'?'Waiting for a confirmed upload':doc.status==='rejected'?'File could not be accepted':'File removal needs confirmation'}</p></div><div className="doc-unfinished-actions">{doc.status==='reserved' && <><button className="button secondary small-button" disabled={working||Boolean(task)} onClick={()=>checkDocument(doc)}>{actionBusy===`check:${doc.id}`?<LoaderCircle className="spin" size={15}/>:<RefreshCw size={15}/>}Check status</button><label className={`button secondary small-button doc-upload-button ${uploadBlocked?'disabled':''}`}>Choose original file<input type="file" accept={ACCEPT} disabled={uploadBlocked} aria-label={`Resume ${doc.fileName}`} onChange={event=>chooseFile(event,doc.kind,doc)}/></label></>}<button className="doc-text-button" disabled={working||Boolean(task)} onClick={()=>removeIncomplete(doc)}>{doc.status==='abandoned'?'Retry removal':'Remove unfinished upload'}</button></div></article>)}</section>}
          </>}
        </>}
        <footer className="main-footer"><span>Pharmassist <span className="footer-divider">/</span> Your HMR documents, organized.</span><span>Build 0.5 · Personal document workspace</span></footer>
      </main>
    </div>
    {creating && workspace && <FolderDialog busy={actionBusy==='create'} onClose={()=>setCreating(false)} onCreate={createHmr}/>}
  </div>
}
function UsersIcon() { return <Users size={19}/> }
