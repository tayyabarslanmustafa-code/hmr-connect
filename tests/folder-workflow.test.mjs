import test from 'node:test'
import assert from 'node:assert/strict'
import { canPreviewDocument, documentReviewVersion, folderWorkflow, isDocumentReviewed } from '../src/folder-workflow.js'

const reviewedAt = '2026-12-10T02:00:00Z'
const doc = (kind, options = {}) => ({ id: kind, hmrId: 'folder-a', kind, status: 'ready', fileName: `${kind}.pdf`, mimeType: 'application/pdf', createdAt: '2026-12-10T01:00:00Z', reviewedAt: null, reviewVersion: 0, ...options })
const required = () => ['referral', 'consent', 'report'].map(kind => doc(kind))

test('an empty or unknown folder never claims reviewed and starts with a referral', () => {
  for (const result of [folderWorkflow([], 'folder-a'), folderWorkflow(required(), 'folder-b'), folderWorkflow(required())]) {
    assert.equal(result.nextAction.kind, 'referral')
    assert.equal(result.readyDocuments.length, 0)
    assert.deepEqual(result.categories.map(item => item.status), ['missing', 'missing', 'missing', 'missing'])
  }
})
test('only ready files in the requested folder contribute to a checklist', () => {
  const files = [doc('referral', { status: 'reserved', reviewedAt }), doc('consent', { status: 'rejected' }), doc('report', { status: 'abandoned' }), doc('other', { hmrId: 'folder-b', reviewedAt }), doc('unknown')]
  assert.equal(folderWorkflow(files, 'folder-a').readyDocuments.length, 0)
})
test('primary missing-file sequence is referral, consent, report; supporting files stay secondary', () => {
  assert.equal(folderWorkflow([doc('referral')], 'folder-a').nextAction.kind, 'consent')
  const files = [doc('referral'), doc('consent')]
  const result = folderWorkflow(files, 'folder-a')
  assert.equal(result.nextAction.kind, 'report')
  assert.equal(result.optionalAction.kind, 'other'); assert.equal(result.optionalAction.optional, true)
  assert.equal(folderWorkflow([...files, doc('other')], 'folder-a').nextAction.kind, 'report')
})
test('missing optional supporting documents do not block review or the current-files-reviewed state', () => {
  const files = required()
  assert.equal(folderWorkflow(files, 'folder-a').nextAction.type, 'review')
  const result = folderWorkflow(files.map(file => ({ ...file, reviewedAt, reviewVersion: 1 })), 'folder-a')
  assert.equal(result.categories.find(item => item.id === 'other').status, 'missing')
  assert.equal(result.nextAction.type, 'reviewed')
  assert.equal(result.nextAction.title, 'All current files reviewed')
})
test('Uploaded is separate from an explicit review and every file must be reviewed', () => {
  const files = [doc('referral', { id: 'old', reviewedAt, reviewVersion: 1 }), doc('referral', { id: 'new', createdAt: '2026-12-10T02:00:00Z' })]
  let category = folderWorkflow(files, 'folder-a').categories[0]
  assert.equal(category.status, 'uploaded'); assert.equal(category.reviewedCount, 1); assert.equal(category.count, 2)
  category = folderWorkflow(files.map(file => ({ ...file, reviewedAt, reviewVersion: 1 })), 'folder-a').categories[0]
  assert.equal(category.status, 'reviewed')
  assert.equal(isDocumentReviewed(doc('consent', { reviewed: true })), false)
  assert.equal(isDocumentReviewed(doc('consent', { reviewedAt: 'not a timestamp' })), false)
  assert.equal(isDocumentReviewed(doc('consent', { status: 'reserved', reviewedAt })), false)
})
test('primary file is latest unreviewed before latest reviewed, with deterministic ties', () => {
  const files = [doc('referral', { id: 'new-reviewed', reviewedAt, createdAt: '2026-12-10T05:00:00Z' }), doc('referral', { id: 'z-unreviewed', createdAt: '2026-12-10T03:00:00Z' }), doc('referral', { id: 'a-unreviewed', createdAt: '2026-12-10T03:00:00Z' })]
  assert.equal(folderWorkflow(files, 'folder-a').categories[0].primaryDocument.id, 'a-unreviewed')
  assert.equal(folderWorkflow([...files].reverse(), 'folder-a').categories[0].primaryDocument.id, 'a-unreviewed')
  assert.equal(folderWorkflow(files.map(file => ({ ...file, reviewedAt })), 'folder-a').categories[0].primaryDocument.id, 'new-reviewed')
})
test('a newly uploaded unreviewed file returns its category and next action to review', () => {
  const files = required().map(file => ({ ...file, reviewedAt, reviewVersion: 1 }))
  const result = folderWorkflow([...files, doc('consent', { id: 'new-consent', createdAt: '2026-12-10T04:00:00Z' })], 'folder-a')
  assert.equal(result.categories[1].status, 'uploaded')
  assert.equal(result.nextAction.kind, 'consent'); assert.equal(result.nextAction.document.id, 'new-consent')
})
test('legacy review versions default to zero and preview eligibility excludes Word or unfinished files', () => {
  assert.equal(documentReviewVersion({}), 0); assert.equal(documentReviewVersion({ reviewVersion: 3 }), 3)
  for (const mimeType of ['application/pdf', 'image/jpeg', 'image/png']) assert.equal(canPreviewDocument(doc('report', { mimeType })), true)
  assert.equal(canPreviewDocument(doc('report', { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })), false)
  assert.equal(canPreviewDocument(doc('report', { status: 'reserved' })), false)
})
test('deriving workflow leaves source arrays and records unchanged', () => {
  const files = required().map(file => Object.freeze(file)); Object.freeze(files)
  const before = JSON.stringify(files)
  const result = folderWorkflow(files, 'folder-a')
  assert.equal(JSON.stringify(files), before); assert.notEqual(result.readyDocuments, files)
})
