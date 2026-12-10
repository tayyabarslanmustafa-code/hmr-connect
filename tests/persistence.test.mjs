import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, applyCommand } from '../src/workflow.js';
import { isSavedState, parseSavedState } from '../src/persistence.js';

const NOW = '2026-12-10T00:00:00.000Z';
const seed = () => createInitialState(NOW);

test('canonical data survives a local-storage round trip', () => {
  const state = seed();
  assert.equal(isSavedState(state), true);
  assert.deepEqual(parseSavedState(JSON.stringify(state)), state);
});

test('ordinary workflow changes retain a supported storage shape', () => {
  let state = seed();
  const act = (actor, type, id, payload = {}) => {
    const item = state.cases.find(record => record.id === id);
    state = applyCommand(state, actor, { type, caseId: id, expectedVersion: item?.version, payload }, NOW);
    assert.equal(isSavedState(state), true, `${type} should remain loadable`);
  };
  act('clinic-1', 'CREATE_REFERRAL', undefined, {
    patientName: 'TEST Casey Example', program: 'RMMR', postcode: '3023',
    referralDate: '2026-12-10', reason: 'Fictional review request.',
    consent: 'pending', originalReferral: false, facilityName: 'TEST Garden Residence',
  });
  const id = state.cases.at(-1).id;
  act('admin-1', 'REQUEST_INFORMATION', id, { reason: 'Please confirm fictional evidence.' });
  act('clinic-1', 'ADD_NOTE', id, { text: 'Fictional evidence reviewed.' });
  act('admin-1', 'MARK_READY', id, { consent: 'documented', originalReferral: true });
  act('admin-1', 'ASSIGN', id, { pharmacistId: 'pharm-1' });
  act('pharm-1', 'DECLINE', id, { reason: 'Unavailable in this scenario.' });
  act('admin-1', 'ASSIGN', id, { pharmacistId: 'pharm-2' });
  act('pharm-2', 'ACCEPT', id);
  act('pharm-2', 'START_REVIEW', id);
  act('clinic-1', 'CANCEL', 'PA-1001', { reason: 'Test referral no longer required.' });
  assert.deepEqual(parseSavedState(JSON.stringify(state)), state);
});

test('malformed JSON, absent storage and old formats are rejected without throwing', () => {
  for (const raw of [null, undefined, '', '{', 'null', '[]', '42', '{"schemaVersion":0}']) {
    assert.doesNotThrow(() => parseSavedState(raw));
    assert.equal(parseSavedState(raw), null);
  }
  for (const value of [null, undefined, [], 3, {}, { schemaVersion: 1 }]) {
    assert.doesNotThrow(() => isSavedState(value));
    assert.equal(isSavedState(value), false);
  }
});

test('missing createdAt cannot pass validation and crash referral sorting', () => {
  const state = seed();
  delete state.cases[0].createdAt;
  assert.equal(isSavedState(state), false);
  assert.equal(parseSavedState(JSON.stringify(state)), null);
});

test('rendered values and workflow histories are validated before use', () => {
  const corruptions = [
    state => { state.cases[0].createdAt = 'not a date'; },
    state => { state.cases[0].patientName = { text: 'TEST Example' }; },
    state => { state.cases[0].reason = ['unexpected']; },
    state => { state.cases[0].referralDate = '2026-02-30'; },
    state => { state.cases[2].assignmentHistory = []; },
    state => { state.cases[2].assignmentHistory[0].pharmacistId = 'pending-1'; },
    state => { state.cases[0].notes = [null]; },
    state => { state.audit[0].action = {}; },
    state => { state.audit[0].details.reason = {}; },
    state => { state.audit[0].details.pharmacistId = ['pharm-1']; },
    state => { state.audit[0].timestamp = 123; },
    state => { state.users[0].role = 'unknown'; },
    state => { state.users[0].name = {}; },
    state => { state.users[1] = state.users[0]; },
    state => { state.pharmacists[0].postcodes = {}; },
    state => { state.pharmacists[0].name = null; },
    state => { state.pharmacists[2].approvalStatus = 'approved'; },
    state => { state.nextIds.case = Number.MAX_SAFE_INTEGER; },
  ];
  for (const corrupt of corruptions) {
    const state = seed();
    corrupt(state);
    assert.doesNotThrow(() => isSavedState(state));
    assert.equal(isSavedState(state), false, String(corrupt));
    assert.equal(parseSavedState(JSON.stringify(state)), null, String(corrupt));
  }
});

test('duplicate record and history identifiers are rejected', () => {
  const duplicatedCase = seed();
  duplicatedCase.cases.push(structuredClone(duplicatedCase.cases[0]));
  assert.equal(isSavedState(duplicatedCase), false);
  const duplicatedAudit = seed();
  duplicatedAudit.audit.push(structuredClone(duplicatedAudit.audit[0]));
  assert.equal(isSavedState(duplicatedAudit), false);
});
