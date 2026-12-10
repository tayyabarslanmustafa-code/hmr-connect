/** Account UI helpers. Recovery authority is created only by Supabase auth events. */
export const AUTH_REDIRECT_URL = 'https://pharmassist-workflow.tayyabarslanmustafa.chatgpt.site/'
export const EMAIL_COOLDOWN_MS = 60_000

export class AuthFlowError extends Error {
  constructor(message, { code = 'auth_error', field = null, canConfirm = false, linkExpired = false } = {}) {
    super(message)
    this.name = 'AuthFlowError'; this.code = code; this.field = field; this.canConfirm = canConfirm; this.linkExpired = linkExpired
  }
}

/** Never echo a provider error, callback URL, token or password into the interface. */
export function friendlyAuthError(error, action = 'signin') {
  if (error instanceof AuthFlowError) return error
  const code = String(error?.code || '')
  const status = Number(error?.status || 0)
  if (code === 'invalid_credentials' || code === 'user_not_found') return new AuthFlowError('That email and password combination did not work. Check both, or reset your password.', { code: 'invalid_credentials' })
  if (code === 'email_not_confirmed') return new AuthFlowError('Check your inbox for a confirmation link before signing in. You can request another link below.', { code, canConfirm: true })
  if (['user_already_exists', 'email_exists', 'identity_already_exists'].includes(code)) return new AuthFlowError('If you already have an account, sign in or reset your password. Otherwise, check your inbox for a confirmation link.', { code: 'account_help' })
  if (code === 'email_address_invalid' || code === 'validation_failed' && /email/i.test(error?.message || '')) return new AuthFlowError('Enter a valid email address, such as name@example.com.', { code, field: 'email' })
  if (code === 'email_address_not_authorized') return new AuthFlowError('Email delivery is not enabled for this address yet. Ask the workspace owner for help, or sign in if your account is already confirmed.', { code })
  if (status === 429 || ['over_email_send_rate_limit', 'over_request_rate_limit', 'over_sms_send_rate_limit'].includes(code)) return new AuthFlowError('There have been too many requests. Wait a little before trying again. Email limits may take longer to reset.', { code: 'rate_limited' })
  if (code === 'weak_password') return new AuthFlowError('Choose a stronger password with at least 8 characters. A longer, uncommon passphrase is a good option.', { code, field: 'password' })
  if (code === 'same_password') return new AuthFlowError('Choose a different password from your current one.', { code, field: 'password' })
  if (['otp_expired', 'flow_state_expired', 'flow_state_not_found', 'bad_code_verifier', 'session_not_found', 'refresh_token_not_found', 'refresh_token_already_used', 'reauthentication_needed', 'reauthentication_not_valid', 'bad_jwt'].includes(code) || action === 'recovery' && [401, 403].includes(status)) return new AuthFlowError('This link has expired or is no longer active. Request a new email link and open the most recent one.', { code: 'link_expired', linkExpired: true })
  if (code === 'signup_disabled' || code === 'email_provider_disabled') return new AuthFlowError('New account registration is not available right now. Ask the workspace owner for help.', { code })
  const network = error?.name === 'AuthRetryableFetchError' || error instanceof TypeError || /fetch|network|offline|timeout/i.test(error?.message || '')
  if (network) {
    const message = action === 'recovery'
      ? 'We could not confirm the password change. Check your connection. You can try signing in with the new password, or request another reset link.'
      : ['signup', 'resend', 'reset'].includes(action)
        ? 'We could not confirm your request. Check your connection and inbox before trying again.'
        : 'We could not connect. Check your internet connection and try again.'
    return new AuthFlowError(message, { code: 'connection_error' })
  }
  if (action === 'link') return new AuthFlowError('This email link could not be opened. It may have expired or already been used. Request a new link below.', { code: 'link_expired', linkExpired: true })
  return new AuthFlowError(action === 'recovery' ? 'Your password change could not be confirmed. Please try again, or request a new reset link.' : 'We could not complete that request. Please try again in a moment.', { code: code || 'auth_error' })
}

