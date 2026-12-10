import test from 'node:test'
import assert from 'node:assert/strict'
import { attachmentFilename, completeDocumentUpload, createDocumentsApi, describeDocumentFile, documentAccessRevoked, DocumentsError, MAX_DOCUMENT_BYTES, validatePersonalWorkspace } from '../src/documents-api.js'

const userId = 'user-a'
const descriptor = { fileName: 'sample.pdf', mimeType: 'application/pdf', sizeBytes: 4 }
const reservation = () => ({ documentId: 'document-a', bucket: 'personal-files', path: 'user-a/hmr-a/document-a.pdf', expiresAt: new Date(Date.now() + 3600000).toISOString() })
const ready = () => ({ documentId: 'document-a', status: 'ready', sizeBytes: 4, mimeType: 'application/pdf' })
const missing = () => new DocumentsError('Upload has not reached storage.', { code: 'UPLOAD_NOT_FOUND' })
const workspace = () => ({ account: { userId, displayName: 'Test Pharmacist', accountType: 'personal_pharmacist', professionalApproval: 'not_verified' }, hmrs: [{ id: 'hmr-a', reference: 'HMR-1001', patientLabel: 'TEST Example', title: 'HMR folder', createdAt: '2026-12-10T00:00:00Z' }], documents: [{ ...descriptor, id: 'document-a', hmrId: 'hmr-a', kind: 'report', status: 'ready', bucket: 'personal-files', path: 'user-a/hmr-a/document-a.pdf', createdAt: '2026-12-10T00:00:00Z' }] })
const uploadArgs = api => ({ api, hmrId: 'hmr-a', kind: 'report', file: new Blob(['test']), descriptor, requestId: 'same-request-a' })

