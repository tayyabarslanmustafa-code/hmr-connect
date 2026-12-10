// Operator-run integration test for disposable synthetic accounts only.
// Credentials are supplied in an external, temporary JSON file and never logged.
// SQL fixture provisioning/cleanup is separate; real object bytes are removed
// through Storage, never by deleting storage.objects rows.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const [mode, fixturePath] = process.argv.slice(2)
assert(['exercise', 'remove'].includes(mode), 'Use exercise or remove and a fixture JSON path')
assert(fixturePath, 'An external disposable-fixture file is required')
const fixtures = JSON.parse(readFileSync(fixturePath, 'utf8'))
assert(fixtures.disposable === true, 'Fixtures must be explicitly disposable')
assert(fixtures.accounts.length === 2, 'Two isolated test accounts are required')
for (const account of fixtures.accounts) {
  assert(/^pharmassist-vault-qa-[a-z0-9-]+@example\.invalid$/.test(account.email), 'Only synthetic QA addresses are accepted')
}
const settings = Object.fromEntries(readFileSync(new URL('../.env.production', import.meta.url), 'utf8').split(/\r?\n/).filter(line => line.includes('=')).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
assert.equal(settings.VITE_SUPABASE_URL, 'https://zhfnbqkvvjihckhvhcuv.supabase.co', 'This runner is restricted to the named development project')
const client = () => createClient(settings.VITE_SUPABASE_URL, settings.VITE_SUPABASE_ANON_KEY || settings.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
const clients = [client(), client()]
const anonymous = client()
const state = { documents: [], hmrs: [], checks: [] }
const checkpoint = () => writeFileSync(fixtures.statePath, JSON.stringify(state, null, 2), { mode: 0o600 })
const pass = label => { state.checks.push(label); checkpoint() }
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
async function rpc(who, name, args = {}) {
  const { data, error } = await who.rpc(name, args)
  if (error) throw new Error(`${name}: ${error.code || 'error'} ${error.message}`)
  return data
}
async function rejected(result, label) {
  assert(result.error, `${label}: request unexpectedly succeeded`)
  pass(label)
}
for (let i = 0; i < clients.length; i++) {
  const { data, error } = await clients[i].auth.signInWithPassword({ email: fixtures.accounts[i].email, password: fixtures.accounts[i].password })
  assert(!error, `Disposable account ${i + 1} could not sign in: ${error?.message || ''}`)
  assert.equal(data.user.id, fixtures.accounts[i].id, 'Signed-in identity differs from the disposable fixture')
}
if (mode === 'remove') {
  const previous = JSON.parse(readFileSync(fixtures.statePath, 'utf8'))
  let removed = 0
  for (let i = 0; i < clients.length; i++) {
    const owned = previous.documents.filter(doc => doc.ownerId === fixtures.accounts[i].id)
    for (const doc of owned) {
      const { data, error } = await clients[i].storage.from(doc.bucket).remove([doc.path])
      assert(!error, `Disposable object removal failed: ${error?.message || ''}`)
      removed += data?.length || 0
    }
  }
  console.log(JSON.stringify({ phase: 'storage_cleanup', removed, recordedPaths: previous.documents.length }))
  process.exit(0)
}

checkpoint()
const [a, b] = clients
const [accountA, accountB] = await Promise.all(clients.map(who => rpc(who, 'pharmassist_open_personal_account')))
assert.equal(accountA.userId, fixtures.accounts[0].id)
assert.equal(accountB.userId, fixtures.accounts[1].id)
pass('Personal accounts derive identity from the authenticated session')
await rejected(await anonymous.rpc('pharmassist_personal_workspace'), 'Anonymous workspace access denied')
const createArgs = { payload: { patientLabel: 'TEST Storage Alpha', title: 'Document transfer verification' }, request_id: randomUUID() }
const folder = await rpc(a, 'pharmassist_create_personal_hmr', createArgs)
state.hmrs.push(folder.hmrId); checkpoint()
assert.equal((await rpc(a, 'pharmassist_create_personal_hmr', createArgs)).hmrId, folder.hmrId)
pass('Folder creation retries are idempotent')
await rejected(await b.rpc('pharmassist_reserve_personal_document', { hmr_id: folder.hmrId, kind: 'report', file_name: 'TEST-forbidden.pdf', mime_type: 'application/pdf', size_bytes: 20, request_id: randomUUID() }), 'Another account cannot reserve a document in the owner folder')
const bWorkspace = await rpc(b, 'pharmassist_personal_workspace')
assert(!bWorkspace.hmrs.some(item => item.id === folder.hmrId))
pass('Another account cannot list the owner folder')

for (const [index, source] of fixtures.files.entries()) {
  const bytes = readFileSync(source.path)
  const args = { hmr_id: folder.hmrId, kind: source.kind, file_name: source.name, mime_type: source.mimeType, size_bytes: bytes.length, request_id: randomUUID() }
  const reservation = await rpc(a, 'pharmassist_reserve_personal_document', args)
  state.documents.push({ ...reservation, ownerId: fixtures.accounts[0].id }); checkpoint()
  assert.equal((await rpc(a, 'pharmassist_reserve_personal_document', args)).documentId, reservation.documentId)
  if (index === 0) {
    await rejected(await a.rpc('pharmassist_finalize_personal_document', { document_id: reservation.documentId }), 'An upload is not marked saved before its object exists')
    await rejected(await a.storage.from(reservation.bucket).createSignedUploadUrl(reservation.path), 'Signed upload URLs are denied even for a valid reservation')
  }
  const uploaded = await a.storage.from(reservation.bucket).upload(reservation.path, new Blob([bytes], { type: source.mimeType }), { contentType: source.mimeType, cacheControl: '0', upsert: false })
  assert(!uploaded.error, `Upload ${source.kind} failed: ${uploaded.error?.message || ''}`)
  const finalized = await rpc(a, 'pharmassist_finalize_personal_document', { document_id: reservation.documentId })
  assert.equal(finalized.status, 'ready')
  assert.equal((await rpc(a, 'pharmassist_finalize_personal_document', { document_id: reservation.documentId })).status, 'ready')
  const downloaded = await a.storage.from(reservation.bucket).download(reservation.path)
  assert(!downloaded.error, `Authenticated download failed: ${downloaded.error?.message || ''}`)
  assert.equal(sha(Buffer.from(await downloaded.data.arrayBuffer())), sha(bytes))
  pass(`${source.kind}: uploaded, finalized, and downloaded with identical bytes`)
  await rejected(await b.storage.from(reservation.bucket).download(reservation.path), `${source.kind}: cross-account download denied`)
  await rejected(await b.rpc('pharmassist_finalize_personal_document', { document_id: reservation.documentId }), `${source.kind}: cross-account finalization denied`)
  if (index === 0) {
    await rejected(await a.storage.from(reservation.bucket).createSignedUrl(reservation.path, 60), 'Signed download URLs are denied')
    await rejected(await a.storage.from(reservation.bucket).upload(reservation.path, new Blob([bytes], { type: source.mimeType }), { contentType: source.mimeType, upsert: true }), 'A saved object cannot be overwritten')
    await rejected(await a.storage.from(reservation.bucket).copy(reservation.path, `${fixtures.accounts[0].id}/${folder.hmrId}/${randomUUID()}.pdf`), 'Copying a saved object is denied')
    await rejected(await a.storage.from(reservation.bucket).move(reservation.path, `${fixtures.accounts[0].id}/${folder.hmrId}/${randomUUID()}.pdf`), 'Moving a saved object is denied')
    await a.storage.from(reservation.bucket).remove([reservation.path])
    const retained = await a.storage.from(reservation.bucket).download(reservation.path)
    assert(!retained.error, 'A ready object was improperly removed')
    assert.equal(sha(Buffer.from(await retained.data.arrayBuffer())), sha(bytes))
    pass('Ready documents remain preserved after a delete attempt')
    const { data: publicLocation } = a.storage.from(reservation.bucket).getPublicUrl(reservation.path)
    const publicResponse = await fetch(publicLocation.publicUrl, { signal: AbortSignal.timeout(15000) })
    assert(!publicResponse.ok, 'The private object was served through a public URL')
    pass('Public object URL does not expose the file')
    await rejected(await a.storage.from(reservation.bucket).upload(`${fixtures.accounts[0].id}/${folder.hmrId}/${randomUUID()}.pdf`, new Blob([bytes], { type: source.mimeType }), { contentType: source.mimeType, upsert: false }), 'Upload without an exact reservation is denied')
  }
}
// Exercise a persisted but unfinished upload and its permitted cleanup route.
const cleanupSource = fixtures.files[0]
const cleanupBytes = readFileSync(cleanupSource.path)
const abandoned = await rpc(a, 'pharmassist_reserve_personal_document', { hmr_id: folder.hmrId, kind: 'other', file_name: 'TEST-abandoned.pdf', mime_type: 'application/pdf', size_bytes: cleanupBytes.length, request_id: randomUUID() })
state.documents.push({ ...abandoned, ownerId: fixtures.accounts[0].id }); checkpoint()
const abandonedUpload = await a.storage.from(abandoned.bucket).upload(abandoned.path, new Blob([cleanupBytes], { type: 'application/pdf' }), { contentType: 'application/pdf', upsert: false })
assert(!abandonedUpload.error, `Abandonment fixture upload failed: ${abandonedUpload.error?.message || ''}`)
assert.equal((await rpc(a, 'pharmassist_abandon_personal_upload', { document_id: abandoned.documentId })).status, 'abandoned')
const abandonedRemoval = await a.storage.from(abandoned.bucket).remove([abandoned.path])
assert(!abandonedRemoval.error, `Abandoned upload removal failed: ${abandonedRemoval.error?.message || ''}`)
assert.equal(abandonedRemoval.data.length, 1)
pass('Abandoned upload bytes are removed through the authenticated Storage API')
await rejected(await a.storage.from(abandoned.bucket).upload(abandoned.path, new Blob([cleanupBytes], { type: 'application/pdf' }), { contentType: 'application/pdf', upsert: false }), 'A late upload cannot reuse an abandoned reservation')

const mismatch = await rpc(a, 'pharmassist_reserve_personal_document', { hmr_id: folder.hmrId, kind: 'other', file_name: 'TEST-mismatch.pdf', mime_type: 'application/pdf', size_bytes: cleanupBytes.length + 1, request_id: randomUUID() })
state.documents.push({ ...mismatch, ownerId: fixtures.accounts[0].id }); checkpoint()
const mismatchUpload = await a.storage.from(mismatch.bucket).upload(mismatch.path, new Blob([cleanupBytes], { type: 'application/pdf' }), { contentType: 'application/pdf', upsert: false })
assert(!mismatchUpload.error, `Mismatch fixture upload failed: ${mismatchUpload.error?.message || ''}`)
assert.equal((await rpc(a, 'pharmassist_finalize_personal_document', { document_id: mismatch.documentId })).status, 'rejected')
await rejected(await a.storage.from(mismatch.bucket).download(mismatch.path), 'A file with mismatched byte metadata cannot be downloaded as saved')
const mismatchRemoval = await a.storage.from(mismatch.bucket).remove([mismatch.path])
assert(!mismatchRemoval.error && mismatchRemoval.data.length === 1, 'Rejected object cleanup failed')
pass('Mismatched uploads are rejected and can be cleaned up')

for (const [overrides, label] of [
  [{ file_name: 'TEST-script.html', mime_type: 'text/html' }, 'Unsupported HTML type is rejected'],
  [{ size_bytes: 20 * 1024 * 1024 + 1 }, 'Oversized file reservation is rejected'],
  [{ size_bytes: 0 }, 'Empty file reservation is rejected'],
  [{ kind: 'unknown' }, 'Unknown document category is rejected'],
]) {
  await rejected(await a.rpc('pharmassist_reserve_personal_document', { hmr_id: folder.hmrId, kind: 'report', file_name: 'TEST-check.pdf', mime_type: 'application/pdf', size_bytes: 20, request_id: randomUUID(), ...overrides }), label)
}
const workspace = await rpc(a, 'pharmassist_personal_workspace')
assert.equal(workspace.documents.filter(doc => doc.hmrId === folder.hmrId && doc.status === 'ready').length, 4)
assert.deepEqual(new Set(workspace.documents.filter(doc => doc.hmrId === folder.hmrId).map(doc => doc.kind)), new Set(['other', 'consent', 'referral', 'report']))
pass('All four document categories persist in the owner workspace')
const other = await rpc(b, 'pharmassist_personal_workspace')
assert.equal(other.documents.length, 0)
pass('Other account document workspace remains empty')
console.log(JSON.stringify({ phase: 'live_storage', checksPassed: state.checks.length, categories: 4, byteIntegrity: true, checks: state.checks, fixtureState: fixtures.statePath }, null, 2))
