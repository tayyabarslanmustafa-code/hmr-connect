import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, STATUS, DEMO_USERS, createInitialState, visibleCases, canAccessCase, applyCommand } from '../src/workflow.js';

const NOW = '2026-12-10T00:00:00.000Z';
const LATER = '2026-12-10T01:00:00.000Z';
const initial = () => createInitialState(NOW);
const get = (state, id) => state.cases.find((record) => record.id === id);
const command = (state, type, caseId, payload = {}) => ({ type, caseId, expectedVersion: get(state, caseId)?.version, payload });
const apply = (state, actorId, type, caseId, payload = {}) => applyCommand(state, actorId, command(state, type, caseId, payload), LATER);
const hasCode = (code) => (error) => error.code === code;
const referral = (overrides = {}) => ({ program: 'HMR', patientName: 'TEST Casey Example', postcode: '3023', referralDate: '2026-12-09', reason: 'Fictional referral for workflow testing.', consent: 'documented', originalReferral: true, ...overrides });

function deepFreeze(object) {
  Object.freeze(object);
  for (const child of Object.values(object)) if (child && typeof child === 'object' && !Object.isFrozen(child)) deepFreeze(child);
  return object;
}

test('initial state is serialisable, synthetic and independently created', () => {
  const state = initial();
  assert.equal(state.schemaVersion, 1);
  assert.equal(state.mode, 'synthetic');
  assert.equal(state.cases.length, 6);
  assert.equal(state.pharmacists.length, 3);
  assert.equal(DEMO_USERS.filter((user) => user.role === ROLES.CLINIC).length, 2);
  assert.ok(state.cases.every((record) => record.patientName.startsWith('TEST ')));
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
  state.users[0].name = 'Modified';
  assert.equal(initial().users[0].name, 'Demo administrator');
  assert.equal(DEMO_USERS[0].name, 'Demo administrator');
});

test('case visibility is clinic-scoped and assignment-scoped', () => {
  const state = initial();
  assert.equal(visibleCases(state, 'admin-1').length, 6);
  assert.equal(visibleCases(state, 'clinic-1').length, 4);
  assert.equal(visibleCases(state, 'clinic-2').length, 2);
  assert.deepEqual(visibleCases(state, 'pharm-1').map((record) => record.id), ['PA-1003', 'PA-1005']);
  assert.deepEqual(visibleCases(state, 'pharm-2').map((record) => record.id), ['PA-1004']);
  assert.deepEqual(visibleCases(state, 'pending-1'), []);
  assert.deepEqual(visibleCases(state, 'unknown'), []);
  assert.equal(canAccessCase(state, 'clinic-2', 'PA-1001'), false);
  assert.equal(canAccessCase(state, 'pharm-2', 'PA-1003'), false);
});

test('other clinics, unassigned pharmacists and pending accounts cannot mutate a case', () => {
  for (const actorId of ['clinic-2', 'pharm-2', 'pending-1']) {
    const state = initial();
    const before = structuredClone(state);
    assert.throws(() => apply(state, actorId, 'ADD_NOTE', 'PA-1003', { text: 'Not allowed' }), hasCode('FORBIDDEN'));
    assert.deepEqual(state, before);
  }
  const state = initial();
  assert.throws(() => apply(state, 'clinic-1', 'MARK_READY', 'PA-1001'), hasCode('FORBIDDEN'));
  assert.throws(() => apply(state, 'admin-1', 'ACCEPT', 'PA-1003'), hasCode('FORBIDDEN'));
});

