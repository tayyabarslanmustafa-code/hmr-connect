import test from 'node:test'
import assert from 'node:assert/strict'
import { AUTH_REDIRECT_URL, AuthFlowError, cooldownRemaining, createAuthActions, createAuthEventBridge, createPasswordUpdateTransport, EMAIL_COOLDOWN_MS, friendlyAuthError, validateAuthFields } from '../src/auth-flow.js'

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
const session = (userId = 'user-a', sessionId = 'session-a', extra = {}) => ({ user: { id: userId, email: `${userId}@example.test` }, access_token: `header.${Buffer.from(JSON.stringify({ session_id: sessionId, ...extra })).toString('base64url')}.signature` })
function fakeAuth({ initialSession = null, initializeError = null, sessionRead } = {}) {
  let current = initialSession
  const listeners = new Set()
  return {
    onAuthStateChange(callback) { listeners.add(callback); return { data: { subscription: { unsubscribe: () => listeners.delete(callback) } } } },
    initialize: async () => ({ error: initializeError }),
    getSession: sessionRead || (async () => ({ data: { session: current }, error: null })),
    emit(event, value) { current = value; for (const listener of listeners) assert.equal(listener(event, value), undefined, 'native auth callbacks stay synchronous') },
    get listeners() { return listeners.size },
  }
}

test('recovery emitted before React subscribes survives unsubscribe/remount without a URL flag', async () => {
  const auth = fakeAuth(), bridge = createAuthEventBridge(auth)
  auth.emit('PASSWORD_RECOVERY', session())
  const recovery = bridge.getSnapshot().recovery
  const unsubscribe = bridge.subscribe(() => {}); unsubscribe()
  const second = bridge.subscribe(() => {})
  await bridge.initialized
  assert.equal(bridge.isRecoveryCurrent(recovery), true)
  assert.equal(bridge.getSnapshot().ready, true)
  assert.equal(auth.listeners, 1)
  assert.deepEqual(Object.keys(recovery).sort(), ['email', 'key', 'userId'])
  second(); bridge.dispose()
})

test('an ordinary restored session cannot establish password recovery authority', async () => {
  const auth = fakeAuth({ initialSession: session('user-a', 'session-a', { amr: ['recovery'] }) }), bridge = createAuthEventBridge(auth)
  await bridge.initialized
  assert.equal(bridge.getSnapshot().recovery, null)
  assert.equal(bridge.isRecoveryCurrent({ key: 1, userId: 'user-a' }), false)
  assert.equal(bridge.captureRecovery({ key: 1, userId: 'user-a' }), null)
  bridge.dispose()
})

test('same-session refresh, initial and user-updated events preserve trusted recovery', async () => {
  const auth = fakeAuth(), bridge = createAuthEventBridge(auth)
  auth.emit('PASSWORD_RECOVERY', session())
  const recovery = bridge.getSnapshot().recovery
  for (const event of ['INITIAL_SESSION', 'TOKEN_REFRESHED', 'USER_UPDATED', 'SIGNED_IN']) {
    auth.emit(event, session('user-a', 'session-a', { refreshed: event }))
    assert.equal(bridge.isRecoveryCurrent(recovery), true, event)
  }
  await bridge.initialized
  assert.equal(bridge.isRecoveryCurrent(recovery), true)
  bridge.dispose()
})

test('signout, a different user or a different login session invalidate recovery authority', async () => {
  for (const [event, value] of [['SIGNED_OUT', null], ['SIGNED_IN', session('user-b', 'session-b')], ['SIGNED_IN', session('user-a', 'another-session')]]) {
    const auth = fakeAuth(), bridge = createAuthEventBridge(auth)
    auth.emit('PASSWORD_RECOVERY', session())
    const recovery = bridge.getSnapshot().recovery
    auth.emit(event, value)
    assert.equal(bridge.isRecoveryCurrent(recovery), false)
    assert.equal(bridge.captureRecovery(recovery), null)
    await bridge.initialized; bridge.dispose()
  }
})

test('a delayed initial-session read cannot overwrite a newer recovery identity', async () => {
  const pending = deferred(), started = deferred()
  const auth = fakeAuth({ sessionRead: () => { started.resolve(); return pending.promise } }), bridge = createAuthEventBridge(auth)
  await started.promise
  auth.emit('PASSWORD_RECOVERY', session('user-b', 'session-b'))
  pending.resolve({ data: { session: session() }, error: null })
  await bridge.initialized
  assert.equal(bridge.getSnapshot().session.user.id, 'user-b')
  assert.equal(bridge.getSnapshot().recovery.userId, 'user-b')
  bridge.dispose()
})