export function validateAuthFields(view, values) {
  const errors = {}
  if (view !== 'recovery') {
    const email = String(values.email || '').trim()
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Enter your email address, such as name@example.com.'
  }
  if (view === 'signup') {
    const name = String(values.name || '').trim()
    if (name.length < 2 || name.length > 120) errors.name = 'Enter your name using 2–120 characters.'
  }
  if (['signin', 'signup', 'recovery'].includes(view)) {
    if (!values.password) errors.password = view === 'signin' ? 'Enter your Pharmassist password.' : 'Choose a password for your Pharmassist account.'
    else if (view !== 'signin' && values.password.length < 8) errors.password = 'Use at least 8 characters for your password.'
  }
  if (view === 'recovery' && values.password !== values.confirmPassword) errors.confirmPassword = 'The two passwords do not match.'
  return errors
}

export function cooldownRemaining(until, now = Date.now()) { return Math.max(0, Math.ceil((until - now) / 1000)) }

function sessionBinding(session) {
  const token = session?.access_token
  if (typeof token !== 'string' || !token) return null
  try {
    const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const claims = JSON.parse(atob(encoded))
    if (typeof claims.session_id === 'string' && claims.session_id) return `session:${claims.session_id}`
  } catch {}
  // The fallback stays private to this bridge; it is never placed in UI state.
  return token
}

/** Subscribe immediately after createClient, before React or lazy styles can mount. */
export function createAuthEventBridge(auth) {
  let snapshot = { session: null, ready: false, recovery: null, error: null }
  let active = true, revision = 0, recoveryNumber = 0, binding = null
  const listeners = new Set()
  const notify = () => { for (const listener of listeners) listener(snapshot) }
  const receive = (event, nextSession) => {
    if (!active) return
    revision += 1
    const session = nextSession?.user?.id ? nextSession : null
    const nextBinding = sessionBinding(session)
    let recovery = snapshot.recovery
    if (event === 'PASSWORD_RECOVERY' && session && nextBinding) {
      recovery = { key: ++recoveryNumber, userId: session.user.id, email: session.user.email || '' }
      binding = nextBinding
    } else if (!session || event === 'SIGNED_OUT' || recovery && (session.user.id !== recovery.userId || nextBinding !== binding)) {
      recovery = null; binding = null
    }
    snapshot = { ...snapshot, session, recovery, ready: snapshot.ready || event === 'PASSWORD_RECOVERY', error: session ? null : snapshot.error }
    notify()
  }
  // Synchronous only: SDK calls made inside an auth callback can deadlock its lock.
  const { data: { subscription } } = auth.onAuthStateChange(receive)
  const initialized = (async () => {
    try {
      const initialization = typeof auth.initialize === 'function' ? await auth.initialize() : { error: null }
      const beforeRead = revision
      const result = await auth.getSession()
      // The pinned SDK schedules PASSWORD_RECOVERY after URL initialization.
      await new Promise(resolve => setTimeout(resolve, 0))
      if (!active) return
      if (beforeRead === revision) receive('INITIAL_SESSION', result.data?.session || null)
      const error = initialization?.error || result.error
      snapshot = { ...snapshot, ready: true, error: error ? friendlyAuthError(error, 'link') : snapshot.error }
      notify()
    } catch (error) {
      if (!active) return
      snapshot = { ...snapshot, ready: true, error: friendlyAuthError(error, 'link') }
      notify()
    }
  })()
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    isRecoveryCurrent(context) { return Boolean(context && snapshot.recovery?.key === context.key && snapshot.recovery.userId === context.userId && snapshot.session?.user?.id === context.userId && binding === sessionBinding(snapshot.session)) },
    captureRecovery(context) {
      if (!this.isRecoveryCurrent(context)) return null
      return { accessToken: snapshot.session.access_token, userId: snapshot.session.user.id }
    },
    completeRecovery(context) {
      if (!this.isRecoveryCurrent(context)) return false
      snapshot = { ...snapshot, recovery: null }; binding = null; notify(); return true
    },
    initialized,
    dispose() { active = false; subscription.unsubscribe(); listeners.clear(); snapshot = { session: null, ready: false, recovery: null, error: null }; binding = null },
  }
}

