/** Personal document storage is separate from shared organization permissions. */
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024
export const DOCUMENT_KINDS = Object.freeze(['other', 'consent', 'referral', 'report'])
export const DOCUMENT_TYPES = Object.freeze({
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
})
const MIME_TYPES = new Set(Object.values(DOCUMENT_TYPES))
const DOCUMENT_STATES = new Set(['reserved', 'ready', 'rejected', 'abandoned'])

export class DocumentsError extends Error {
  constructor(message, { code = 'DOCUMENTS_ERROR', httpStatus = null, outcomeUnknown = false } = {}) {
    super(message); this.name = 'DocumentsError'; this.code = code; this.httpStatus = httpStatus; this.outcomeUnknown = outcomeUnknown
  }
}

function asError(error, status, mutation = false) {
  let code = error?.code
  try { code = JSON.parse(error?.details || '{}').code || code } catch {}
  code = code && code !== 'P0001' ? code : /^([A-Z_]+):/.exec(error?.message || '')?.[1] || code || 'CONNECTION_ERROR'
  const httpStatus = Number(status || error?.statusCode || error?.status) || null
  const transport = !httpStatus || /fetch|network|timeout|abort/i.test(error?.message || '')
  return new DocumentsError((error?.message || 'The request could not be completed.').replace(/^[A-Z_]+:\s*/, ''), { code, httpStatus, outcomeUnknown: mutation && transport })
}

export function documentAccessRevoked(error) {
  return [401, 403].includes(error?.httpStatus) || ['AUTH_REQUIRED', 'FORBIDDEN', '42501', 'PGRST301', 'PGRST303', 'IDENTITY_MISMATCH'].includes(error?.code)
}

export function describeDocumentFile(file) {
  if (!file || typeof file.name !== 'string' || !Number.isSafeInteger(file.size)) throw new DocumentsError('Choose a file to upload.', { code: 'FILE_REQUIRED' })
  const fileName = file.name.trim()
  if (!fileName || fileName.length > 180 || /[\x00-\x1f\x7f/\\]/.test(fileName)) throw new DocumentsError('Use a filename with 1–180 characters and no folder separators.', { code: 'VALIDATION' })
  const extension = /\.([^.]+)$/.exec(fileName)?.[1]?.toLowerCase()
  const mimeType = DOCUMENT_TYPES[extension]
  if (!mimeType) throw new DocumentsError('Choose a PDF, DOCX, PNG or JPEG file.', { code: 'VALIDATION' })
  if (file.type && file.type !== 'application/octet-stream' && file.type.toLowerCase() !== mimeType) throw new DocumentsError('The file type does not match its extension. Export it as PDF, DOCX, PNG or JPEG and try again.', { code: 'VALIDATION' })
  if (file.size <= 0 || file.size > MAX_DOCUMENT_BYTES) throw new DocumentsError('Choose a non-empty file no larger than 20 MiB.', { code: 'VALIDATION' })
  return { fileName, mimeType, sizeBytes: file.size }
}

export function attachmentFilename(name) {
  const safe = String(name || 'document').replace(/[\x00-\x1f\x7f/\\]/g, '_').replace(/^\.+/, '').trim()
  return safe || 'document'
}

function validReviewMetadata(value, { legacy = false } = {}) {
  if (legacy && value.reviewedAt === undefined && value.reviewVersion === undefined) return true
  if (!Number.isInteger(value.reviewVersion) || value.reviewVersion < 0 || value.reviewVersion > 2147483647) return false
  if (value.reviewedAt !== null && (typeof value.reviewedAt !== 'string' || !Number.isFinite(Date.parse(value.reviewedAt)) || value.reviewVersion === 0)) return false
  return true
}