test('clinic creates its own referral; admin must select a recognised clinic', () => {
  const state = initial();
  const created = applyCommand(state, 'clinic-1', { type: 'CREATE_REFERRAL', payload: referral() }, LATER);
  const record = get(created, 'PA-1007');
  assert.equal(record.clinicId, 'clinic-1');
  assert.equal(record.status, STATUS.RECEIVED);
  assert.equal(record.version, 1);
  assert.equal(created.audit.at(-1).before, null);
  assert.equal(created.audit.at(-1).actorId, 'clinic-1');
  assert.throws(() => applyCommand(state, 'clinic-1', { type: 'CREATE_REFERRAL', payload: referral({ clinicId: 'clinic-2' }) }, LATER), hasCode('FORBIDDEN'));
  assert.throws(() => applyCommand(state, 'admin-1', { type: 'CREATE_REFERRAL', payload: referral() }, LATER), hasCode('VALIDATION_ERROR'));
  const adminCreated = applyCommand(state, 'admin-1', { type: 'CREATE_REFERRAL', payload: referral({ clinicId: 'clinic-2' }) }, LATER);
  assert.equal(get(adminCreated, 'PA-1007').clinicId, 'clinic-2');
  assert.throws(() => applyCommand(state, 'pharm-1', { type: 'CREATE_REFERRAL', payload: referral() }, LATER), hasCode('FORBIDDEN'));
});

test('intake validates synthetic names, dates, postcodes, reasons and RMMR facilities', () => {
  const invalid = [
    { patientName: 'A real patient' },
    { postcode: 'ABC1' },
    { postcode: '302' },
    { referralDate: '2026-02-30' },
    { referralDate: '10/12/2026' },
    { reason: ' ' },
    { consent: 'yes' },
    { originalReferral: 'true' },
    { program: 'RMMR', facilityName: '' },
    { program: 'INVALID' },
  ];
  for (const fields of invalid) assert.throws(() => applyCommand(initial(), 'clinic-1', { type: 'CREATE_REFERRAL', payload: referral(fields) }, LATER), hasCode('VALIDATION_ERROR'));
  const created = applyCommand(initial(), 'clinic-1', { type: 'CREATE_REFERRAL', payload: referral({ program: 'RMMR', facilityName: 'TEST Residential Home' }) }, LATER);
  assert.equal(get(created, 'PA-1007').facilityName, 'TEST Residential Home');
});

test('missing consent/evidence prevents readiness until recorded and retains the information request note', () => {
  let state = apply(initial(), 'admin-1', 'REQUEST_INFORMATION', 'PA-1001', { reason: 'Please confirm the fictional documents.' });
  assert.equal(get(state, 'PA-1001').status, STATUS.NEEDS_INFORMATION);
  assert.equal(get(state, 'PA-1001').notes[0].kind, 'information_request');
  const before = structuredClone(state);
  assert.throws(() => apply(state, 'admin-1', 'MARK_READY', 'PA-1006'), hasCode('VALIDATION_ERROR'));
  assert.deepEqual(state, before);
  state = apply(state, 'admin-1', 'MARK_READY', 'PA-1006', { consent: 'documented', originalReferral: true });
  assert.equal(get(state, 'PA-1006').status, STATUS.READY_TO_ASSIGN);
  assert.equal(get(state, 'PA-1006').informationRequest, null);
  assert.equal(state.audit.at(-1).before.consent, 'pending');
  assert.equal(state.audit.at(-1).after.consent, 'documented');
});

test('allocation requires ready status and an approved pharmacist', () => {
  const state = initial();
  assert.throws(() => apply(state, 'admin-1', 'ASSIGN', 'PA-1001', { pharmacistId: 'pharm-1' }), hasCode('INVALID_TRANSITION'));
  for (const pharmacistId of ['pending-1', 'clinic-1', 'unknown']) assert.throws(() => apply(state, 'admin-1', 'ASSIGN', 'PA-1002', { pharmacistId }), hasCode('VALIDATION_ERROR'));
  const allocated = apply(state, 'admin-1', 'ASSIGN', 'PA-1002', { pharmacistId: 'pharm-2' });
  assert.equal(get(allocated, 'PA-1002').status, STATUS.ALLOCATED);
  assert.equal(get(allocated, 'PA-1002').assignmentHistory.length, 1);
  assert.equal(canAccessCase(allocated, 'pharm-2', 'PA-1002'), true);
});

