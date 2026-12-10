import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkspaceApi, requiresWorkspaceClear, validateWorkspace, WorkspaceError } from '../src/api.js'

const snapshot = (role = 'pending') => ({ actor: { id: 'user-a', role }, clinics: [], users: [], pharmacists: [], cases: [], audit: [] })

test('a workspace response for a different authenticated identity is rejected', () => {
  assert.throws(() => validateWorkspace(snapshot(), 'user-b'), error => error.code === 'IDENTITY_MISMATCH')
})

test('pending accounts cannot render a response that includes referral or directory records', () => {
  const response = snapshot()
  response.clinics.push({ id: 'private-clinic' })
  assert.throws(() => validateWorkspace(response, 'user-a'), error => error.code === 'INVALID_ACCESS_RESPONSE')
})

test('an empty approved workspace is valid and is not filled with local demonstration data', () => {
  const response = snapshot('admin')
  assert.equal(validateWorkspace(response, 'user-a'), response)
  assert.equal(response.cases.length, 0)
})

test('invitation acceptance passes no caller-selected identity or role', async () => {
  const calls = []
  const api = createWorkspaceApi({ rpc: async (...args) => { calls.push(args); return { data: false, error: null, status: 200 } } })
  assert.equal(await api.acceptInvitation(), false)
  assert.deepEqual(calls, [['pharmassist_accept_invitation']])
})

test('mutations preserve server version and idempotency request identity', async () => {
  const calls = []
  const api = createWorkspaceApi({ rpc: async (...args) => { calls.push(args); return { data: { caseId: 'case-a', version: 4 }, error: null, status: 200 } } })
  const result = await api.command({ type: 'ASSIGN', caseId: 'case-a', expectedVersion: 3, payload: { pharmacistId: 'pharmacist-a' }, requestId: 'request-a', actorId: 'untrusted' })
  assert.deepEqual(calls[0], ['pharmassist_command', { command_type: 'ASSIGN', case_id: 'case-a', expected_version: 3, payload: { pharmacistId: 'pharmacist-a' }, request_id: 'request-a' }])
  assert.deepEqual(result, { caseId: 'case-a', version: 4 })
})

test('a lost mutation response is reported as uncertain rather than a confirmed failure or success', async () => {
  const api = createWorkspaceApi({ rpc: async () => { throw new TypeError('Failed to fetch') } })
  await assert.rejects(() => api.command({ type: 'ACCEPT', caseId: 'case-a', expectedVersion: 2, requestId: 'request-a' }), error => error.outcomeUnknown === true)
})

test('a database authorization rejection is not treated as an uncertain transport result', async () => {
  const api = createWorkspaceApi({ rpc: async () => ({ error: { message: 'Not permitted', code: '42501' }, status: 403 }) })
  await assert.rejects(() => api.command({ type: 'ACCEPT', caseId: 'case-a', expectedVersion: 2, requestId: 'request-a' }), error => error.code === '42501' && error.outcomeUnknown === false)
})

test('an incomplete success response never confirms a mutation to the user', async () => {
  const api = createWorkspaceApi({ rpc: async () => ({ data: { ok: true }, error: null, status: 200 }) })
  await assert.rejects(() => api.command({ type: 'ACCEPT', caseId: 'case-a', expectedVersion: 2, requestId: 'request-a' }), error => error.code === 'INVALID_MUTATION_RESPONSE' && error.outcomeUnknown === true)
})

test('access rejection clears cached workspace records while a temporary network failure does not', () => {
  assert.equal(requiresWorkspaceClear(new WorkspaceError('Permission revoked', { code: '42501', httpStatus: 403 })), true)
  assert.equal(requiresWorkspaceClear(new WorkspaceError('Token expired', { httpStatus: 401 })), true)
  assert.equal(requiresWorkspaceClear(new WorkspaceError('Network unavailable', { code: 'CONNECTION_ERROR' })), false)
})
