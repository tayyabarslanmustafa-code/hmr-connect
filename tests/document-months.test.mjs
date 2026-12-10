import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { DOCUMENT_TIME_ZONE, documentSavedDate, documentMonthKey, groupDocumentsByMonth } from '../src/document-months.js'

const doc = (id, finalizedAt, options = {}) => ({ id, status: 'ready', finalizedAt, createdAt: '2026-10-01T00:00:00Z', ...options })
const ids = groups => groups.map(group => [group.key, group.documents.map(document => document.id)])

test('Melbourne month and year boundaries use the saved instant, including the exact midnight transition', () => {
  assert.equal(DOCUMENT_TIME_ZONE, 'Australia/Melbourne')
  assert.equal(documentMonthKey(doc('before-month', '2026-11-30T12:59:59.999Z')), '2026-11')
  assert.equal(documentMonthKey(doc('next-month', '2026-11-30T13:00:00Z')), '2026-12')
  assert.equal(documentMonthKey(doc('before-year', '2026-12-31T12:59:59Z')), '2026-12')
  assert.equal(documentMonthKey(doc('next-year', '2026-12-31T13:00:00Z')), '2027-01')
})

test('DST changes and winter boundaries use Melbourne offsets rather than a fixed offset', () => {
  assert.equal(documentMonthKey(doc('winter-before', '2026-06-30T13:59:59Z')), '2026-06')
  assert.equal(documentMonthKey(doc('winter-next', '2026-06-30T14:00:00Z')), '2026-07')
  assert.equal(documentMonthKey(doc('summer-before', '2026-03-31T12:59:59Z')), '2026-03')
  assert.equal(documentMonthKey(doc('summer-next', '2026-03-31T13:00:00Z')), '2026-04')
  const values = [doc('after-fall', '2026-04-04T16:00:00Z'), doc('before-fall', '2026-04-04T15:59:59Z'), doc('after-spring', '2026-10-03T16:00:00Z'), doc('before-spring', '2026-10-03T15:59:59Z')]
  assert.deepEqual(ids(groupDocumentsByMonth(values)), [['2026-10', ['after-spring', 'before-spring']], ['2026-04', ['after-fall', 'before-fall']]])
})

test('finalizedAt wins over the upload reservation date, with valid creation as a fallback', () => {
  const saved = doc('saved', '2026-12-01T00:10:00+11:00', { createdAt: '2026-11-30T10:00:00Z' })
  assert.equal(documentSavedDate(saved), saved.finalizedAt)
  assert.equal(documentMonthKey(saved), '2026-12')
  for (const finalizedAt of [null, undefined, '', 'invalid', 0, '2026-02-30T00:00:00Z', '2026-12-01T00:00:00']) {
    const fallback = doc('fallback', finalizedAt, { createdAt: '2026-11-30T13:00:00Z' })
    assert.equal(documentSavedDate(fallback), fallback.createdAt)
    assert.equal(documentMonthKey(fallback), '2026-12')
  }
})

test('invalid or absent timestamps remain explicit undated records rather than epoch or current dates', () => {
  const files = [doc('z', 'not a date', { createdAt: 'invalid' }), doc('a', null, { createdAt: null })]
  for (const document of [...files, null, {}]) {
    assert.equal(documentSavedDate(document), null)
    assert.equal(documentMonthKey(document), 'undated')
  }
  assert.deepEqual(groupDocumentsByMonth(files), [{ key: 'undated', label: 'Date unavailable', documents: [files[1], files[0]] }])
  for (const value of ['2026-13-01T00:00:00Z', '2026-11-31T00:00:00Z', '2026-12-01T24:01:00Z', '2026-12-01T00:60:00Z', '2026-12-01', '2026-12-01T00:00:00+99:00']) assert.equal(documentSavedDate(doc('invalid', value, { createdAt: null })), null)
  assert.equal(documentMonthKey(doc('leap', '2028-02-29T00:00:00Z')), '2028-02')
})

test('groups are newest first, retain year identity, and place undated after all dated groups', () => {
  const files = [doc('old-dec', '2025-12-15T00:00:00Z'), doc('undated', null, { createdAt: null }), doc('jan', '2026-01-10T00:00:00Z'), doc('new-dec', '2026-12-15T00:00:00Z')]
  const groups = groupDocumentsByMonth(files)
  assert.deepEqual(ids(groups), [['2026-12', ['new-dec']], ['2026-01', ['jan']], ['2025-12', ['old-dec']], ['undated', ['undated']]])
  assert.deepEqual(groups.map(group => group.label), ['December 2026', 'January 2026', 'December 2025', 'Date unavailable'])
})

test('rows are newest first by instant, with deterministic ID ties independent of input order', () => {
  const files = [doc('z-tie', '2026-12-10T01:00:00Z'), doc('newest', '2026-12-11T00:00:00Z'), doc('oldest', '2026-12-09T23:00:00Z'), doc('a-tie', '2026-12-10T12:00:00+11:00')]
  const expected = [['2026-12', ['newest', 'a-tie', 'z-tie', 'oldest']]]
  assert.deepEqual(ids(groupDocumentsByMonth(files)), expected)
  assert.deepEqual(ids(groupDocumentsByMonth([...files].reverse())), expected)
  const precise = [doc('a-earlier', '2026-12-10T01:00:00.123001Z'), doc('z-later', '2026-12-10T01:00:00.123002Z')]
  assert.deepEqual(ids(groupDocumentsByMonth(precise)), [['2026-12', ['z-later', 'a-earlier']]])
})

test('only ready files are grouped and every source record appears exactly once without mutation', () => {
  const files = Object.freeze([
    doc('november', '2026-11-20T00:00:00Z'), doc('december', '2026-12-20T00:00:00Z'),
    ...['reserved', 'rejected', 'abandoned'].map(status => doc(status, '2026-12-20T01:00:00Z', { status })),
  ].map(Object.freeze))
  const before = JSON.stringify(files), groups = groupDocumentsByMonth(files), flattened = groups.flatMap(group => group.documents)
  assert.equal(JSON.stringify(files), before)
  assert.deepEqual(flattened.map(document => document.id), ['december', 'november'])
  assert.equal(new Set(flattened).size, flattened.length)
  assert.equal(flattened[0], files[1]); assert.equal(flattened[1], files[0])
  assert.notEqual(groups[0].documents, files)
  for (const input of [undefined, null, [], [null, {}, { status: 'reserved' }]]) assert.deepEqual(groupDocumentsByMonth(input), [])
})

test('the same records produce identical keys, labels and order under different host timezones', () => {
  const moduleUrl = new URL('../src/document-months.js', import.meta.url).href
  const script = `import {groupDocumentsByMonth} from ${JSON.stringify(moduleUrl)}; const files = ${JSON.stringify([doc('boundary', '2026-11-30T13:00:00Z'), doc('winter', '2026-06-30T14:00:00Z'), doc('ambiguous', '2026-12-01T00:00:00', { createdAt: null })])}; process.stdout.write(JSON.stringify(groupDocumentsByMonth(files)))`
  const outputs = ['UTC', 'America/Los_Angeles', 'Asia/Tokyo'].map(timeZone => execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ: timeZone }, encoding: 'utf8' }))
  assert.equal(outputs[0], outputs[1]); assert.equal(outputs[1], outputs[2])
  assert.deepEqual(JSON.parse(outputs[0]).map(group => group.key), ['2026-12', '2026-07', 'undated'])
})
