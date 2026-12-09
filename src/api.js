/** Database adapter. It never reads or writes the browser demonstration store. */
export const CONNECTED_STATUSES = Object.freeze([
  'received', 'needs_information', 'ready_to_assign', 'allocated',
  'accepted', 'in_progress', 'cancelled',
])
const ACTIONS = new Set([
  'CREATE_REFERRAL', 'REQUEST_INFORMATION', 'MARK_READY', 'ASSIGN',
  'ACCEPT', 'DECLINE', 'START_REVIEW', 'CANCEL', 'ADD_NOTE',
])

export class WorkspaceError extends Error {
  constructor(message, { code = 'WORKSPACE_ERROR', outcomeUnknown = false, httpStatus = null } = {}) {
    super(message)
    this.name = 'WorkspaceError'
    this.code = code
    this.outcomeUnknown = outcomeUnknown
    this.httpStatus = httpStatus
  }
}

function rpcError(error, status, mutation = false) {
  const transport = status === 0 || !status || /fetch|network|timeout|abort/i.test(error?.message || '')
  return new WorkspaceError(
    mutation && transport
      ? 'The connection ended before the database confirmed this change. Refresh to check the record, or retry the same action. Do not create a second referral.'
      : error?.message || 'The database request could not be completed.',
    { code: error?.code || 'CONNECTION_ERROR', outcomeUnknown: mutation && transport, httpStatus: status || null },
  )
}

export function requiresWorkspaceClear(error) {
  return [401, 403].includes(error?.httpStatus) || ['42501', 'PGRST301', 'PGRST302', 'PGRST303', 'IDENTITY_MISMATCH', 'INVALID_ACCESS_RESPONSE', 'INVALID_RESPONSE'].includes(error?.code)
}

export function validateWorkspace(value, userId) {
  if (!value || typeof value !== 'object' || !value.actor || value.actor.id !== userId) {
    throw new WorkspaceError('The workspace response does not match the signed-in account. Sign in again.', { code: 'IDENTITY_MISMATCH' })
  }
  if (!['admin', 'clinic', 'pharmacist', 'pending'].includes(value.actor.role)) {
    throw new WorkspaceError('This account has an unrecognised workspace role.', { code: 'INVALID_RESPONSE' })
  }
  for (const key of ['clinics', 'users', 'pharmacists', 'cases', 'audit']) {
    if (!Array.isArray(value[key])) throw new WorkspaceError('The database returned an incomplete workspace. Refresh to try again.', { code: 'INVALID_RESPONSE' })
  }
  if (value.actor.role === 'pending' && ['clinics', 'users', 'pharmacists', 'cases', 'audit'].some(key => value[key].length)) {
    throw new WorkspaceError('The database returned records before workspace access was approved.', { code: 'INVALID_ACCESS_RESPONSE' })
  }
  if (value.cases.some(item => !item.id || !item.reference || typeof item.patientName !== 'string' || typeof item.createdAt !== 'string' || !CONNECTED_STATUSES.includes(item.status) || !Number.isInteger(item.version) || !Array.isArray(item.notes))) {
    throw new WorkspaceError('Some referral data could not be read. Refresh to try again.', { code: 'INVALID_RESPONSE' })
  }
  if (value.audit.some(event => !event.id || typeof event.action !== 'string' || typeof event.timestamp !== 'string')) {
    throw new WorkspaceError('Some activity data could not be read. Refresh to try again.', { code: 'INVALID_RESPONSE' })
  }
  return value
}

export function createWorkspaceApi(client) {
  return {
    async acceptInvitation() {
      let result
      try { result = await client.rpc('pharmassist_accept_invitation') }
      catch (error) { throw rpcError(error, 0) }
      if (result.error) throw rpcError(result.error, result.status)
      return result.data === true
    },
    async workspace(userId) {
      let result
      try { result = await client.rpc('pharmassist_workspace') }
      catch (error) { throw rpcError(error, 0) }
      if (result.error) throw rpcError(result.error, result.status)
      return validateWorkspace(result.data, userId)
    },
    async command({ type, caseId = null, expectedVersion = null, payload = {}, requestId }) {
      if (!ACTIONS.has(type)) throw new WorkspaceError('That workflow action is not supported.', { code: 'INVALID_COMMAND' })
      if (!requestId) throw new WorkspaceError('A request identifier is required.', { code: 'INVALID_COMMAND' })
      let result
      try {
        result = await client.rpc('pharmassist_command', {
          command_type: type,
          case_id: caseId,
          expected_version: expectedVersion,
          payload,
          request_id: requestId,
        })
      } catch (error) { throw rpcError(error, 0, true) }
      if (result.error) throw rpcError(result.error, result.status, true)
      if (!result.data?.caseId || !Number.isInteger(result.data.version)) {
        throw new WorkspaceError('The database response was incomplete. Refresh before repeating this change.', { code: 'INVALID_MUTATION_RESPONSE', outcomeUnknown: true })
      }
      return result.data
    },
  }
}