export function validatePersonalWorkspace(value, userId) {
  if (!value?.account || value.account.userId !== userId) throw new DocumentsError('This document workspace belongs to a different signed-in account. Sign in again.', { code: 'IDENTITY_MISMATCH' })
  if (value.account.accountType !== 'personal_pharmacist' || !Array.isArray(value.hmrs) || !Array.isArray(value.documents)) throw new DocumentsError('The document workspace response was incomplete. Please refresh.', { code: 'INVALID_RESPONSE' })
  const ids = new Set(value.hmrs.map(hmr => hmr.id))
  if (value.hmrs.some(hmr => !hmr.id || !hmr.reference || typeof hmr.patientLabel !== 'string' || typeof hmr.title !== 'string' || typeof hmr.createdAt !== 'string')) throw new DocumentsError('Some folder information could not be read.', { code: 'INVALID_RESPONSE' })
  if (value.documents.some(doc => !doc.id || !ids.has(doc.hmrId) || !DOCUMENT_KINDS.includes(doc.kind) || !DOCUMENT_STATES.has(doc.status) || typeof doc.fileName !== 'string' || !MIME_TYPES.has(doc.mimeType) || !Number.isSafeInteger(doc.sizeBytes) || doc.sizeBytes <= 0 || typeof doc.bucket !== 'string' || typeof doc.path !== 'string' || typeof doc.createdAt !== 'string')) throw new DocumentsError('Some file information could not be read. Please refresh.', { code: 'INVALID_RESPONSE' })
  if (value.documents.some(doc => !validReviewMetadata(doc, { legacy: true }) || (doc.status !== 'ready' && (doc.reviewedAt != null || (doc.reviewVersion ?? 0) !== 0)))) throw new DocumentsError('Some document review information could not be read. Refresh your folders before continuing.', { code: 'INVALID_RESPONSE' })
  return value
}

export function createDocumentsApi(client) {
  async function rpc(name, args, mutation = false) {
    let result
    try { result = await client.rpc(name, args) }
    catch (error) { throw asError(error, 0, mutation) }
    if (result.error) throw asError(result.error, result.status, mutation)
    return result.data
  }
  return {
    async openAccount(userId) {
      const account = await rpc('pharmassist_open_personal_account', undefined, true)
      if (account?.userId !== userId || account?.accountType !== 'personal_pharmacist') throw new DocumentsError('Account setup returned an unexpected identity.', { code: 'IDENTITY_MISMATCH' })
      return account
    },
    async workspace(userId) { return validatePersonalWorkspace(await rpc('pharmassist_personal_workspace'), userId) },
    async setDocumentReviewed({ documentId, reviewed, expectedVersion }) {
      if (typeof documentId !== 'string' || !documentId.trim() || typeof reviewed !== 'boolean' || !Number.isInteger(expectedVersion) || expectedVersion < 0 || expectedVersion > 2147483647) throw new DocumentsError('Refresh this document before changing its review status.', { code: 'VALIDATION' })
      const value = await rpc('pharmassist_set_personal_document_review', { document_id: documentId, reviewed, expected_version: expectedVersion }, true)
      if (!value || value.documentId !== documentId || !validReviewMetadata(value) || Boolean(value.reviewedAt) !== reviewed || value.reviewVersion < expectedVersion || value.reviewVersion > expectedVersion + 1) throw new DocumentsError('The review change could not be confirmed. Refresh your folder to check its current status.', { code: 'INCOMPLETE_CONFIRMATION', outcomeUnknown: true })
      return value
    },
    async createHmr(payload, requestId) {
      const value = await rpc('pharmassist_create_personal_hmr', { payload: { patientLabel: payload.patientLabel, title: payload.title }, request_id: requestId }, true)
      if (!value?.hmrId) throw new DocumentsError('The folder may have been created, but its confirmation was incomplete. Retry the same request.', { code: 'INCOMPLETE_CONFIRMATION', outcomeUnknown: true })
      return value
    },
    async reserveDocument({ hmrId, kind, fileName, mimeType, sizeBytes, requestId }) {
      if (!DOCUMENT_KINDS.includes(kind) || !MIME_TYPES.has(mimeType) || !Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_DOCUMENT_BYTES) throw new DocumentsError('Check the category, file type and size before uploading.', { code: 'VALIDATION' })
      const value = await rpc('pharmassist_reserve_personal_document', { hmr_id: hmrId, kind, file_name: fileName, mime_type: mimeType, size_bytes: sizeBytes, request_id: requestId }, true)
      if (!value?.documentId || !value?.bucket || !value?.path || !value?.expiresAt) throw new DocumentsError('The upload reservation could not be confirmed. Retry the same upload.', { code: 'INCOMPLETE_CONFIRMATION', outcomeUnknown: true })
      return value
    },
    async upload(reservation, file, mimeType) {
      // Multipart Storage uploads use the Blob's type, even when contentType is provided.
      const body = new Blob([file], { type: mimeType })
      let result
      try { result = await client.storage.from(reservation.bucket).upload(reservation.path, body, { upsert: false, contentType: mimeType, cacheControl: '0' }) }
      catch (error) { throw asError(error, 0, true) }
      if (result.error) throw asError(result.error, result.error.statusCode, true)
      return result.data
    },
    async finalize(documentId) {
      const value = await rpc('pharmassist_finalize_personal_document', { document_id: documentId }, true)
      if (value?.documentId !== documentId || !DOCUMENT_STATES.has(value?.status)) throw new DocumentsError('The uploaded file has not been confirmed. Check its upload status.', { code: 'INCOMPLETE_CONFIRMATION', outcomeUnknown: true })
      if (value.status === 'ready' && (!Number.isSafeInteger(value.sizeBytes) || value.sizeBytes <= 0 || value.sizeBytes > MAX_DOCUMENT_BYTES || !MIME_TYPES.has(value.mimeType))) throw new DocumentsError('The saved file metadata could not be confirmed. Check its upload status.', { code: 'INCOMPLETE_CONFIRMATION', outcomeUnknown: true })
      return value
    },
    async abandon(documentId) {
      const value = await rpc('pharmassist_abandon_personal_upload', { document_id: documentId }, true)
      if (value?.documentId !== documentId || value?.status !== 'abandoned' || !value?.bucket || !value?.path) throw new DocumentsError('Removal of this unfinished upload was not confirmed.', { code: 'INCOMPLETE_CONFIRMATION', outcomeUnknown: true })
      return value
    },
    async cleanup(reservation) {
      if (reservation.status !== 'abandoned') throw new DocumentsError('Remove the unfinished upload before clearing its stored file.', { code: 'INVALID_STATE' })
      let result
      try { result = await client.storage.from(reservation.bucket).remove([reservation.path]) }
      catch (error) { throw asError(error, 0, true) }
      if (result.error) throw asError(result.error, result.error.statusCode, true)
      return true
    },
    async download(document) {
      if (document.status !== 'ready') throw new DocumentsError('This file has not finished saving.', { code: 'INVALID_STATE' })
      let result
      try { result = await client.storage.from(document.bucket).download(document.path) }
      catch (error) { throw asError(error, 0) }
      if (result.error) throw asError(result.error, result.error.statusCode)
      if (!(result.data instanceof Blob) || result.data.size !== document.sizeBytes) throw new DocumentsError('The downloaded file did not match its saved size. Please refresh and try again.', { code: 'INVALID_DOWNLOAD' })
      return result.data
    },
  }
}