test('decline returns the case to allocation and reassignment retains the old history and reason', () => {
  let state = initial();
  assert.throws(() => apply(state, 'pharm-1', 'DECLINE', 'PA-1003', { reason: '' }), hasCode('VALIDATION_ERROR'));
  state = apply(state, 'pharm-1', 'DECLINE', 'PA-1003', { reason: 'Demo availability has changed.' });
  assert.equal(get(state, 'PA-1003').status, STATUS.READY_TO_ASSIGN);
  assert.equal(get(state, 'PA-1003').assignedTo, null);
  assert.equal(canAccessCase(state, 'pharm-1', 'PA-1003'), false);
  const originalAssignment = structuredClone(get(state, 'PA-1003').assignmentHistory[0]);
  state = apply(state, 'admin-1', 'ASSIGN', 'PA-1003', { pharmacistId: 'pharm-2' });
  const history = get(state, 'PA-1003').assignmentHistory;
  assert.equal(history.length, 2);
  assert.deepEqual(history[0], originalAssignment);
  assert.equal(history[0].declineReason, 'Demo availability has changed.');
  assert.equal(history[1].pharmacistId, 'pharm-2');
  assert.equal(get(state, 'PA-1003').notes[0].kind, 'decline');
});

test('only assigned approved pharmacist can accept and start a review in order', () => {
  let state = initial();
  assert.throws(() => apply(state, 'pharm-1', 'START_REVIEW', 'PA-1003'), hasCode('INVALID_TRANSITION'));
  assert.throws(() => apply(state, 'pharm-2', 'ACCEPT', 'PA-1003'), hasCode('FORBIDDEN'));
  state = apply(state, 'pharm-1', 'ACCEPT', 'PA-1003');
  assert.equal(get(state, 'PA-1003').assignmentHistory[0].acceptedAt, LATER);
  state = apply(state, 'pharm-1', 'START_REVIEW', 'PA-1003');
  assert.equal(get(state, 'PA-1003').status, STATUS.IN_PROGRESS);
  assert.equal(get(state, 'PA-1003').reviewStartedAt, LATER);
  assert.throws(() => apply(state, 'pharm-1', 'DECLINE', 'PA-1003', { reason: 'Too late for decline.' }), hasCode('INVALID_TRANSITION'));
});

test('cancellation is limited to admin/own clinic before acceptance and requires a reason', () => {
  const state = initial();
  assert.throws(() => apply(state, 'clinic-1', 'CANCEL', 'PA-1001', { reason: '' }), hasCode('VALIDATION_ERROR'));
  assert.throws(() => apply(state, 'clinic-2', 'CANCEL', 'PA-1001', { reason: 'No access' }), hasCode('FORBIDDEN'));
  assert.throws(() => apply(state, 'pharm-1', 'CANCEL', 'PA-1003', { reason: 'No permission' }), hasCode('FORBIDDEN'));
  assert.throws(() => apply(state, 'admin-1', 'CANCEL', 'PA-1004', { reason: 'Already accepted' }), hasCode('INVALID_TRANSITION'));
  const cancelled = apply(state, 'clinic-1', 'CANCEL', 'PA-1003', { reason: 'Fictional referral withdrawn.' });
  assert.equal(get(cancelled, 'PA-1003').status, STATUS.CANCELLED);
  assert.equal(get(cancelled, 'PA-1003').assignmentHistory[0].cancelledAt, LATER);
  assert.equal(get(cancelled, 'PA-1003').cancellationReason, 'Fictional referral withdrawn.');
  assert.throws(() => apply(cancelled, 'pharm-1', 'ACCEPT', 'PA-1003'), hasCode('INVALID_TRANSITION'));
});

