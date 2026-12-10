import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Activity, BookOpen, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronRight, ClipboardCheck, ClipboardList, Clock3, Database, FilePlus2, FileText, HeartPulse, LayoutDashboard, LoaderCircle, LogOut, Menu, MessageSquareText, Plus, RefreshCw, Search, ShieldCheck, Stethoscope, Users, X } from 'lucide-react'
import { accountAuth, authBridge, supabase } from './supabase'
import { createWorkspaceApi, requiresWorkspaceClear, WorkspaceError } from './api'
import PersonalDocuments from './PersonalDocuments'
import AuthScreen from './AuthScreen'
import { AuthFlowError } from './auth-flow'

const api = createWorkspaceApi(supabase)
const STATUS = {
  received: { label: 'New referral', tone: 'blue' }, needs_information: { label: 'Needs information', tone: 'amber' },
  ready_to_assign: { label: 'Ready to allocate', tone: 'teal' }, allocated: { label: 'Awaiting acceptance', tone: 'violet' },
  accepted: { label: 'Accepted', tone: 'teal' }, in_progress: { label: 'Review in progress', tone: 'green' }, cancelled: { label: 'Cancelled', tone: 'gray' },
}
const ACTION_LABELS = { CREATE_REFERRAL: 'Referral created', REQUEST_INFORMATION: 'Information requested', MARK_READY: 'Ready for allocation', ASSIGN: 'Pharmacist allocated', ACCEPT: 'Referral accepted', DECLINE: 'Referral declined', START_REVIEW: 'Review started', CANCEL: 'Referral cancelled', ADD_NOTE: 'Workflow note added' }
const dateLabel = value => value ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Australia/Melbourne' }) : 'Not recorded'
const timeLabel = value => value ? new Date(value).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', timeZone: 'Australia/Melbourne' }) : ''
const localDate = () => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Australia/Melbourne' }).format(new Date())
const roleLabel = actor => ({ admin: 'Administrator', clinic: 'Clinic', pharmacist: 'Pharmacist', pending: 'Awaiting access' })[actor?.role] || 'Workspace'
const initials = name => (name || 'PA').replace(/^TEST\s+/i, '').split(' ').filter(Boolean).slice(0, 2).map(x => x[0]).join('')
const displayUser = (snapshot, id) => snapshot.users.find(u => u.id === id)?.name || snapshot.pharmacists.find(p => p.id === id)?.name || (snapshot.actor.id === id ? snapshot.actor.name : null) || 'Not allocated'
const safeMessage = error => error?.message || 'The request could not be completed. Please try again.'