test('file validation enforces the supported types, exact 20 MiB ceiling and 180-character names', () => {
  assert.deepEqual(describeDocumentFile({ name: 'sample.PDF', type: '', size: MAX_DOCUMENT_BYTES }), { fileName: 'sample.PDF', mimeType: 'application/pdf', sizeBytes: MAX_DOCUMENT_BYTES })
  assert.equal(describeDocumentFile({ name: 'report.docx', type: 'application/octet-stream', size: 4 }).mimeType, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  for (const file of [
    { name: 'sample.pdf', size: 0 }, { name: 'sample.pdf', size: MAX_DOCUMENT_BYTES + 1 },
    { name: 'unsafe.html', size: 4 }, { name: 'pdf', size: 4 }, { name: '../sample.pdf', size: 4 },
    { name: 'a'.repeat(177) + '.pdf', size: 4 }, { name: 'sample.pdf', type: 'text/html', size: 4 },
  ]) assert.throws(() => describeDocumentFile(file), error => error.code === 'VALIDATION')
})

test('a personal workspace validates account identity and refuses documents outside its folders', () => {
  const value = workspace()
  assert.equal(validatePersonalWorkspace(value, userId), value)
  assert.throws(() => validatePersonalWorkspace(value, 'user-b'), error => error.code === 'IDENTITY_MISMATCH')
  value.documents[0].hmrId = 'other-account-folder'
  assert.throws(() => validatePersonalWorkspace(value, userId), error => error.code === 'INVALID_RESPONSE')
  assert.equal(validatePersonalWorkspace({ account: workspace().account, hmrs: [], documents: [] }, userId).documents.length, 0)
})

test('rejected and abandoned workspace rows retain expected metadata for recovery controls', () => {
  for (const status of ['rejected', 'abandoned', 'reserved']) {
    const value = workspace(); value.documents[0].status = status
    assert.equal(validatePersonalWorkspace(value, userId).documents[0].sizeBytes, 4)
  }
})

test('opening a personal account sends no caller-selected user, organization or role', async () => {
  const calls = []
  const api = createDocumentsApi({ rpc: async (...args) => { calls.push(args); return { data: workspace().account, status: 200 } } })
  assert.equal((await api.openAccount(userId)).professionalApproval, 'not_verified')
  assert.deepEqual(calls, [['pharmassist_open_personal_account', undefined]])
})

test('folder creation passes only the two permitted fields and preserves its retry identity', async () => {
  const calls = []
  const api = createDocumentsApi({ rpc: async (...args) => { calls.push(args); return { data: { hmrId: 'hmr-a' }, status: 200 } } })
  await api.createHmr({ patientLabel: 'TEST Example', title: 'HMR folder', role: 'admin', ownerId: 'user-b' }, 'same-create-request')
  assert.deepEqual(calls[0], ['pharmassist_create_personal_hmr', { payload: { patientLabel: 'TEST Example', title: 'HMR folder' }, request_id: 'same-create-request' }])
})

test('reservation parameters preserve size, category and request identity without ownership arguments', async () => {
  const calls = []
  const api = createDocumentsApi({ rpc: async (...args) => { calls.push(args); return { data: reservation(), status: 200 } } })
  await api.reserveDocument({ hmrId: 'hmr-a', kind: 'report', ...descriptor, requestId: 'same-reserve-request', ownerId: 'user-b' })
  assert.deepEqual(calls[0], ['pharmassist_reserve_personal_document', { hmr_id: 'hmr-a', kind: 'report', file_name: 'sample.pdf', mime_type: 'application/pdf', size_bytes: 4, request_id: 'same-reserve-request' }])
})

test('storage upload uses canonical Blob MIME and never overwrites a reserved path', async () => {
  const calls = []
  const api = createDocumentsApi({ storage: { from: bucket => ({ upload: async (...args) => { calls.push({ bucket, args }); return { data: { path: args[0] } } } }) } })
  await api.upload(reservation(), new Blob(['test'], { type: '' }), descriptor.mimeType)
  const { bucket, args: [path, blob, options] } = calls[0]
  assert.equal(bucket, 'personal-files'); assert.equal(path, reservation().path)
  assert.equal(blob.type, 'application/pdf'); assert.equal(await blob.text(), 'test')
  assert.deepEqual(options, { upsert: false, contentType: 'application/pdf', cacheControl: '0' })
})

test('server detail error codes are recovered while uncertain transport mutations remain uncertain', async () => {
  const denied = createDocumentsApi({ rpc: async () => ({ status: 400, error: { code: 'P0001', details: '{"code":"UPLOAD_NOT_FOUND"}', message: 'UPLOAD_NOT_FOUND: No object found.' } }) })
  await assert.rejects(() => denied.finalize('document-a'), error => error.code === 'UPLOAD_NOT_FOUND' && error.message === 'No object found.' && !error.outcomeUnknown)
  const disconnected = createDocumentsApi({ rpc: async () => { throw new TypeError('Failed to fetch') } })
  await assert.rejects(() => disconnected.createHmr({ patientLabel: 'TEST Example', title: 'HMR folder' }, 'request-a'), error => error.outcomeUnknown)
  assert.equal(documentAccessRevoked(new DocumentsError('Access denied', { code: 'FORBIDDEN' })), true)
  assert.equal(documentAccessRevoked(new DocumentsError('Offline', { code: 'CONNECTION_ERROR' })), false)
})

test('a successful upload reserves, checks existing storage, uploads once, then confirms readiness', async () => {
  const calls = [], stages = []; let finalized = 0
  const api = {
    reserveDocument: async args => { calls.push(['reserve', args.requestId]); return reservation() },
    finalize: async id => { calls.push(['finalize', id]); if (++finalized === 1) throw missing(); return ready() },
    upload: async value => { calls.push(['upload', value.path]) },
  }
  const result = await completeDocumentUpload({ ...uploadArgs(api), onStage: value => stages.push(value) })
  assert.equal(result.result.status, 'ready')
  assert.deepEqual(stages, ['reserving', 'checking', 'uploading', 'confirming'])
  assert.deepEqual(calls.map(call => call[0]), ['reserve', 'finalize', 'upload', 'finalize'])
  assert.equal(calls[0][1], 'same-request-a')
})

test('retry of an existing ready reservation finalizes without another reservation or upload', async () => {
  const api = { finalize: async () => ready(), reserveDocument: async () => { assert.fail('must reuse reservation') }, upload: async () => { assert.fail('must not overwrite') } }
  const old = reservation(); old.expiresAt = '2000-01-01T00:00:00Z'
  const result = await completeDocumentUpload({ ...uploadArgs(api), file: null, reservation: old })
  assert.equal(result.result.status, 'ready')
  assert.equal(result.reservation, old)
})

test('an upload response lost after bytes arrived is recovered by finalization', async () => {
  let finalized = 0
  const api = { reserveDocument: async () => reservation(), upload: async () => { throw new DocumentsError('Network interrupted', { outcomeUnknown: true }) }, finalize: async () => { if (++finalized === 1) throw missing(); return ready() } }
  const result = await completeDocumentUpload(uploadArgs(api))
  assert.equal(result.result.status, 'ready')
  assert.equal(finalized, 2)
})

test('missing bytes and a failed upload never report Saved', async () => {
  const error = new DocumentsError('Upload response unavailable', { outcomeUnknown: true })
  const api = { reserveDocument: async () => reservation(), upload: async () => { throw error }, finalize: async () => { throw missing() } }
  await assert.rejects(() => completeDocumentUpload(uploadArgs(api)), actual => actual === error && actual.outcomeUnknown)
})

test('a lost finalization response is retried against the same reservation without re-uploading bytes', async () => {
  let finalized = 0, uploads = 0, reservations = 0, held
  const api = {
    reserveDocument: async () => { reservations++; return reservation() },
    upload: async () => { uploads++ },
    finalize: async () => { finalized++; if (finalized === 1) throw missing(); if (finalized === 2) throw new DocumentsError('Offline', { outcomeUnknown: true }); return ready() },
  }
  await assert.rejects(() => completeDocumentUpload({ ...uploadArgs(api), onReservation: value => { held = value } }), error => error.outcomeUnknown)
  const recovered = await completeDocumentUpload({ ...uploadArgs(api), reservation: held })
  assert.equal(recovered.result.status, 'ready'); assert.equal(uploads, 1); assert.equal(reservations, 1)
})

test('an expired empty reservation requires removal and a new upload; it is never overwritten', async () => {
  const old = reservation(); old.expiresAt = '2000-01-01T00:00:00Z'
  const api = { finalize: async () => { throw missing() }, upload: async () => { assert.fail('expired upload must not run') } }
  await assert.rejects(() => completeDocumentUpload({ ...uploadArgs(api), reservation: old }), error => error.code === 'UPLOAD_EXPIRED')
})

test('account changes stop the upload pipeline before later authenticated operations', async () => {
  let current = true
  const api = { reserveDocument: async () => { current = false; return reservation() }, finalize: async () => { assert.fail('must not finalize for changed identity') }, upload: async () => { assert.fail('must not upload for changed identity') } }
  await assert.rejects(() => completeDocumentUpload({ ...uploadArgs(api), isCurrent: () => current }), error => error.code === 'SESSION_CHANGED')
})

test('server rejection or mismatched confirmed metadata cannot become Saved', async () => {
  for (const result of [
    { documentId: 'document-a', status: 'rejected', sizeBytes: null, mimeType: null, rejectionCode: 'INVALID_UPLOAD' },
    { ...ready(), sizeBytes: 999 },
  ]) {
    const api = { finalize: async () => result, upload: async () => { assert.fail('must not upload after rejection') } }
    await assert.rejects(() => completeDocumentUpload({ ...uploadArgs(api), reservation: reservation() }), error => error.code === 'INVALID_UPLOAD')
  }
})

test('a ready response with missing actual file metadata is not a complete confirmation', async () => {
  const api = createDocumentsApi({ rpc: async () => ({ data: { documentId: 'document-a', status: 'ready' }, status: 200 }) })
  await assert.rejects(() => api.finalize('document-a'), error => error.code === 'INCOMPLETE_CONFIRMATION' && error.outcomeUnknown)
})

test('downloads use an authenticated blob request for ready files only, with byte-size validation', async () => {
  const calls = [], file = workspace().documents[0]
  const api = createDocumentsApi({ storage: { from: bucket => ({ download: async path => { calls.push({ bucket, path }); return { data: new Blob(['test']) } } }) } })
  assert.equal(await (await api.download(file)).text(), 'test')
  assert.deepEqual(calls, [{ bucket: file.bucket, path: file.path }])
  await assert.rejects(() => api.download({ ...file, status: 'reserved' }), error => error.code === 'INVALID_STATE')
  await assert.rejects(() => api.download({ ...file, sizeBytes: 99 }), error => error.code === 'INVALID_DOWNLOAD')
  assert.equal(attachmentFilename('../folder/report.pdf').includes('/'), false)
})

test('file-byte cleanup is a separate authenticated operation after confirmed abandonment', async () => {
  const calls = [], value = { ...reservation(), status: 'abandoned' }
  const api = createDocumentsApi({ storage: { from: bucket => ({ remove: async paths => { calls.push({ bucket, paths }); return { data: [] } } }) } })
  await assert.rejects(() => api.cleanup({ ...value, status: 'ready' }), error => error.code === 'INVALID_STATE')
  assert.equal(await api.cleanup(value), true)
  assert.deepEqual(calls, [{ bucket: value.bucket, paths: [value.path] }])
})

test('document review sends only the document, explicit choice and expected version', async () => {
  const calls = [], result = { documentId: 'document-a', reviewedAt: '2026-12-10T04:00:00Z', reviewVersion: 1 }
  const api = createDocumentsApi({ rpc: async (...args) => { calls.push(args); return { data: result, status: 200 } } })
  assert.equal(await api.setDocumentReviewed({ documentId: 'document-a', reviewed: true, expectedVersion: 0, ownerId: 'user-b', reviewedAt: '2000-01-01T00:00:00Z' }), result)
  assert.deepEqual(calls, [['pharmassist_set_personal_document_review', { document_id: 'document-a', reviewed: true, expected_version: 0 }]])
})

test('review confirmation accepts a new state or the server-confirmed idempotent state', async () => {
  for (const [reviewed, expectedVersion, reviewVersion] of [[true, 0, 1], [true, 1, 1], [false, 1, 2], [false, 2, 2], [false, 0, 0]]) {
    const result = { documentId: 'document-a', reviewedAt: reviewed ? '2026-12-10T04:00:00Z' : null, reviewVersion }
    const api = createDocumentsApi({ rpc: async () => ({ data: result, status: 200 }) })
    assert.equal(await api.setDocumentReviewed({ documentId: 'document-a', reviewed, expectedVersion }), result)
  }
})

test('invalid review requests cannot send a mutation', async () => {
  const api = createDocumentsApi({ rpc: async () => assert.fail('invalid review request must not reach the server') })
  const valid = { documentId: 'document-a', reviewed: true, expectedVersion: 0 }
  for (const override of [{ documentId: '' }, { documentId: ' ' }, { documentId: null }, { reviewed: 'true' }, { reviewed: null }, { expectedVersion: -1 }, { expectedVersion: 0.5 }, { expectedVersion: 2147483648 }, { expectedVersion: undefined }]) {
    await assert.rejects(() => api.setDocumentReviewed({ ...valid, ...override }), error => error.code === 'VALIDATION' && !error.outcomeUnknown)
  }
})

test('incomplete or contradictory review responses remain unconfirmed mutations', async () => {
  const good = { documentId: 'document-a', reviewedAt: '2026-12-10T04:00:00Z', reviewVersion: 2 }
  for (const result of [null, {}, { ...good, documentId: 'document-b' }, { ...good, reviewedAt: null }, { ...good, reviewedAt: 'invalid date' }, { ...good, reviewVersion: 0 }, { ...good, reviewVersion: 1.5 }, { ...good, reviewVersion: 3 }, { ...good, reviewVersion: undefined }]) {
    const api = createDocumentsApi({ rpc: async () => ({ data: result, status: 200 }) })
    await assert.rejects(() => api.setDocumentReviewed({ documentId: 'document-a', reviewed: true, expectedVersion: 1 }), error => error.code === 'INCOMPLETE_CONFIRMATION' && error.outcomeUnknown)
  }
  const api = createDocumentsApi({ rpc: async () => ({ data: good, status: 200 }) })
  await assert.rejects(() => api.setDocumentReviewed({ documentId: 'document-a', reviewed: false, expectedVersion: 1 }), error => error.code === 'INCOMPLETE_CONFIRMATION' && error.outcomeUnknown)
})

test('review conflicts stay explicit and transport failures require a refresh to resolve the outcome', async () => {
  const args = { documentId: 'document-a', reviewed: true, expectedVersion: 0 }
  const conflict = createDocumentsApi({ rpc: async () => ({ status: 400, error: { code: 'P0001', message: 'Review status changed. Refresh.', details: JSON.stringify({ code: 'VERSION_CONFLICT' }) } }) })
  await assert.rejects(() => conflict.setDocumentReviewed(args), error => error.code === 'VERSION_CONFLICT' && !error.outcomeUnknown)
  const interrupted = createDocumentsApi({ rpc: async () => { throw new Error('Network interrupted') } })
  await assert.rejects(() => interrupted.setDocumentReviewed(args), error => error.outcomeUnknown)
})

test('workspace review metadata validates ready-file state while preserving legacy snapshots', () => {
  const legacy = workspace()
  assert.equal(validatePersonalWorkspace(legacy, userId), legacy)
  for (const fields of [{ reviewedAt: null, reviewVersion: 0 }, { reviewedAt: null, reviewVersion: 2 }, { reviewedAt: '2026-12-10T04:00:00Z', reviewVersion: 1 }]) {
    const value = workspace(); Object.assign(value.documents[0], fields)
    assert.equal(validatePersonalWorkspace(value, userId), value)
  }
  for (const fields of [{ reviewedAt: null }, { reviewVersion: 0 }, { reviewedAt: 'invalid', reviewVersion: 1 }, { reviewedAt: '2026-12-10T04:00:00Z', reviewVersion: 0 }, { reviewedAt: null, reviewVersion: -1 }, { reviewedAt: null, reviewVersion: 0.5 }, { reviewedAt: null, reviewVersion: 2147483648 }, { status: 'reserved', reviewedAt: null, reviewVersion: 1 }, { status: 'rejected', reviewedAt: '2026-12-10T04:00:00Z', reviewVersion: 1 }]) {
    const value = workspace(); Object.assign(value.documents[0], fields)
    assert.throws(() => validatePersonalWorkspace(value, userId), error => error.code === 'INVALID_RESPONSE')
  }
})