test('invalid email-link errors from initialize are readable but never grant recovery', async () => {
  const auth = fakeAuth({ initializeError: { code: 'otp_expired', message: 'callback included secret-token-value' } }), bridge = createAuthEventBridge(auth)
  await bridge.initialized
  assert.equal(bridge.getSnapshot().ready, true)
  assert.equal(bridge.getSnapshot().recovery, null)
  assert.equal(bridge.getSnapshot().error.linkExpired, true)
  assert.equal(bridge.getSnapshot().error.message.includes('secret-token'), false)
  bridge.dispose()
})

test('signup uses only display-name metadata and the existing approved root redirect', async () => {
  const calls = []
  const actions = createAuthActions({ signUp: async value => { calls.push(value); return { data: { user: { id: 'user-a' }, session: null }, error: null } } })
  const result = await actions.signUp({ name: ' Test Pharmacist ', email: ' test@example.test ', password: 'example-passphrase', role: 'admin' })
  assert.deepEqual(calls, [{ email: 'test@example.test', password: 'example-passphrase', options: { data: { display_name: 'Test Pharmacist' }, emailRedirectTo: AUTH_REDIRECT_URL } }])
  assert.deepEqual(result, { signedIn: false, requiresConfirmation: true })
})

test('confirmation resend and reset use their separate supported operations with no account lookup', async () => {
  const calls = []
  const actions = createAuthActions({
    resend: async value => { calls.push(['resend', value]); return { data: {}, error: null } },
    resetPasswordForEmail: async (...args) => { calls.push(['reset', ...args]); return { data: {}, error: null } },
  })
  assert.deepEqual(await actions.resendConfirmation(' test@example.test '), { requested: true })
  assert.deepEqual(await actions.requestPasswordReset(' test@example.test '), { requested: true })
  assert.deepEqual(calls, [['resend', { type: 'signup', email: 'test@example.test', options: { emailRedirectTo: AUTH_REDIRECT_URL } }], ['reset', 'test@example.test', { redirectTo: AUTH_REDIRECT_URL }]])
})

test('incomplete responses and rejected email requests cannot become accepted requests', async () => {
  for (const result of [undefined, {}, { data: undefined, error: null }, { data: null, error: null }]) {
    const actions = createAuthActions({ resetPasswordForEmail: async () => result })
    await assert.rejects(() => actions.requestPasswordReset('test@example.test'), error => error.code === 'incomplete_response')
  }
  const actions = createAuthActions({ resend: async () => ({ data: null, error: { code: 'over_email_send_rate_limit', status: 429 } }) })
  await assert.rejects(() => actions.resendConfirmation('test@example.test'), error => error.code === 'rate_limited')
})

test('the UI cooldown is bounded and never turns into a delivery or quota guarantee', () => {
  assert.equal(EMAIL_COOLDOWN_MS, 60000)
  assert.equal(cooldownRemaining(1000 + EMAIL_COOLDOWN_MS, 1000), 60)
  assert.equal(cooldownRemaining(61000, 60500), 1)
  assert.equal(cooldownRemaining(61000, 62000), 0)
  assert.match(friendlyAuthError({ status: 429 }, 'reset').message, /may take longer/)
})

test('validation helps new accounts without rejecting an existing shorter sign-in password', () => {
  assert.deepEqual(validateAuthFields('signin', { email: 'a@example.test', password: 'short' }), {})
  const errors = validateAuthFields('signup', { name: ' ', email: 'invalid', password: 'short' })
  assert.deepEqual(Object.keys(errors).sort(), ['email', 'name', 'password'])
  assert.equal(validateAuthFields('recovery', { password: 'long-enough', confirmPassword: 'different' }).confirmPassword, 'The two passwords do not match.')
})

test('friendly errors do not repeat provider secrets or confirm account existence', () => {
  const unknown = friendlyAuthError({ message: 'secret-password https://example.test/#access_token=secret' })
  assert.equal(unknown.message.includes('secret'), false)
  assert.equal(friendlyAuthError({ code: 'user_not_found' }).message, friendlyAuthError({ code: 'invalid_credentials' }).message)
  assert.match(friendlyAuthError({ code: 'user_already_exists' }, 'signup').message, /^If you already/)
  assert.equal(friendlyAuthError({ code: 'email_not_confirmed' }).canConfirm, true)
  assert.match(friendlyAuthError(new TypeError('Failed to fetch'), 'reset').message, /could not confirm/)
})

test('a forged or expired recovery context never starts a password write', async () => {
  const auth = fakeAuth({ initialSession: session() }), bridge = createAuthEventBridge(auth)
  await bridge.initialized
  const actions = createAuthActions(auth, { recoveryBridge: bridge, updatePassword: async () => assert.fail('must not write') })
  await assert.rejects(() => actions.updateRecoveryPassword('new-passphrase', { key: 1, userId: 'user-a' }), error => error.code === 'recovery_required')
  bridge.dispose()
})