/** Resume safely: finalize first, never overwrite, and confirm bytes before reporting Saved. */
export async function completeDocumentUpload({ api, hmrId, kind, file, descriptor, requestId, reservation: previous, onReservation = () => {}, onStage = () => {}, isCurrent = () => true }) {
  const check = () => { if (!isCurrent()) throw new DocumentsError('The signed-in account changed. This upload is no longer active.', { code: 'SESSION_CHANGED' }) }
  const stage = value => { check(); onStage(value) }
  check()
  let reservation = previous
  if (!reservation) {
    stage('reserving')
    reservation = await api.reserveDocument({ hmrId, kind, ...descriptor, requestId })
    check(); onReservation(reservation)
  }
  const ready = result => {
    check()
    if (result.status === 'ready') {
      if (result.sizeBytes !== descriptor.sizeBytes || result.mimeType !== descriptor.mimeType) throw new DocumentsError('The saved file metadata does not match this upload.', { code: 'INVALID_UPLOAD' })
      return { reservation, result }
    }
    if (result.status === 'rejected') throw new DocumentsError('The storage service rejected this file. Remove the unfinished upload before choosing the file again.', { code: result.rejectionCode || 'INVALID_UPLOAD' })
    if (result.status === 'abandoned') throw new DocumentsError('This unfinished upload was removed. Start a new upload.', { code: 'INVALID_STATE' })
    return null
  }
  stage('checking')
  try { const found = ready(await api.finalize(reservation.documentId)); if (found) return found }
  catch (error) { if (error.code !== 'UPLOAD_NOT_FOUND') throw error }
  check()
  if (new Date(reservation.expiresAt).getTime() <= Date.now()) throw new DocumentsError('This upload window has ended. Remove the unfinished upload and select the file again.', { code: 'UPLOAD_EXPIRED' })
  if (!file) throw new DocumentsError('Choose the original file to resume this unfinished upload.', { code: 'FILE_REQUIRED' })
  stage('uploading')
  let uploadError = null
  try { await api.upload(reservation, file, descriptor.mimeType) }
  catch (error) { uploadError = error }
  check(); stage('confirming')
  try {
    const found = ready(await api.finalize(reservation.documentId))
    if (found) return found
    throw new DocumentsError('The file has not been confirmed yet. Check its upload status before retrying.', { code: 'UNCONFIRMED_UPLOAD', outcomeUnknown: true })
  } catch (error) {
    if (error.code === 'UPLOAD_NOT_FOUND' && uploadError) throw uploadError
    throw error
  }
}