/** The write always uses the captured recovery bearer, never a later shared session. */
export function createPasswordUpdateTransport({ supabaseUrl, publishableKey, fetcher = globalThis.fetch }) {
  return async ({ accessToken, password }) => {
    const response = await fetcher(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/user`, {
      method: 'PUT',
      headers: { apikey: publishableKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', 'X-Supabase-Api-Version': '2024-01-01' },
      body: JSON.stringify({ password }),
    })
    let body
    try { body = await response.json() } catch { body = null }
    if (!response.ok) return { data: null, error: { code: typeof body?.code === 'string' ? body.code : typeof body?.error_code === 'string' ? body.error_code : 'auth_error', status: response.status } }
    if (typeof body?.id !== 'string' || !body.id) return { data: null, error: new AuthFlowError('The password change was not confirmed. Please check your account before trying again.', { code: 'incomplete_response' }) }
    // Return only the identity needed for confirmation, not account metadata.
    return { data: { user: { id: body.id } }, error: null }
  }
}

/** An injectable action facade keeps UI previews independent of the real auth client. */
export function createAuthActions(auth, { recoveryBridge, updatePassword, redirectTo = AUTH_REDIRECT_URL } = {}) {
  async function request(action, operation) {
    let result
    try { result = await operation() } catch (error) { throw friendlyAuthError(error, action) }
    if (result?.error) throw friendlyAuthError(result.error, action)
    if (!result || typeof result !== 'object' || result.error !== null || !result.data || typeof result.data !== 'object') throw new AuthFlowError('The request was not confirmed. Please try again.', { code: 'incomplete_response' })
    return result.data
  }
  const requireRecovery = context => {
    if (!recoveryBridge?.isRecoveryCurrent(context)) throw new AuthFlowError('Your reset session is no longer active. Request a new reset link.', { code: 'recovery_required', linkExpired: true })
  }
  return {
    async signIn({ email, password }) {
      const data = await request('signin', () => auth.signInWithPassword({ email: email.trim(), password }))
      if (!data?.session?.user?.id) throw new AuthFlowError('Sign-in was not confirmed. Please try again.', { code: 'incomplete_response' })
      return { signedIn: true }
    },
    async signUp({ name, email, password }) {
      const data = await request('signup', () => auth.signUp({ email: email.trim(), password, options: { data: { display_name: name.trim() }, emailRedirectTo: redirectTo } }))
      if (!data?.user?.id && !data?.session?.user?.id) throw new AuthFlowError('Account setup was not confirmed. Check your inbox before trying again.', { code: 'incomplete_response' })
      return { signedIn: Boolean(data.session?.user?.id), requiresConfirmation: !data.session }
    },
    async resendConfirmation(email) {
      await request('resend', () => auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: redirectTo } }))
      return { requested: true }
    },
    async requestPasswordReset(email) {
      await request('reset', () => auth.resetPasswordForEmail(email.trim(), { redirectTo }))
      return { requested: true }
    },
    async updateRecoveryPassword(password, context) {
      requireRecovery(context)
      const grant = recoveryBridge.captureRecovery(context)
      if (!grant?.accessToken || grant.userId !== context.userId || typeof updatePassword !== 'function') throw new AuthFlowError('Your reset session could not be confirmed. Request a new reset link.', { code: 'recovery_required', linkExpired: true })
      const data = await request('recovery', () => updatePassword({ accessToken: grant.accessToken, password }))
      requireRecovery(context)
      if (data?.user?.id !== context.userId) throw new AuthFlowError('The password change was not confirmed for this account. Request a new reset link.', { code: 'incomplete_response' })
      return { updated: true }
    },
  }
}