test('a confirmed password update uses the recovery bearer and retains the success screen until completion', async () => {
  const auth = fakeAuth(), bridge = createAuthEventBridge(auth)
  auth.emit('PASSWORD_RECOVERY', session())
  await bridge.initialized
  const context = bridge.getSnapshot().recovery
  const writes = []
  const actions = createAuthActions(auth, { recoveryBridge: bridge, updatePassword: async request => { writes.push(request); auth.emit('USER_UPDATED', session()); return { data: { user: { id: 'user-a' } }, error: null } } })
  assert.deepEqual(await actions.updateRecoveryPassword('new-passphrase', context), { updated: true })
  assert.equal(writes[0].accessToken, session().access_token)
  assert.equal(bridge.isRecoveryCurrent(context), true)
  assert.equal(bridge.completeRecovery(context), true)
  assert.equal(bridge.getSnapshot().recovery, null)
  bridge.dispose()
})

test('a replacement account can never supply the token for an in-flight recovery password write', async () => {
  const auth = fakeAuth(), bridge = createAuthEventBridge(auth), pending = deferred(), captured = []
  auth.getUser = () => assert.fail('shared getUser must not be used')
  auth.updateUser = () => assert.fail('shared updateUser must not be used')
  auth.emit('PASSWORD_RECOVERY', session())
  await bridge.initialized
  const context = bridge.getSnapshot().recovery
  const transport = createPasswordUpdateTransport({ supabaseUrl: 'https://project.example.test', publishableKey: 'public-test-key', fetcher: (url, options) => { captured.push({ url, options }); return pending.promise } })
  const actions = createAuthActions(auth, { recoveryBridge: bridge, updatePassword: transport })
  const updating = actions.updateRecoveryPassword('new-passphrase', context)
  auth.emit('SIGNED_IN', session('user-b', 'session-b'))
  pending.resolve({ ok: true, status: 200, json: async () => ({ id: 'user-a' }) })
  await assert.rejects(() => updating, error => error.code === 'recovery_required')
  assert.equal(captured.length, 1)
  assert.equal(captured[0].url, 'https://project.example.test/auth/v1/user')
  assert.equal(captured[0].options.headers.Authorization, `Bearer ${session().access_token}`)
  assert.notEqual(captured[0].options.headers.Authorization, `Bearer ${session('user-b', 'session-b').access_token}`)
  assert.equal(captured[0].options.method, 'PUT')
  assert.equal(captured[0].options.headers['X-Supabase-Api-Version'], '2024-01-01')
  assert.deepEqual(JSON.parse(captured[0].options.body), { password: 'new-passphrase' })
  assert.equal(bridge.getSnapshot().session.user.id, 'user-b')
  bridge.dispose()
})

test('a mismatched returned user or absent response cannot confirm the password change', async () => {
  const auth = fakeAuth(), bridge = createAuthEventBridge(auth)
  auth.emit('PASSWORD_RECOVERY', session()); await bridge.initialized
  for (const data of [{ user: { id: 'user-b' } }, {}]) {
    const actions = createAuthActions(auth, { recoveryBridge: bridge, updatePassword: async () => ({ data, error: null }) })
    await assert.rejects(() => actions.updateRecoveryPassword('new-passphrase', bridge.getSnapshot().recovery), error => error.code === 'incomplete_response')
  }
  bridge.dispose()
})

test('stateless update failures preserve shared sessions and discard sensitive response text', async () => {
  const transport = createPasswordUpdateTransport({ supabaseUrl: 'https://project.example.test/', publishableKey: 'public-test-key', fetcher: async () => ({ ok: false, status: 401, json: async () => ({ code: 'bad_jwt', message: 'secret access token should never be shown' }) }) })
  const result = await transport({ accessToken: 'synthetic-token', password: 'new-passphrase' })
  assert.deepEqual(result.error, { code: 'bad_jwt', status: 401 })
  assert.equal(friendlyAuthError(result.error, 'recovery').linkExpired, true)
  assert.equal(JSON.stringify(result).includes('secret'), false)
})

test('numeric provider error codes do not hide the actionable string error_code', async () => {
  const transport = createPasswordUpdateTransport({ supabaseUrl: 'https://project.example.test', publishableKey: 'public-test-key', fetcher: async () => ({ ok: false, status: 422, json: async () => ({ code: 422, error_code: 'same_password' }) }) })
  const result = await transport({ accessToken: 'synthetic-token', password: 'new-passphrase' })
  assert.equal(friendlyAuthError(result.error, 'recovery').code, 'same_password')
})