function useWorkspace(sharedEnabled) {
  const [session, setSession] = useState(null), [authReady, setAuthReady] = useState(false), [recovery, setRecovery] = useState(null)
  const [workspace, setWorkspace] = useState(null), [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(''), [authError, setAuthError] = useState('')
  const [notice, setNotice] = useState(null), [mutationBusy, setMutationBusy] = useState(false)
  const [lastLoaded, setLastLoaded] = useState(null)
  const mounted = useRef(false), sessionRef = useRef(null), workspaceRef = useRef(null), authLifetime = useRef(0), invitation = useRef(null)
  const identity = useRef({ userId: null, generation: 0 }), loadSequence = useRef(0)
  const mutationLock = useRef(null), lastAttempt = useRef(null), sharedEnabledRef = useRef(sharedEnabled)
  sharedEnabledRef.current = sharedEnabled

  useEffect(() => {
    mounted.current = true
    const lifetime = ++authLifetime.current
    function adopt(authState) {
      if (!mounted.current || lifetime !== authLifetime.current) return
      const nextSession = authState.session
      const userId = nextSession?.user?.id || null
      if (identity.current.userId !== userId) {
        identity.current = { userId, generation: identity.current.generation + 1 }
        loadSequence.current += 1
        workspaceRef.current = null
        mutationLock.current = null
        lastAttempt.current = null
        invitation.current = null
        setWorkspace(null); setError(''); setNotice(null); setLastLoaded(null)
        setRefreshing(false); setMutationBusy(false)
      }
      sessionRef.current = nextSession
      setSession(nextSession); setRecovery(authState.recovery)
      setAuthError(authState.error); setAuthReady(authState.ready)
    }
    // The module bridge already subscribed before React; listeners remain synchronous.
    const unsubscribe = authBridge.subscribe(adopt)
    adopt(authBridge.getSnapshot())
    return () => { mounted.current = false; authLifetime.current += 1; unsubscribe(); loadSequence.current += 1 }
  }, [])

  const refresh = useCallback(async ({ checkInvitation = false } = {}) => {
    const current = { ...identity.current }, request = ++loadSequence.current
    if (!current.userId || !sessionRef.current || authBridge.getSnapshot().recovery) return null
    const isCurrent = () => mounted.current && identity.current.userId === current.userId && identity.current.generation === current.generation && loadSequence.current === request
    setRefreshing(true); setError('')
    try {
      if (checkInvitation || invitation.current?.generation !== current.generation) {
        invitation.current = { generation: current.generation, promise: api.acceptInvitation() }
      }
      await invitation.current.promise
      if (!isCurrent()) return null
      const next = await api.workspace(current.userId)
      if (!isCurrent()) return null
      workspaceRef.current = next; setWorkspace(next); setLastLoaded(new Date().toISOString())
      return next
    } catch (err) {
      if (isCurrent()) {
        if (requiresWorkspaceClear(err)) { workspaceRef.current = null; setWorkspace(null); setLastLoaded(null) }
        setError(safeMessage(err))
      }
      throw err
    } finally { if (isCurrent()) setRefreshing(false) }
  }, [])

  useEffect(() => {
    if (!session?.user?.id || !sharedEnabled || recovery) return
    refresh({ checkInvitation: true }).catch(() => {})
  }, [session?.user?.id, sharedEnabled, recovery?.key, refresh])

  useEffect(() => {
    const onFocus = () => { if (sharedEnabledRef.current && sessionRef.current && !authBridge.getSnapshot().recovery && document.visibilityState === 'visible') refresh().catch(() => {}) }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus) }
  }, [refresh])

  const runCommand = useCallback(async (type, payload, item = null) => {
    const current = { ...identity.current }
    if (!current.userId || authBridge.getSnapshot().recovery || workspaceRef.current?.actor.id !== current.userId) throw new WorkspaceError('Please sign in again before saving.', { code: 'SESSION_CHANGED' })
    if (mutationLock.current) throw new WorkspaceError('Another change is being saved. Please wait.', { code: 'BUSY' })
    const signature = JSON.stringify([current.userId, type, item?.id || null, item?.version || null, payload])
    const requestId = lastAttempt.current?.signature === signature ? lastAttempt.current.requestId : crypto.randomUUID()
    lastAttempt.current = { signature, requestId }
    const lock = { requestId, generation: current.generation }
    mutationLock.current = lock; setMutationBusy(true); setNotice(null)
    const isIdentityCurrent = () => mounted.current && identity.current.userId === current.userId && identity.current.generation === current.generation
    try {
      const result = await api.command({ type, caseId: item?.id || null, expectedVersion: item?.version || null, payload, requestId })
      if (!isIdentityCurrent()) throw new WorkspaceError('Your signed-in account changed while this request was completing.', { code: 'SESSION_CHANGED' })
      lastAttempt.current = null
      let refreshFailed = false
      try { await refresh() }
      catch (refreshError) {
        if (isIdentityCurrent()) {
          refreshFailed = true
          setError(workspaceRef.current ? '' : `The change was saved, but workspace access could not be refreshed: ${safeMessage(refreshError)}`)
          setNotice({ kind: 'warning', text: `Saved in the database. The latest workspace could not be loaded: ${safeMessage(refreshError)} Use Refresh before making another change.` })
        }
      }
      if (!isIdentityCurrent()) throw new WorkspaceError('Your signed-in account changed. Please check the workspace again.', { code: 'SESSION_CHANGED' })
      if (!refreshFailed) setNotice({ kind: 'success', text: `${ACTION_LABELS[type] || 'Change saved'}. The database confirmed the change.` })
      return { ...result, refreshFailed }
    } catch (err) {
      if (isIdentityCurrent()) {
        if (!err.outcomeUnknown) lastAttempt.current = null
        if (requiresWorkspaceClear(err)) { workspaceRef.current = null; setWorkspace(null); setLastLoaded(null); setError(safeMessage(err)) }
        setNotice({ kind: 'error', text: safeMessage(err) })
      }
      throw err
    } finally {
      if (mutationLock.current === lock) { mutationLock.current = null; if (mounted.current) setMutationBusy(false) }
    }
  }, [refresh])

  async function signOut() {
    const current = { ...identity.current }
    try {
      const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
      if (signOutError) throw signOutError
      return { error: null }
    } catch (err) {
      if (mounted.current && identity.current.generation === current.generation) {
        if (workspaceRef.current) setNotice({ kind: 'error', text: safeMessage(err) })
        else setError(safeMessage(err))
      }
      return { error: err }
    }
  }
  return { session, authReady, recovery, workspace, refreshing, error, authError, notice, setNotice, mutationBusy, lastLoaded, refresh, runCommand, signOut }
}

function Brand() { return <div className="brand connected-brand"><span className="brand-mark"><Plus size={26} strokeWidth={3}/><span/></span><span>pharmassist<span className="brand-sub">CONNECTED CARE</span></span></div> }
function Avatar({ name }) { return <span className="avatar">{initials(name)}</span> }
function Badge({ status }) { const value = STATUS[status] || { label: status, tone: 'gray' }; return <span className={`badge ${value.tone}`}>{value.label}</span> }
function Loading({ message = 'Connecting your workspace…' }) { return <div className="connected-loading" role="status"><LoaderCircle className="spin" size={29}/><h2>{message}</h2><p>Please wait while your account and access are checked.</p></div> }

