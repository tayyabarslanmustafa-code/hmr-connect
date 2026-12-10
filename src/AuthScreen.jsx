import { useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, ChevronDown, ClipboardList, Eye, EyeOff, FileCheck2, FileText, FolderOpen, KeyRound, LoaderCircle, LockKeyhole, Mail, Plus, ShieldCheck } from 'lucide-react'
import { AuthFlowError, cooldownRemaining, EMAIL_COOLDOWN_MS, friendlyAuthError, validateAuthFields } from './auth-flow'
import './auth.css'

function AccountBrand() {
  return <div className="account-brand"><span className="account-brand-mark"><Plus size={27} strokeWidth={3}/><i/></span><span>pharmassist<small>YOUR HMR WORKSPACE</small></span></div>
}

function PasswordField({ id, label, value, onChange, onBlur, error, hint, disabled, autoComplete = 'new-password' }) {
  const [visible, setVisible] = useState(false)
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
  return <div className="account-field"><label htmlFor={id}>{label}</label><div className={`account-password ${error ? 'invalid' : ''}`}><input id={id} type={visible ? 'text' : 'password'} value={value} onChange={onChange} onBlur={onBlur} autoComplete={autoComplete} required disabled={disabled} aria-invalid={Boolean(error)} aria-describedby={describedBy}/><button type="button" onClick={() => setVisible(value => !value)} disabled={disabled} aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`} aria-pressed={visible}>{visible ? <EyeOff size={19}/> : <Eye size={19}/>}<span>{visible ? 'Hide' : 'Show'}</span></button></div>{hint && <p className="account-field-hint" id={`${id}-hint`}>{hint}</p>}{error && <p className="account-field-error" id={`${id}-error`}>{error}</p>}</div>
}

function AccountHelp() {
  return <details className="account-help"><summary><span>Which password do I use?</span><ChevronDown size={17}/></summary><div><p>Use the <strong>Pharmassist password you create here</strong>. If you are new, select Create account. If you have forgotten it, select Forgot password.</p><p>If this private development site first asks you to sign in with ChatGPT, that opens the site. Your separate Pharmassist email and password open your own document workspace.</p></div></details>
}

function EmailHelp() {
  return <details className="account-help"><summary><span>Did not get an email?</span><ChevronDown size={17}/></summary><div><p>Check your spam or junk folder and make sure the email address is correct. Use the most recent link if you requested more than one.</p><p>If nothing arrives after a few minutes, the workspace owner may need to enable email delivery for your address. A resend request does not guarantee delivery.</p></div></details>
}

/** authApi is an action facade. An isolated QA harness can inject it without real email requests. */
export default function AuthScreen({ authApi, initialError = null, initialView = 'signin', initialEmail = '', recoveryContext = null, onRecoveryComplete, onRecoveryCancel }) {
  const [view, setView] = useState(recoveryContext ? 'recovery' : initialView)
  const [name, setName] = useState(''), [email, setEmail] = useState(initialEmail), [password, setPassword] = useState(''), [confirmPassword, setConfirmPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState({}), [failure, setFailure] = useState(initialError ? friendlyAuthError(initialError, 'link') : null)
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(''), [emailRequested, setEmailRequested] = useState(false)
  const [cooldownUntil, setCooldownUntil] = useState(0), [now, setNow] = useState(Date.now)
  const life = useRef({ active: false, generation: 0 }), sequence = useRef(0), busyRef = useRef(false), formRef = useRef(null), headingRef = useRef(null)
  const recoveryRef = useRef(recoveryContext); recoveryRef.current = recoveryContext
  const cooldown = cooldownRemaining(cooldownUntil, now)
  const recovering = Boolean(recoveryContext)
  const currentView = recovering ? view === 'complete' ? 'complete' : 'recovery' : ['recovery', 'complete'].includes(view) ? initialView : view
  const values = { name, email, password, confirmPassword }

  useEffect(() => {
    life.current.active = true; life.current.generation += 1
    return () => { life.current.active = false; life.current.generation += 1; sequence.current += 1; busyRef.current = false }
  }, [])
  useEffect(() => {
    sequence.current += 1; busyRef.current = false
    setView(recoveryContext ? 'recovery' : initialView); setPassword(''); setConfirmPassword(''); setFieldErrors({}); setFailure(initialError ? friendlyAuthError(initialError, 'link') : null); setMessage(''); setBusy('')
  }, [recoveryContext?.key, recoveryContext?.userId, initialView])
  useEffect(() => { if (initialError) setFailure(friendlyAuthError(initialError, 'link')) }, [initialError])
  useEffect(() => {
    if (cooldownUntil <= Date.now()) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [cooldownUntil])

  function focusTitle() { requestAnimationFrame(() => { if (life.current.active) headingRef.current?.focus() }) }
  function moveTo(next, note = '', focusHeading = true) {
    if (busyRef.current || recovering) return
    sequence.current += 1
    setView(next); setFieldErrors({}); setFailure(null); setMessage(note); setPassword(''); setConfirmPassword('')
    if (focusHeading) focusTitle()
  }
  function setField(field, value) {
    ;({ name: setName, email: setEmail, password: setPassword, confirmPassword: setConfirmPassword })[field](value)
    if (fieldErrors[field]) setFieldErrors(previous => ({ ...previous, [field]: '' }))
  }
  function blurField(field) {
    const next = validateAuthFields(currentView, values)
    setFieldErrors(previous => ({ ...previous, [field]: next[field] || '' }))
  }
  function validate(viewToValidate) {
    const errors = validateAuthFields(viewToValidate, values)
    setFieldErrors(errors)
    if (!Object.keys(errors).length) return true
    requestAnimationFrame(() => { if (life.current.active) formRef.current?.querySelector('[aria-invalid="true"]')?.focus() })
    return false
  }
  function begin(action) {
    if (busyRef.current) return null
    busyRef.current = true; setBusy(action); setFailure(null); setMessage('')
    const token = { sequence: ++sequence.current, generation: life.current.generation }
    return () => life.current.active && sequence.current === token.sequence && life.current.generation === token.generation
  }
  function end(current) { if (current()) { busyRef.current = false; setBusy('') } }
  function startCooldown() { const started = Date.now(); setNow(started); setCooldownUntil(started + EMAIL_COOLDOWN_MS) }
  function showFailure(error, action) {
    const next = friendlyAuthError(error, action)
    setFailure(next)
    if (next.field) setFieldErrors(previous => ({ ...previous, [next.field]: next.message }))
  }
  async function submit(event) {
    event.preventDefault()
    if (busyRef.current || !validate(currentView)) return
    if (['signup', 'reset'].includes(currentView) && cooldownRemaining(cooldownUntil) > 0) return
    const action = currentView, current = begin(action)
    if (!current) return
    const enteredEmail = email.trim()
    if (['signup', 'reset'].includes(action)) startCooldown()
    try {
      if (action === 'signin') {
        const result = await authApi.signIn({ email: enteredEmail, password })
        if (result?.signedIn !== true) throw new AuthFlowError('Sign-in was not confirmed. Please try again.', { code: 'incomplete_response' })
        if (current()) { setPassword(''); setMessage('Signed in. Opening your HMR folders…') }
      } else if (action === 'signup') {
        const result = await authApi.signUp({ name: name.trim(), email: enteredEmail, password })
        if (!current()) return
        if (result?.signedIn !== true && result?.requiresConfirmation !== true) throw new AuthFlowError('Account setup was not confirmed. Check your inbox before trying again.', { code: 'incomplete_response' })
        setPassword(''); setEmail(enteredEmail)
        if (result.signedIn) setMessage('Your account is connected. Opening your HMR folders…')
        else { setEmailRequested(true); setView('confirm'); focusTitle() }
      } else if (action === 'reset') {
        const result = await authApi.requestPasswordReset(enteredEmail)
        if (result?.requested !== true) throw new AuthFlowError('The email request was not confirmed. Check your inbox before trying again.', { code: 'incomplete_response' })
        if (current()) { setEmail(enteredEmail); setEmailRequested(true); setView('reset-sent'); focusTitle() }
      } else if (action === 'recovery') {
        const context = recoveryRef.current
        const result = await authApi.updateRecoveryPassword(password, context)
        if (result?.updated !== true) throw new AuthFlowError('Your password change was not confirmed. Please try again.', { code: 'incomplete_response' })
        if (current() && context?.key === recoveryRef.current?.key && context?.userId === recoveryRef.current?.userId) { setPassword(''); setConfirmPassword(''); setView('complete'); focusTitle() }
      }
    } catch (error) { if (current()) showFailure(error, action) }
    finally { end(current) }
  }
  async function resend() {
    if (busyRef.current || cooldownRemaining(cooldownUntil) > 0 || !validate(currentView)) return
    const action = currentView === 'reset-sent' ? 'reset' : 'resend', current = begin(action)
    if (!current) return
    startCooldown()
    try {
      const result = action === 'reset' ? await authApi.requestPasswordReset(email.trim()) : await authApi.resendConfirmation(email.trim())
      if (result?.requested !== true) throw new AuthFlowError('The email request was not confirmed. Check your inbox before trying again.', { code: 'incomplete_response' })
      if (current()) { setEmailRequested(true); setMessage('Request accepted. If this address is eligible, check your inbox and use the most recent link.') }
    } catch (error) { if (current()) showFailure(error, action) }
    finally { end(current) }
  }
  async function leaveRecovery(destination) {
    const current = begin('signout')
    if (!current) return
    setPassword(''); setConfirmPassword('')
    try { const result = await onRecoveryCancel?.(destination); if (result?.error) throw result.error }
    catch (error) { if (current()) showFailure(error, 'signout') }
    finally { end(current) }
  }
  async function finishRecovery() {
    const current = begin('complete')
    if (!current) return
    try {
      const result = await onRecoveryComplete?.(recoveryRef.current)
      if (result === false || result?.error) throw result?.error || new AuthFlowError('Your reset session is no longer active. Please sign in again.', { code: 'recovery_required', linkExpired: true })
    } catch (error) { if (current()) showFailure(error, 'recovery') }
    finally { end(current) }
  }

  const emailScreen = ['confirm', 'reset-sent'].includes(currentView)
  const title = { signin: 'Welcome to Pharmassist', signup: 'Create your account', confirm: emailRequested ? 'Check your email' : 'Confirm your email', reset: 'Forgot your password?', 'reset-sent': 'Check your email', recovery: 'Choose a new password', complete: 'Your password is updated' }[currentView]
  const subtitle = { signin: 'Sign in to find your HMR folders and saved documents.', signup: 'Your own workspace for HMR documents, consent forms, referrals and reports.', reset: 'Enter your Pharmassist email to request a password reset link.', recovery: 'Create a new password for your Pharmassist account.', complete: 'You can now use your new password to sign in to Pharmassist.' }[currentView]
  const buttonLabel = { signin: 'Sign in', signup: 'Create account', reset: 'Send reset link', recovery: 'Save new password' }[currentView]
  const pendingLabel = { signin: 'Signing in…', signup: 'Creating account…', reset: 'Requesting link…', recovery: 'Saving password…', resend: 'Requesting link…', signout: 'Signing out…' }[busy]
  const emailInput = <div className="account-field"><label htmlFor="account-email">Email address</label><input id="account-email" type="email" value={email} onChange={event => setField('email', event.target.value)} onBlur={() => blurField('email')} autoComplete={currentView === 'signin' ? 'username' : 'email'} autoCapitalize="none" spellCheck={false} required maxLength={254} disabled={Boolean(busy)} placeholder="you@example.com" aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? 'account-email-error' : undefined}/>{fieldErrors.email && <p className="account-field-error" id="account-email-error">{fieldErrors.email}</p>}</div>

  return <main className="account-shell"><section className="account-story"><AccountBrand/><div className="account-story-body"><p className="account-kicker">MADE FOR YOUR HMR WORKFLOW</p><h1>Your HMR documents,<br/>all in one place.</h1><p>Give every review its own folder. Keep the documents you need together, ready when you are.</p><div className="account-document-types"><span><FileText size={20}/>HMR documents</span><span><ShieldCheck size={20}/>Consent forms</span><span><ClipboardList size={20}/>Referrals</span><span><FileCheck2 size={20}/>Reports</span></div><div className="account-start-steps"><span><i>1</i>Create an account</span><span><i>2</i>Confirm your email</span><span><i>3</i>Open your folders</span></div></div><p className="account-story-foot"><LockKeyhole size={15}/>Your personal document workspace</p></section><section className="account-form-side"><div className="account-card">
    {['signin', 'signup'].includes(currentView) && <div className="account-tabs" role="tablist" aria-label="Account access"><button role="tab" id="signin-tab" aria-selected={currentView === 'signin'} aria-controls="account-panel" tabIndex={currentView === 'signin' ? 0 : -1} disabled={Boolean(busy)} className={currentView === 'signin' ? 'active' : ''} onClick={() => moveTo('signin', '', false)} onKeyDown={event => { if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); moveTo('signup', '', false); document.getElementById('signup-tab')?.focus() } }}>Sign in</button><button role="tab" id="signup-tab" aria-selected={currentView === 'signup'} aria-controls="account-panel" tabIndex={currentView === 'signup' ? 0 : -1} disabled={Boolean(busy)} className={currentView === 'signup' ? 'active' : ''} onClick={() => moveTo('signup', '', false)} onKeyDown={event => { if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); moveTo('signin', '', false); document.getElementById('signin-tab')?.focus() } }}>Create account</button></div>}
    {currentView === 'reset' && <button className="account-back" type="button" disabled={Boolean(busy)} onClick={() => moveTo('signin')}>Back to sign in</button>}
    <div id="account-panel" role={['signin', 'signup'].includes(currentView) ? 'tabpanel' : undefined} aria-labelledby={['signin', 'signup'].includes(currentView) ? `${currentView}-tab` : 'account-title'}>
      <div className={`account-heading ${emailScreen || currentView === 'complete' ? 'centered' : ''}`}>{(emailScreen || currentView === 'complete' || currentView === 'recovery') && <span className={`account-state-icon ${currentView === 'complete' ? 'success' : ''}`}>{currentView === 'complete' ? <CheckCircle2 size={29}/> : currentView === 'recovery' ? <KeyRound size={27}/> : <Mail size={28}/>}</span>}{currentView === 'signup' && <p className="account-step-label">STEP 1 OF 2 · YOUR DETAILS</p>}{currentView === 'confirm' && <p className="account-step-label">STEP 2 OF 2 · CONFIRM EMAIL</p>}<h2 id="account-title" ref={headingRef} tabIndex={-1}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      {failure && <div className="account-alert error" role="alert"><AlertCircle size={20}/><div><p>{failure.message}</p>{failure.canConfirm && !recovering && <button type="button" disabled={Boolean(busy)} onClick={() => { setEmailRequested(false); moveTo('confirm') }}>Request a confirmation link</button>}{failure.linkExpired && !recovering && <div className="account-alert-actions"><button type="button" disabled={Boolean(busy)} onClick={() => moveTo('reset')}>Get a new reset link</button><button type="button" disabled={Boolean(busy)} onClick={() => { setEmailRequested(false); moveTo('confirm') }}>Confirm my email</button></div>}{failure.linkExpired && recovering && <button type="button" disabled={Boolean(busy)} onClick={() => leaveRecovery('reset')}>Request a new reset link</button>}</div></div>}
      {message && <div className="account-alert success" role="status"><CheckCircle2 size={20}/><p>{message}</p></div>}
      {emailScreen ? <div className="account-email-screen"><p>{currentView === 'reset-sent' ? 'If an account uses this address and email delivery is available, check your inbox for a password reset link.' : emailRequested ? 'If this address is eligible, check your inbox for a confirmation link. It may take a few minutes.' : 'Request a new confirmation link for the email address below.'}</p>{emailRequested && <div className="account-email-address"><Mail size={18}/><strong>{email}</strong></div>}{!emailRequested && <form ref={formRef} onSubmit={event => { event.preventDefault(); resend() }} noValidate>{emailInput}</form>}<ol className="account-email-steps"><li><span>1</span>Open the most recent email from Pharmassist.</li><li><span>2</span>{currentView === 'reset-sent' ? 'Follow the link to choose your new password.' : 'Select the confirmation link to activate your email.'}</li></ol><button type="button" className="account-button primary" disabled={Boolean(busy)} onClick={() => moveTo('signin', currentView === 'confirm' ? 'Use your Pharmassist email and password to sign in after confirming your email.' : '')}>{currentView === 'confirm' ? 'Continue to sign in' : 'Back to sign in'}</button><button type="button" className="account-button secondary" onClick={resend} disabled={Boolean(busy) || cooldown > 0}>{busy ? <LoaderCircle className="spin" size={18}/> : <Mail size={18}/>} {busy ? pendingLabel : cooldown > 0 ? `Request another link in ${cooldown}s` : currentView === 'confirm' ? 'Resend confirmation link' : 'Send another reset link'}</button><button type="button" className="account-inline-button account-change-email" disabled={Boolean(busy)} onClick={() => moveTo(currentView === 'confirm' ? 'signup' : 'reset', 'Check your email address below before submitting again.')}>Change email address</button><EmailHelp/>{currentView === 'confirm' && <p className="account-existing-help">Already confirmed this address? Sign in with the password you created. You can reset it if needed.</p>}</div>
      : currentView === 'complete' ? <div className="account-complete"><button className="account-button primary" type="button" disabled={Boolean(busy)} onClick={finishRecovery}><FolderOpen size={19}/>{busy === 'complete' ? 'Opening folders…' : 'Open my HMR folders'}</button><button className="account-inline-button" type="button" disabled={Boolean(busy)} onClick={() => leaveRecovery('signin')}>{busy ? 'Signing out…' : 'Sign out'}</button></div>
      : <form ref={formRef} onSubmit={submit} noValidate aria-busy={Boolean(busy)}>
        {currentView === 'signup' && <div className="account-field"><label htmlFor="account-name">Your name</label><input id="account-name" value={name} onChange={event => setField('name', event.target.value)} onBlur={() => blurField('name')} autoComplete="name" required minLength={2} maxLength={120} disabled={Boolean(busy)} placeholder="First and last name" aria-invalid={Boolean(fieldErrors.name)} aria-describedby={fieldErrors.name ? 'account-name-error' : undefined}/>{fieldErrors.name && <p className="account-field-error" id="account-name-error">{fieldErrors.name}</p>}</div>}
        {currentView !== 'recovery' ? emailInput : recoveryContext?.email && <p className="account-recovery-email"><Mail size={17}/>{recoveryContext.email}</p>}
        {['signin', 'signup', 'recovery'].includes(currentView) && <PasswordField key={`${currentView}-password`} id="account-password" label={currentView === 'recovery' ? 'New password' : 'Password'} value={password} onChange={event => setField('password', event.target.value)} onBlur={() => blurField('password')} error={fieldErrors.password} hint={currentView === 'signin' ? undefined : 'Create a Pharmassist password with at least 8 characters.'} disabled={Boolean(busy)} autoComplete={currentView === 'signin' ? 'current-password' : 'new-password'}/>}
        {currentView === 'recovery' && <PasswordField id="account-confirm-password" label="Confirm new password" value={confirmPassword} onChange={event => setField('confirmPassword', event.target.value)} onBlur={() => blurField('confirmPassword')} error={fieldErrors.confirmPassword} disabled={Boolean(busy)}/>}
        {currentView === 'signin' && <button className="account-inline-button account-forgot" type="button" disabled={Boolean(busy)} onClick={() => moveTo('reset')}>Forgot password?</button>}
        <button className="account-button primary" type="submit" disabled={Boolean(busy) || ['signup', 'reset'].includes(currentView) && cooldown > 0}>{busy && <LoaderCircle className="spin" size={18}/>} {busy ? pendingLabel : ['signup', 'reset'].includes(currentView) && cooldown > 0 ? `Try again in ${cooldown}s` : buttonLabel}</button>
        {currentView === 'signup' && <p className="account-submit-hint"><Mail size={16}/>Next, confirm your email to open your folders.</p>}
        {currentView === 'recovery' && <button className="account-inline-button account-cancel" type="button" disabled={Boolean(busy)} onClick={() => leaveRecovery('signin')}>Cancel and sign out</button>}
      </form>}
      {['signin', 'signup', 'reset'].includes(currentView) && <AccountHelp/>}
      <p className="account-development-note"><ShieldCheck size={17}/><span><strong>Development workspace.</strong> Use fictional TEST folders and sample documents only. Accounts do not imply verified professional credentials.</span></p>
    </div>
  </div></section></main>
}