test('cancelling after a decline preserves the completed assignment history', () => {
  const declined = apply(initial(), 'pharm-1', 'DECLINE', 'PA-1003', { reason: 'Fictional schedule conflict.' });
  const declinedHistory = structuredClone(get(declined, 'PA-1003').assignmentHistory);
  const cancelled = apply(declined, 'admin-1', 'CANCEL', 'PA-1003', { reason: 'Fictional referral withdrawn.' });
  assert.equal(get(cancelled, 'PA-1003').status, STATUS.CANCELLED);
  assert.equal(get(cancelled, 'PA-1003').assignedTo, null);
  assert.deepEqual(get(cancelled, 'PA-1003').assignmentHistory, declinedHistory);
  assert.equal(declinedHistory[0].declinedAt, LATER);
  assert.equal(declinedHistory[0].cancelledAt, null);

  const reassigned = apply(declined, 'admin-1', 'ASSIGN', 'PA-1003', { pharmacistId: 'pharm-2' });
  const cancelledAgain = apply(reassigned, 'admin-1', 'CANCEL', 'PA-1003', { reason: 'Fictional referral withdrawn.' });
  const history = get(cancelledAgain, 'PA-1003').assignmentHistory;
  assert.deepEqual(history[0], declinedHistory[0]);
  assert.equal(history[1].pharmacistId, 'pharm-2');
  assert.equal(history[1].cancelledAt, LATER);
});

test('stale and missing versions cannot overwrite edits or append misleading audit events', () => {
  const state = initial();
  const pendingCommand = command(state, 'ADD_NOTE', 'PA-1001', { text: 'Stale note' });
  const newer = apply(state, 'clinic-1', 'ADD_NOTE', 'PA-1001', { text: 'First note' });
  const snapshot = structuredClone(newer);
  assert.throws(() => applyCommand(newer, 'admin-1', pendingCommand, LATER), hasCode('VERSION_CONFLICT'));
  assert.throws(() => applyCommand(newer, 'admin-1', { type: 'ADD_NOTE', caseId: 'PA-1001', payload: { text: 'No version' } }, LATER), hasCode('VALIDATION_ERROR'));
  assert.deepEqual(newer, snapshot);
  assert.equal(newer.audit.length, state.audit.length + 1);
  assert.equal(newer.revision, state.revision + 1);
});

test('successful commands preserve immutable inputs and earlier audit events', () => {
  const state = deepFreeze(initial());
  const request = deepFreeze(command(state, 'ADD_NOTE', 'PA-1001', { text: 'A synthetic note.' }));
  const result = applyCommand(state, 'clinic-1', request, LATER);
  assert.equal(get(state, 'PA-1001').notes.length, 0);
  assert.equal(get(result, 'PA-1001').notes.length, 1);
  assert.equal(get(result, 'PA-1001').version, 2);
  assert.deepEqual(result.audit.slice(0, state.audit.length), state.audit);
  assert.equal(result.audit.at(-1).timestamp, LATER);
  assert.equal(result.audit.at(-1).action, 'ADD_NOTE');
  assert.equal(result.audit.at(-1).before.noteCount, 0);
  assert.equal(result.audit.at(-1).after.noteCount, 1);
});

test('created IDs remain unique, including when a persisted counter trails existing IDs', () => {
  let state = initial();
  state.nextIds.case = 1001;
  state.nextIds.audit = 1;
  state = applyCommand(state, 'clinic-1', { type: 'CREATE_REFERRAL', payload: referral() }, LATER);
  state = applyCommand(state, 'clinic-1', { type: 'CREATE_REFERRAL', payload: referral({ patientName: 'TEST Morgan Sample' }) }, LATER);
  assert.equal(new Set(state.cases.map((record) => record.id)).size, state.cases.length);
  assert.equal(new Set(state.audit.map((entry) => entry.id)).size, state.audit.length);
  assert.equal(get(state, 'PA-1008').patientName, 'TEST Morgan Sample');
});

test('unsupported persisted schema and unknown actions fail without changing state', () => {
  const state = initial();
  assert.throws(() => applyCommand({ ...state, schemaVersion: 2 }, 'admin-1', { type: 'CREATE_REFERRAL', payload: referral() }, LATER), hasCode('INVALID_STATE'));
  assert.throws(() => applyCommand(state, 'admin-1', { type: 'PAY_CLAIM' }, LATER), hasCode('VALIDATION_ERROR'));
  assert.throws(() => applyCommand(state, 'unknown', { type: 'CREATE_REFERRAL', payload: referral() }, LATER), hasCode('FORBIDDEN'));
});