export function SharedNavigation({ actor, page, mobileOpen, busy = false, backgroundRef, onClose, onNavigate, onOpenDocuments, onSignOut }) {
  const sidebarRef = useRef(null), closeRef = useRef(onClose)
  closeRef.current = onClose
  const pending = actor.role === 'pending'
  const nav = [{ id: 'overview', label: 'Overview', icon: LayoutDashboard }, { id: 'referrals', label: 'Referrals', icon: ClipboardList }, ...(actor.role === 'admin' ? [{ id: 'network', label: 'Pharmacists', icon: Users }] : []), { id: 'activity', label: 'Activity log', icon: Activity }]
  useEffect(() => {
    if (!mobileOpen) return
    const mobile = window.matchMedia('(max-width: 960px)')
    if (!mobile.matches) { closeRef.current(); return }
    const sidebar = sidebarRef.current, previous = document.activeElement
    const overflow = document.body.style.overflow, background = backgroundRef?.current, wasInert = background?.inert
    document.body.style.overflow = 'hidden'
    if (background) background.inert = true
    sidebar?.querySelector('.connected-sidebar-close')?.focus()
    function keyboard(event) {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRef.current(); return }
      if (event.key !== 'Tab' || !sidebar) return
      const controls = [...sidebar.querySelectorAll('button:not([disabled]), a[href]')].filter(control => control.getClientRects().length)
      if (!controls.length) { event.preventDefault(); sidebar.focus(); return }
      const active = document.activeElement
      if (!sidebar.contains(active) || (event.shiftKey && active === controls[0]) || (!event.shiftKey && active === controls.at(-1))) {
        event.preventDefault(); (event.shiftKey ? controls.at(-1) : controls[0]).focus()
      }
    }
    function resized(event) { if (!event.matches) closeRef.current() }
    document.addEventListener('keydown', keyboard); mobile.addEventListener('change', resized)
    return () => {
      document.body.style.overflow = overflow
      if (background) background.inert = wasInert
      document.removeEventListener('keydown', keyboard); mobile.removeEventListener('change', resized)
      if (previous?.isConnected && !previous.disabled && previous.getClientRects().length) previous.focus()
      else if (sidebar?.isConnected && !mobile.matches) sidebar.querySelector('[aria-current="page"]')?.focus()
    }
  }, [mobileOpen, backgroundRef])
  function choose(id) { onClose(); onNavigate(id) }
  return <>
    {mobileOpen && <div className="sidebar-overlay" onClick={onClose} aria-hidden="true"/>}
    <aside ref={sidebarRef} id="shared-navigation" className={`sidebar ${mobileOpen ? 'open' : ''}`} role={mobileOpen ? 'dialog' : undefined} aria-modal={mobileOpen || undefined} aria-label="Shared workspace navigation" tabIndex={-1}>
      <div className="connected-sidebar-header"><Brand/><button type="button" className="icon-button connected-sidebar-close" aria-label="Close navigation" onClick={onClose}><X size={22}/></button></div>
      <div className="workspace-name"><span className="workspace-icon"><Database size={19}/></span><span>Shared workspace<small>Development database</small></span></div>
      <button className="nav-item" onClick={() => { onClose(); onOpenDocuments() }} disabled={busy}><FileText size={20}/><span>My HMR folders</span></button>
      <p className="nav-heading connected-secondary-heading">SHARED COORDINATION</p>
      <nav aria-label="Main navigation">{nav.filter(item => !pending || item.id === 'overview').map(item => <button key={item.id} className={`nav-item ${page === item.id ? 'active' : ''}`} aria-current={page === item.id ? 'page' : undefined} onClick={() => choose(item.id)}><item.icon size={20}/><span>{item.label}</span></button>)}</nav>
      <div className="sidebar-bottom"><div className="build-card"><span className="build-tag">BUILD 0.9.1</span><h3>A shared foundation.</h3><p>Database records follow your account's approved access.</p></div><a className="nav-item" href="?demo=1"><BookOpen size={18}/><span>Local demonstration</span></a><button className="nav-item" onClick={onSignOut} disabled={busy}><LogOut size={18}/><span>Sign out</span></button><div className="sidebar-foot"><ShieldCheck size={15}/><span>Fictional records only</span></div></div>
    </aside>
  </>
}

function Dialog({ title, subtitle, onClose, children, drawer = false, busy = false }) {
  const box = useRef(null), closeRef = useRef(onClose), busyRef = useRef(busy)
  closeRef.current = onClose; busyRef.current = busy
  useEffect(() => {
    const previous = document.activeElement, overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    box.current?.querySelector('button, input, select, textarea')?.focus()
    function keyboard(event) {
      if (event.key === 'Escape' && !busyRef.current) { event.preventDefault(); closeRef.current() }
      if (event.key !== 'Tab' || !box.current) return
      const controls = [...box.current.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]')].filter(el => el.getClientRects().length)
      if (!controls.length) { event.preventDefault(); box.current.focus(); return }
      const active = document.activeElement
      if (!box.current.contains(active) || (event.shiftKey && active === controls[0]) || (!event.shiftKey && active === controls.at(-1))) {
        event.preventDefault(); (event.shiftKey ? controls.at(-1) : controls[0]).focus()
      }
    }
    document.addEventListener('keydown', keyboard)
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', keyboard); if (previous?.isConnected && !previous.disabled) previous.focus() }
  }, [])
  return <div className={`modal-backdrop ${drawer ? 'drawer-backdrop' : ''}`} onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}><section className={`modal ${drawer ? 'drawer' : 'wide'}`} role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1}><header className="modal-header"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className="icon-button" aria-label="Close dialog" onClick={onClose} disabled={busy}><X size={21}/></button></header>{children}</section></div>
}

export default function ConnectedApp() {
  const [section, setSection] = useState('documents'), [authView, setAuthView] = useState('signin')
  const connection = useWorkspace(section === 'shared')
  const [page, setPage] = useState('overview'), [search, setSearch] = useState(''), [statusFilter, setStatusFilter] = useState('all'), [programFilter, setProgramFilter] = useState('all')
  const [mobileOpen, setMobileOpen] = useState(false), [selectedId, setSelectedId] = useState(null), [creating, setCreating] = useState(false)
  const sharedMainRef = useRef(null)
  const { session, authReady, recovery, workspace, refreshing, error, notice, mutationBusy, lastLoaded } = connection
  useEffect(() => { setSection('documents'); setPage('overview'); setSearch(''); setStatusFilter('all'); setProgramFilter('all'); setSelectedId(null); setCreating(false); setMobileOpen(false) }, [session?.user?.id])
  useEffect(() => { if (workspace?.actor.role !== 'admin' && page === 'network') setPage('overview') }, [workspace?.actor.role, page])
  const filtered = useMemo(() => (workspace?.cases || []).filter(item => (statusFilter === 'all' || statusFilter === item.status) && (programFilter === 'all' || programFilter === item.program) && `${item.patientName} ${item.reference} ${item.postcode} ${item.clinicName || ''}`.toLowerCase().includes(search.toLowerCase())).sort((a,b) => b.createdAt.localeCompare(a.createdAt)), [workspace, search, statusFilter, programFilter])
  if (!authReady) return <Loading/>
  if (recovery && session?.user.id === recovery.userId) return <AuthScreen key={`recovery:${recovery.key}`} authApi={accountAuth} recoveryContext={recovery} onRecoveryComplete={context => { setAuthView('signin'); setSection('documents'); return authBridge.completeRecovery(context) }} onRecoveryCancel={async destination => { if (!authBridge.isRecoveryCurrent(recovery)) throw new AuthFlowError('Your reset session is no longer active. Please sign in again.', { code: 'recovery_required', linkExpired: true }); setAuthView(destination === 'reset' ? 'reset' : 'signin'); const result = await connection.signOut(); if (result.error) throw result.error }}/>
  if (!session) return <AuthScreen authApi={accountAuth} initialError={connection.authError} initialView={authView}/>
  if (section === 'documents') return <PersonalDocuments key={session.user.id} session={session} onSignOut={connection.signOut} onOpenShared={() => setSection('shared')}/>
  if (!workspace) return <main className="connected-gateway"><Brand/><div className="connected-documents-return"><button className="button secondary" onClick={() => setSection('documents')}>My HMR folders</button></div>{error ? <section className="connected-retry"><h1>Your workspace could not load</h1><p role="alert">{error}</p><div className="action-row"><button className="button primary" disabled={refreshing} onClick={() => connection.refresh({ checkInvitation: true }).catch(() => {})}><RefreshCw size={17} className={refreshing ? 'spin' : ''}/>Try again</button><button className="button secondary" onClick={connection.signOut}>Sign out</button></div></section> : <Loading/>}</main>
  const actor = workspace.actor, pending = actor.role === 'pending', admin = actor.role === 'admin'
  const canCreate = admin || actor.role === 'clinic'
  const selected = workspace.cases.find(item => item.id === selectedId)
  const counts = { active: workspace.cases.filter(c => c.status !== 'cancelled').length, attention: workspace.cases.filter(c => ['received','needs_information','ready_to_assign'].includes(c.status)).length, waiting: workspace.cases.filter(c => c.status === 'allocated').length, progress: workspace.cases.filter(c => ['accepted','in_progress'].includes(c.status)).length }
  const nav = [{ id: 'overview', label: 'Overview', icon: LayoutDashboard }, { id: 'referrals', label: 'Referrals', icon: ClipboardList }, ...(admin ? [{ id: 'network', label: 'Pharmacists', icon: Users }] : []), { id: 'activity', label: 'Activity log', icon: Activity }]
  function navigate(id) { setPage(id); setMobileOpen(false) }
  const titles = { overview: pending ? 'Your account is connected.' : 'Care, coordinated.', referrals: 'Referral workspace', network: 'Pharmacist network', activity: 'A record of every step' }
  return <div className="app-shell connected-app shared-workspace">
    <SharedNavigation actor={actor} page={page} mobileOpen={mobileOpen} busy={mutationBusy} backgroundRef={sharedMainRef} onClose={() => setMobileOpen(false)} onNavigate={navigate} onOpenDocuments={() => setSection('documents')} onSignOut={connection.signOut}/>
    <div className="main-shell" ref={sharedMainRef}><header className="topbar"><div className="topbar-left"><button className="icon-button mobile-menu" aria-label="Open navigation" aria-expanded={mobileOpen} aria-controls="shared-navigation" onClick={() => setMobileOpen(true)}><Menu size={22}/></button><span className="breadcrumb">Workspace <ChevronRight size={14}/><strong>{nav.find(item => item.id === page)?.label || 'Overview'}</strong></span></div><div className="topbar-right"><span className={`connected-label ${error ? 'connection-error' : ''}`}><Database size={15}/>{refreshing ? 'Refreshing…' : error ? 'Refresh needed' : 'Database connected'}</span><div className="connected-user"><Avatar name={actor.name}/><div><strong>{actor.name || actor.email}</strong><span>{roleLabel(actor)}</span></div></div></div></header>
      <main className="content"><div className="preview-note"><ShieldCheck size={17}/><p><strong>Connected development workspace.</strong> Shared records are saved to the database. Use fictional TEST information only.</p></div>
        {error && <div className="error-banner connected-banner" role="alert">{error}</div>}
        {notice && <div className={`connected-notice ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}><span>{notice.kind === 'success' ? <CheckCircle2 size={19}/> : <Database size={19}/>}</span><p>{notice.text}</p><button className="icon-button" aria-label="Dismiss message" onClick={() => connection.setNotice(null)}><X size={17}/></button></div>}
        <div className="page-heading"><div><p className="eyebrow">PHARMASSIST / {roleLabel(actor).toUpperCase()}</p><h1>{titles[page]}</h1><p>{pending ? 'An administrator will confirm your workspace access.' : 'Every referral, one shared next step.'}</p></div><div className="heading-actions"><button className="button secondary" onClick={() => connection.refresh({ checkInvitation: pending }).catch(() => {})} disabled={refreshing || mutationBusy}><RefreshCw size={17} className={refreshing ? 'spin' : ''}/>{refreshing ? 'Refreshing…' : 'Refresh'}</button>{canCreate && <button className="button primary" onClick={() => setCreating(true)} disabled={mutationBusy}><Plus size={18}/>New test referral</button>}</div></div>
        {pending ? <section className="panel pending-panel"><span className="pending-icon"><ShieldCheck size={35}/></span><p className="eyebrow">ACCESS PENDING</p><h2>Your account is awaiting workspace access.</h2><p>Signed in as <strong>{actor.email || session.user.email}</strong>. An administrator must approve and assign your access before you can view or create referrals.</p><div className="info-box connected-pending-note"><Database size={20}/><p>No referral records have been loaded for this account. If your verified email was invited, select Refresh to check your invitation.</p></div><div className="pending-steps"><span><CheckCircle2 size={18}/>Account connected</span><span><Clock3 size={18}/>Workspace approval pending</span></div></section> : <>
          {page === 'overview' && <><section className="metrics" aria-label="Database referral totals">{[{ label: 'Active referrals', value: counts.active, icon: ClipboardList }, { label: 'Need attention', value: counts.attention, icon: Clock3 }, { label: 'Awaiting acceptance', value: counts.waiting, icon: Users }, { label: 'Underway', value: counts.progress, icon: Stethoscope }].map(metric => <div className="metric" key={metric.label}><span className="metric-label">{metric.label}<metric.icon size={18}/></span><strong>{metric.value.toString().padStart(2,'0')}</strong><span className="metric-hint">Within your account's access</span></div>)}</section><section className="panel connected-overview"><span className="connected-overview-icon"><HeartPulse size={30}/></span><div><p className="eyebrow">SHARED REFERRAL WORKFLOW</p><h2>{counts.active ? 'Your team can pick up the next step.' : 'Your workspace is ready for its first referral.'}</h2><p>{actor.role === 'pharmacist' ? 'Your approved allocations will appear here. Review the details before accepting each one.' : 'Create a fictional referral, review the evidence and allocate an approved pharmacist.'}</p></div></section></>}
          {(page === 'overview' || page === 'referrals') && <section className="panel referrals-panel"><div className="section-title"><div><p className="eyebrow">DATABASE RECORDS</p><h2>{page === 'overview' ? 'Recent referrals' : 'All referrals'}<span className="count-pill">{filtered.length}</span></h2></div>{page === 'overview' && <button className="text-button" onClick={() => navigate('referrals')}>View all referrals</button>}</div><div className="table-tools"><label className="search-input"><Search size={18}/><input aria-label="Search referrals" placeholder="Search name, reference or postcode…" value={search} onChange={e => setSearch(e.target.value)}/></label><div className="filter-controls"><label className="select-wrap"><select aria-label="Filter service" value={programFilter} onChange={e => setProgramFilter(e.target.value)}><option value="all">All services</option><option>HMR</option><option>RMMR</option></select><ChevronDown size={14}/></label><label className="select-wrap"><select aria-label="Filter status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}><option value="all">All statuses</option>{Object.entries(STATUS).map(([value,meta]) => <option key={value} value={value}>{meta.label}</option>)}</select><ChevronDown size={14}/></label></div></div><ReferralTable items={page === 'overview' ? filtered.slice(0,8) : filtered} snapshot={workspace} onOpen={setSelectedId}/><footer className="table-footer"><span>{filtered.length} accessible referral{filtered.length === 1 ? '' : 's'}</span><span>Last refreshed {timeLabel(lastLoaded)}</span></footer></section>}
          {page === 'network' && admin && <Network snapshot={workspace}/>}
          {page === 'activity' && <section className="panel activity-panel"><div className="section-title"><div><p className="eyebrow">SERVER-RECORDED HISTORY</p><h2>Activity log <span className="count-pill">{workspace.audit.length}</span></h2></div></div><ActivityList events={workspace.audit} snapshot={workspace} onOpen={setSelectedId}/></section>}
        </>}
        <footer className="main-footer"><span>Pharmassist <span className="footer-divider">/</span> Better connected care.</span><span>Build 0.9.1 · Development database · Fictional records</span></footer>
      </main>
    </div>
    {creating && canCreate && <CreateReferral snapshot={workspace} busy={mutationBusy} onClose={() => setCreating(false)} onCreate={async payload => { const result = await connection.runCommand('CREATE_REFERRAL', payload); setCreating(false); setSelectedId(result.caseId); setPage('referrals'); setSearch(''); setStatusFilter('all'); setProgramFilter('all') }}/ >}
    {selected && <CaseDrawer key={`${actor.id}:${selected.id}`} item={selected} snapshot={workspace} busy={mutationBusy} onClose={() => setSelectedId(null)} onCommand={(type,payload) => connection.runCommand(type,payload,selected)}/>}
  </div>
}

export function ReferralTable({ items, snapshot, onOpen }) {
  if (!items.length) return <div className="empty-state"><ClipboardList size={33}/><h3>No referrals in this view</h3><p>Records appear here when they are created and available to your account.</p></div>
  return <div className="connected-referral-records">
    <div className="table-scroll connected-referral-table"><table className="referral-table"><caption className="sr-only">Accessible referrals</caption><thead><tr><th scope="col">Patient / referral</th><th scope="col">Service</th><th scope="col">Status</th><th scope="col">Pharmacist</th><th scope="col">Received</th><th scope="col"><span className="sr-only">Open referral</span></th></tr></thead><tbody>{items.map(item => <tr key={item.id}><td><button className="patient-cell" onClick={() => onOpen(item.id)}><Avatar name={item.patientName}/><span><strong>{item.patientName}</strong><small>{item.reference} <span>·</span> {item.postcode}</small></span></button></td><td><span className={`service-chip ${item.program === 'RMMR' ? 'residential' : ''}`}>{item.program}</span></td><td><Badge status={item.status}/></td><td><span className={item.assignedTo ? 'pharmacist-cell' : 'unassigned'}>{item.assignedTo ? displayUser(snapshot,item.assignedTo) : 'Unallocated'}</span></td><td className="date-cell">{dateLabel(item.createdAt)}</td><td><button className="icon-button table-open" aria-label={`Open referral ${item.reference}`} onClick={() => onOpen(item.id)}><ChevronRight size={19}/></button></td></tr>)}</tbody></table></div>
    <ul className="connected-referral-cards" aria-label="Referrals">{items.map(item => <li key={item.id}><article className="connected-referral-card">
      <header><Avatar name={item.patientName}/><div><h3>{item.patientName}</h3><p>{item.reference} <span aria-hidden="true">·</span> {item.postcode}</p></div></header>
      <dl><div><dt>Service</dt><dd><span className={`service-chip ${item.program === 'RMMR' ? 'residential' : ''}`}>{item.program}</span></dd></div><div><dt>Status</dt><dd><Badge status={item.status}/></dd></div><div className="connected-referral-card-wide"><dt>Pharmacist</dt><dd>{item.assignedTo ? displayUser(snapshot,item.assignedTo) : 'Unallocated'}</dd></div><div className="connected-referral-card-wide"><dt>Received</dt><dd>{dateLabel(item.createdAt)}</dd></div></dl>
      <button className="button secondary" aria-label={`Open referral ${item.reference}`} onClick={() => onOpen(item.id)}>Open referral<ChevronRight size={18}/></button>
    </article></li>)}</ul>
  </div>
}

function CreateReferral({ snapshot, busy, onClose, onCreate }) {
  const actor = snapshot.actor
  const [form,setForm] = useState({ patientName: 'TEST ', program: 'HMR', postcode: '', referralDate: localDate(), clinicId: actor.role === 'clinic' ? actor.clinicId : snapshot.clinics[0]?.id || '', reason: '', consent: 'pending', originalReferral: false, facilityName: '' })
  const [error,setError] = useState(''), lock = useRef(false)
  const update = (key,value) => setForm(previous => ({ ...previous,[key]:value }))
  async function submit(event) { event.preventDefault(); if(lock.current || busy) return; lock.current = true; setError(''); try { await onCreate(form) } catch(err) { setError(safeMessage(err)) } finally { lock.current = false } }
  return <Dialog title="Create a test referral" subtitle="This record will be saved in the shared development database." onClose={onClose} busy={busy}><form onSubmit={submit}><div className="modal-body"><div className="form-note"><FilePlus2 size={18}/><span>Fictional TEST information only. Evidence flags record a scenario; this form does not upload clinical documents.</span></div>{error && <div className="error-banner" role="alert">{error}</div>}<fieldset disabled={busy} className="connected-form-fields"><div className="form-grid"><label className="field full"><span>Fictional patient name <b>*</b></span><input value={form.patientName} onChange={e=>update('patientName',e.target.value)} required minLength={6} maxLength={120} placeholder="TEST Alex Example"/><small>Begin the name with TEST.</small></label><label className="field"><span>Review service <b>*</b></span><div className="select-wrap"><select value={form.program} onChange={e=>update('program',e.target.value)}><option value="HMR">HMR</option><option value="RMMR">RMMR</option></select><ChevronDown size={15}/></div></label><label className="field"><span>Australian postcode <b>*</b></span><input value={form.postcode} onChange={e=>update('postcode',e.target.value)} inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required placeholder="3336"/></label><label className="field"><span>Referral issue date <b>*</b></span><input type="date" required value={form.referralDate} onChange={e=>update('referralDate',e.target.value)}/></label><label className="field"><span>Referring clinic <b>*</b></span>{actor.role === 'clinic' ? <input disabled value={snapshot.clinics.find(c=>c.id===actor.clinicId)?.name || actor.clinicName || 'Your clinic'}/> : <div className="select-wrap"><select required value={form.clinicId} onChange={e=>update('clinicId',e.target.value)}><option value="" disabled>Select a clinic</option>{snapshot.clinics.map(clinic=><option key={clinic.id} value={clinic.id}>{clinic.name}</option>)}</select><ChevronDown size={15}/></div>}</label>{actor.role === 'admin' && !snapshot.clinics.length && <p className="field-hint full">An administrator needs to add a development clinic before a referral can be created.</p>}{form.program === 'RMMR' && <label className="field full"><span>Fictional residential facility <b>*</b></span><input value={form.facilityName} onChange={e=>update('facilityName',e.target.value)} minLength={2} maxLength={120} required placeholder="TEST Garden Residence"/></label>}<label className="field full"><span>Reason for the test referral <b>*</b></span><textarea rows={3} value={form.reason} onChange={e=>update('reason',e.target.value)} minLength={5} maxLength={2000} required/></label></div><fieldset className="evidence-box"><legend>Test evidence checklist</legend><label className="check-field"><input type="checkbox" checked={form.originalReferral} onChange={e=>update('originalReferral',e.target.checked)}/><span>Original referral recorded for this test scenario</span></label><label className="check-field"><input type="checkbox" checked={form.consent==='documented'} onChange={e=>update('consent',e.target.checked?'documented':'pending')}/><span>Consent documented for this test scenario</span></label></fieldset></fieldset></div><div className="modal-actions"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="button primary" disabled={busy || !form.clinicId}>{busy ? <><LoaderCircle size={17} className="spin"/>Saving…</> : <><Plus size={17}/>Save test referral</>}</button></div></form></Dialog>
}

function CaseDrawer({ item, snapshot, busy, onClose, onCommand }) {
  const actor = snapshot.actor, admin = actor.role === 'admin', assigned = actor.role === 'pharmacist' && actor.id === item.assignedTo
  const beforeAccepted = ['received','needs_information','ready_to_assign','allocated'].includes(item.status)
  const eligible = snapshot.pharmacists.filter(p => p.approvalStatus === 'approved')
  const [tab,setTab]=useState('details'), [action,setAction]=useState(null), [error,setError]=useState('')
  const [consent,setConsent]=useState(item.consent==='documented'), [original,setOriginal]=useState(item.originalReferral)
  const [reason,setReason]=useState(''), [note,setNote]=useState(''), [pharmacistId,setPharmacistId]=useState(eligible[0]?.id || '')
  const lock=useRef(false)
  const events=snapshot.audit.filter(e=>e.caseId===item.id)
  async function run(type,payload) { if (busy || lock.current) return; lock.current=true; setError(''); try { await onCommand(type,payload); setAction(null); setReason(''); setNote('') } catch(err) { setError(safeMessage(err)) } finally { lock.current=false } }
  function choose(value) { setAction(value); setError(''); setReason(''); if(value==='ready'){setConsent(item.consent==='documented');setOriginal(item.originalReferral)} }
  return <Dialog title={item.patientName} subtitle={`${item.reference} · ${item.program} · Shared development record`} drawer busy={busy} onClose={onClose}><div className="drawer-status"><Badge status={item.status}/><span className="subtle">Version {item.version}</span></div><div className="tabs"><button className={tab==='details'?'active':''} onClick={()=>setTab('details')}>Referral details</button><button className={tab==='activity'?'active':''} onClick={()=>setTab('activity')}>Activity <span>{events.length}</span></button></div><div className="drawer-body">{error && <div className="error-banner" role="alert">{error}</div>}{tab==='activity' ? <ActivityList events={events} snapshot={snapshot}/> : <><dl className="detail-grid"><div><dt>Referring clinic</dt><dd>{item.clinicName || snapshot.clinics.find(c=>c.id===item.clinicId)?.name || 'Clinic record'}</dd></div><div><dt>Postcode</dt><dd>{item.postcode}</dd></div><div><dt>Referral issue date</dt><dd>{dateLabel(item.referralDate)}</dd></div><div><dt>Allocated pharmacist</dt><dd>{item.assignedTo ? displayUser(snapshot,item.assignedTo) : 'Awaiting allocation'}</dd></div>{item.facilityName && <div className="full"><dt>Residential facility</dt><dd>{item.facilityName}</dd></div>}</dl><section className="detail-section"><h3>Reason for referral</h3><p className="reason-text">{item.reason}</p></section><section className="detail-section"><h3>Referral evidence</h3><div className="evidence-row"><span><FileText size={17}/>Original referral</span><span className={`mini-state ${item.originalReferral?'ok':'missing'}`}>{item.originalReferral?'Recorded for test':'Missing'}</span></div><div className="evidence-row"><span><ShieldCheck size={17}/>Consent</span><span className={`mini-state ${item.consent==='documented'?'ok':'missing'}`}>{item.consent==='documented'?'Documented for test':'Pending'}</span></div><p className="field-hint">Document upload and clinical verification are not part of this development workflow.</p></section>
    {item.status==='needs_information' && item.informationRequest && <div className="info-box"><MessageSquareText size={19}/><p><strong>Information requested:</strong> {typeof item.informationRequest==='string'?item.informationRequest:item.informationRequest.reason}</p></div>}
    {item.status!=='cancelled' && <section className="case-actions"><p className="eyebrow">NEXT STEP</p>{admin && ['received','needs_information'].includes(item.status) && <><h3>Review the test evidence</h3><p>Record the referral and consent checks before allocation.</p><button className="button primary" onClick={()=>choose('ready')} disabled={busy}><ClipboardCheck size={17}/>Review checklist</button></>}{admin && item.status==='ready_to_assign' && <><h3>Allocate an approved pharmacist</h3><p>The pharmacist must accept the referral before starting the review.</p>{eligible.length ? <button className="button primary" onClick={()=>choose('assign')} disabled={busy}><Users size={17}/>Allocate pharmacist</button> : <div className="quiet-note">No approved pharmacists are available in this workspace yet.</div>}</>}{admin && item.status==='allocated' && <><h3>Awaiting pharmacist response</h3><p>{displayUser(snapshot,item.assignedTo)} can accept or decline this referral from their own account.</p></>}{admin && ['accepted','in_progress'].includes(item.status) && <><h3>{item.status==='accepted'?'The referral is accepted':'The review is underway'}</h3><p>Progress and coordination notes are shared with authorized team members.</p></>}{assigned && item.status==='allocated' && <><h3>Can you take this referral?</h3><p>Review the details before accepting. A decline returns it for reallocation.</p><div className="action-row"><button className="button primary" disabled={busy} onClick={()=>run('ACCEPT',{})}><Check size={17}/>Accept referral</button><button className="button secondary" disabled={busy} onClick={()=>choose('decline')}>Decline</button></div></>}{assigned && item.status==='accepted' && <><h3>Ready to begin?</h3><p>Starting records the workflow stage. Clinical interview and report writing are later milestones.</p><button className="button primary" disabled={busy} onClick={()=>run('START_REVIEW',{})}><Stethoscope size={17}/>Start review</button></>}{assigned && item.status==='in_progress' && <><h3>Your review has started</h3><p>You can add development workflow notes below.</p></>}{actor.role==='clinic' && <><h3>{item.status==='needs_information'?'Additional information is needed':'Your referral is being coordinated'}</h3><p>Track changes in Activity and add a fictional coordination note if needed.</p></>}
    {action==='ready' && <form className="inline-action" onSubmit={e=>{e.preventDefault();run('MARK_READY',{consent:consent?'documented':'pending',originalReferral:original})}}><label className="check-field"><input type="checkbox" checked={original} disabled={busy} onChange={e=>setOriginal(e.target.checked)}/><span>Original referral recorded for this test</span></label><label className="check-field"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/><span>Consent documented for this test</span></label><button className="button primary" type="submit" disabled={busy}>Mark ready for allocation</button></form>}
    {action==='assign' && <form className="inline-action" onSubmit={e=>{e.preventDefault();run('ASSIGN',{pharmacistId})}}><label className="field"><span>Approved pharmacist</span><div className="select-wrap"><select value={pharmacistId} required disabled={busy} onChange={e=>setPharmacistId(e.target.value)}><option value="" disabled>Select a pharmacist</option>{eligible.map(p=><option key={p.id} value={p.id}>{p.name}{p.availability?` · ${p.availability}`:''}</option>)}</select><ChevronDown size={15}/></div></label><button type="submit" className="button primary" disabled={busy||!pharmacistId}>Confirm allocation</button></form>}
    {['information','decline','cancel'].includes(action) && <form className="inline-action" onSubmit={e=>{e.preventDefault();run({information:'REQUEST_INFORMATION',decline:'DECLINE',cancel:'CANCEL'}[action],{reason})}}><label className="field"><span>{action==='information'?'What information is missing?':'Reason'}</span><textarea rows={3} value={reason} onChange={e=>setReason(e.target.value)} required minLength={3} maxLength={2000} disabled={busy}/></label><div className="action-row"><button type="submit" className="button primary" disabled={busy}>{action==='information'?'Record request':action==='decline'?'Confirm decline':'Confirm cancellation'}</button><button type="button" className="button secondary" onClick={()=>setAction(null)} disabled={busy}>Back</button></div></form>}
    {beforeAccepted && <div className="secondary-actions">{admin && item.status!=='allocated' && <button disabled={busy} onClick={()=>choose('information')}>Request information</button>}{(admin||actor.role==='clinic') && <button disabled={busy} onClick={()=>choose('cancel')}>Cancel referral</button>}</div>}
    </section>}
    {item.status==='cancelled' && <div className="info-box"><ClipboardCheck size={19}/><p>This referral was cancelled. Its existing history is retained.</p></div>}
    <section className="detail-section"><h3>Workflow notes <span className="count-pill">{item.notes.length}</span></h3>{item.notes.length ? <div className="notes-list">{item.notes.map(n=><div key={n.id}><p>{n.text}</p><span>{n.authorName || displayUser(snapshot,n.authorId)} · {dateLabel(n.createdAt)}</span></div>)}</div> : <p className="field-hint">No workflow notes have been added.</p>}{item.status!=='cancelled' && <form onSubmit={e=>{e.preventDefault();run('ADD_NOTE',{text:note})}}><label className="field"><span className="sr-only">Add a workflow note</span><textarea rows={3} placeholder="Add a fictional coordination note…" required minLength={1} maxLength={4000} value={note} onChange={e=>setNote(e.target.value)} disabled={busy}/></label><button className="button secondary small-button" type="submit" disabled={busy}><MessageSquareText size={16}/>Save note</button></form>}</section></>}</div><footer className="drawer-footer"><span>{busy?<LoaderCircle size={15} className="spin"/>:<Database size={15}/>} {busy?'Saving to database…':'Shared development record'}</span><button className="button secondary small-button" onClick={onClose} disabled={busy}>Close</button></footer></Dialog>
}

function ActivityList({ events, snapshot, onOpen }) {
  if(!events.length) return <div className="empty-state"><Activity size={30}/><h3>No recorded changes yet</h3><p>Successful workflow actions will appear here.</p></div>
  return <div className="event-list">{[...events].sort((a,b)=>a.timestamp.localeCompare(b.timestamp)).reverse().map(event=>{const record=snapshot.cases.find(c=>c.id===event.caseId);return <div className="event-item" key={event.id}><span className="event-icon"><Check size={14}/></span><div className="event-content"><div><strong>{ACTION_LABELS[event.action]||event.action}</strong><time dateTime={event.timestamp}>{dateLabel(event.timestamp)} · {timeLabel(event.timestamp)}</time></div><p>{event.actorName||displayUser(snapshot,event.actorId)}{record && <> <span>·</span> {onOpen?<button className="inline-link" onClick={()=>onOpen(record.id)}>{record.reference}</button>:record.reference}</>}</p>{event.details?.reason && <blockquote>{event.details.reason}</blockquote>}{event.details?.pharmacistId && <p>Allocated to {displayUser(snapshot,event.details.pharmacistId)}</p>}</div></div>})}</div>
}
function Network({ snapshot }) {
  if(!snapshot.pharmacists.length) return <section className="panel"><div className="empty-state"><Users size={33}/><h3>No pharmacists have been added yet</h3><p>Approved workspace members will appear here when their access is configured.</p></div></section>
  return <section className="network-grid">{snapshot.pharmacists.map(p=><article className="panel pharmacist-card" key={p.id}><div className="profile-top"><Avatar name={p.name}/><span className={`badge ${p.approvalStatus==='approved'?'teal':'amber'}`}>{p.approvalStatus==='approved'?'Approved':'Awaiting approval'}</span></div><h2>{p.name}</h2><p className="profile-role">Pharmacist · Workspace member</p><div className="profile-data"><div><span>Availability</span><strong>{p.availability || 'Not recorded'}</strong></div><div><span>Active referrals</span><strong>{snapshot.cases.filter(c=>c.assignedTo===p.id&&c.status!=='cancelled').length}</strong></div><div><span>Service postcodes</span><strong>{p.postcodes?.join(', ')||'Not recorded'}</strong></div></div></article>)}</section>
}
