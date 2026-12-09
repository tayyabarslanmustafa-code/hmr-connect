/**
 * Pharmassist workflow demo domain.
 *
 * This module operates on synthetic browser-local data. Its permissions model
 * demonstrates intended product behaviour; it is not authentication, server-side
 * authorisation, a clinical rules engine, or evidence of a real referral/delivery.
 */

export const ROLES = Object.freeze({
  ADMIN: 'admin',
  CLINIC: 'clinic',
  PHARMACIST: 'pharmacist',
});

export const STATUS = Object.freeze({
  RECEIVED: 'received',
  NEEDS_INFORMATION: 'needs_information',
  READY_TO_ASSIGN: 'ready_to_assign',
  ALLOCATED: 'allocated',
  ACCEPTED: 'accepted',
  IN_PROGRESS: 'in_progress',
  CANCELLED: 'cancelled',
});

export const DEMO_USERS = Object.freeze([
  Object.freeze({ id: 'admin-1', name: 'Demo administrator', role: ROLES.ADMIN }),
  Object.freeze({ id: 'clinic-1', name: 'Dr Sophie Mason · Demo', role: ROLES.CLINIC, clinicId: 'clinic-1', clinicName: 'TEST Westside Medical' }),
  Object.freeze({ id: 'clinic-2', name: 'Dr Arun Malik · Demo', role: ROLES.CLINIC, clinicId: 'clinic-2', clinicName: 'TEST Northside Medical' }),
  Object.freeze({ id: 'pharm-1', name: 'Alex Morgan · Demo', role: ROLES.PHARMACIST, approvalStatus: 'approved' }),
  Object.freeze({ id: 'pharm-2', name: 'Priya Shah · Demo', role: ROLES.PHARMACIST, approvalStatus: 'approved' }),
  Object.freeze({ id: 'pending-1', name: 'Taylor Brooks · Demo', role: ROLES.PHARMACIST, approvalStatus: 'pending' }),
]);

const DAY = 24 * 60 * 60 * 1000;
const BEFORE_ACCEPTED = [STATUS.RECEIVED, STATUS.NEEDS_INFORMATION, STATUS.READY_TO_ASSIGN, STATUS.ALLOCATED];
const INTAKE_STATES = [STATUS.RECEIVED, STATUS.NEEDS_INFORMATION, STATUS.READY_TO_ASSIGN];
const COMMANDS = new Set(['CREATE_REFERRAL', 'REQUEST_INFORMATION', 'MARK_READY', 'ASSIGN', 'ACCEPT', 'DECLINE', 'START_REVIEW', 'CANCEL', 'ADD_NOTE']);

function fail(code, message, details) {
  const error = new Error(message);
  error.name = 'WorkflowError';
  error.code = code;
  if (details !== undefined) error.details = details;
  throw error;
}

function timestamp(value) {
  const date = value === undefined ? new Date() : new Date(value);
  if (!Number.isFinite(date.getTime())) fail('VALIDATION_ERROR', 'A valid action time is required.');
  return date.toISOString();
}

function text(value, label, min = 1, max = 2000) {
  if (typeof value !== 'string') fail('VALIDATION_ERROR', `${label} is required.`);
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    fail('VALIDATION_ERROR', `${label} must contain ${min}–${max} characters.`);
  }
  return trimmed;
}

function isoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    fail('VALIDATION_ERROR', 'Referral date must use YYYY-MM-DD.');
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    fail('VALIDATION_ERROR', 'Referral date must be a real calendar date.');
  }
  return value;
}

function consent(value) {
  if (!['documented', 'pending'].includes(value)) {
    fail('VALIDATION_ERROR', 'Consent must be documented or pending.');
  }
  return value;
}

function evidence(value) {
  if (typeof value !== 'boolean') fail('VALIDATION_ERROR', 'Original referral evidence must be true or false.');
  return value;
}

function actorFor(state, actorId) {
  const actor = state.users?.find((user) => user.id === actorId);
  if (!actor) fail('FORBIDDEN', 'Select a recognised demo user.');
  return actor;
}

function requireRole(actor, allowed) {
  if (!allowed.includes(actor.role)) fail('FORBIDDEN', 'This demo role cannot perform that action.');
}

function requireStatus(record, allowed) {
  if (!allowed.includes(record.status)) fail('INVALID_TRANSITION', 'That action is not available at this stage.');
}

function approvedPharmacist(state, id) {
  const user = state.users.find((item) => item.id === id);
  const profile = state.pharmacists.find((item) => item.id === id);
  return user?.role === ROLES.PHARMACIST && user.approvalStatus === 'approved' && profile?.approvalStatus === 'approved';
}

/** These checks demonstrate UI behaviour only: all data remains local to the demo. */
export function canAccessCase(state, actorId, caseId) {
  const actor = state.users?.find((user) => user.id === actorId);
  const record = state.cases?.find((item) => item.id === caseId);
  if (!actor || !record) return false;
  if (actor.role === ROLES.ADMIN) return true;
  if (actor.role === ROLES.CLINIC) return record.clinicId === actor.clinicId;
  return actor.role === ROLES.PHARMACIST && approvedPharmacist(state, actor.id) && record.assignedTo === actor.id;
}

export function visibleCases(state, actorId) {
  return state.cases.filter((record) => canAccessCase(state, actorId, record.id));
}

function summary(record) {
  if (!record) return null;
  return {
    status: record.status,
    assignedTo: record.assignedTo,
    version: record.version,
    consent: record.consent,
    originalReferral: record.originalReferral,
    noteCount: record.notes.length,
    assignmentCount: record.assignmentHistory.length,
  };
}

function nextId(state, kind, prefix, collection) {
  let number = state.nextIds[kind];
  let id;
  do {
    id = `${prefix}${number++}`;
  } while (collection.some((item) => item.id === id));
  state.nextIds[kind] = number;
  return id;
}

function appendAudit(state, actor, action, record, previous, now, details = {}) {
  state.audit.push({
    id: nextId(state, 'audit', 'AUD-', state.audit),
    actorId: actor.id,
    actorName: actor.name,
    action,
    caseId: record.id,
    timestamp: now,
    before: summary(previous),
    after: summary(record),
    details,
  });
}

function addNote(state, record, actor, value, now, kind = 'note') {
  const allNotes = state.cases.flatMap((item) => item.notes);
  record.notes.push({
    id: nextId(state, 'note', 'NOTE-', allNotes),
    authorId: actor.id,
    authorName: actor.name,
    text: value,
    kind,
    createdAt: now,
  });
}

function validateReferral(state, actor, payload) {
  const program = payload.program;
  if (!['HMR', 'RMMR'].includes(program)) fail('VALIDATION_ERROR', 'Select HMR or RMMR.');
  const patientName = text(payload.patientName, 'Synthetic patient name', 6, 120);
  if (!/^TEST(?:\s|[-_:])/i.test(patientName)) {
    fail('VALIDATION_ERROR', 'Use a fictional name beginning with TEST.');
  }
  const postcode = text(payload.postcode, 'Postcode', 4, 4);
  if (!/^\d{4}$/.test(postcode)) fail('VALIDATION_ERROR', 'Use a four-digit Australian postcode.');
  let clinicId = payload.clinicId;
  if (actor.role === ROLES.CLINIC) {
    if (clinicId && clinicId !== actor.clinicId) fail('FORBIDDEN', 'A clinic can create only its own referrals.');
    clinicId = actor.clinicId;
  }
  const clinic = state.users.find((user) => user.role === ROLES.CLINIC && user.clinicId === clinicId);
  if (!clinic) fail('VALIDATION_ERROR', 'Select a recognised demo clinic.');
  const facilityName = program === 'RMMR' ? text(payload.facilityName, 'Residential facility', 2, 120) : '';
  return {
    program,
    patientName,
    postcode,
    referralDate: isoDate(payload.referralDate),
    clinicId,
    clinicName: clinic.clinicName,
    reason: text(payload.reason, 'Reason for referral', 5, 2000),
    consent: consent(payload.consent),
    originalReferral: evidence(payload.originalReferral),
    facilityName,
  };
}

/**
 * Returns a new serialisable state on success. Nothing in the input is mutated.
 * Command: {type, caseId?, expectedVersion?, payload?}. Every existing-case
 * command requires its current integer version. Domain failures have .code.
 */
export function applyCommand(state, actorId, command, now) {
  if (state?.schemaVersion !== 1) fail('INVALID_STATE', 'This saved demo uses an unsupported schema.');
  if (!command || !COMMANDS.has(command.type)) fail('VALIDATION_ERROR', 'Unknown workflow action.');
  const actor = actorFor(state, actorId);
  const actionTime = timestamp(now);
  const payload = command.payload ?? {};
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    fail('VALIDATION_ERROR', 'Action details must be an object.');
  }

  if (command.type === 'CREATE_REFERRAL') {
    requireRole(actor, [ROLES.ADMIN, ROLES.CLINIC]);
    const fields = validateReferral(state, actor, payload);
    const next = structuredClone(state);
    const record = {
      id: nextId(next, 'case', 'PA-', next.cases),
      ...fields,
      status: STATUS.RECEIVED,
      assignedTo: null,
      version: 1,
      createdAt: actionTime,
      updatedAt: actionTime,
      notes: [],
      assignmentHistory: [],
      informationRequest: null,
      cancellationReason: null,
    };
    next.cases.push(record);
    appendAudit(next, actor, command.type, record, null, actionTime);
    next.revision += 1;
    return next;
  }

  // Check access before reporting whether a particular case exists.
  const existing = state.cases.find((item) => item.id === command.caseId);
  if (!existing) {
    if (actor.role === ROLES.ADMIN) fail('NOT_FOUND', 'That demo referral was not found.');
    fail('FORBIDDEN', 'This demo user cannot access that referral.');
  }
  if (!canAccessCase(state, actorId, existing.id)) fail('FORBIDDEN', 'This demo user cannot access that referral.');
  if (!Number.isInteger(command.expectedVersion)) fail('VALIDATION_ERROR', 'The current referral version is required.');
  if (command.expectedVersion !== existing.version) {
    fail('VERSION_CONFLICT', 'This referral changed. Refresh it before trying again.', { expectedVersion: command.expectedVersion, currentVersion: existing.version });
  }

  const next = structuredClone(state);
  const record = next.cases.find((item) => item.id === existing.id);
  const details = {};

  switch (command.type) {
    case 'REQUEST_INFORMATION': {
      requireRole(actor, [ROLES.ADMIN]);
      requireStatus(record, INTAKE_STATES);
      const reason = text(payload.reason, 'Information request', 3, 2000);
      record.informationRequest = reason;
      record.status = STATUS.NEEDS_INFORMATION;
      addNote(next, record, actor, reason, actionTime, 'information_request');
      details.reason = reason;
      break;
    }
    case 'MARK_READY': {
      requireRole(actor, [ROLES.ADMIN]);
      requireStatus(record, [STATUS.RECEIVED, STATUS.NEEDS_INFORMATION]);
      if ('consent' in payload) record.consent = consent(payload.consent);
      if ('originalReferral' in payload) record.originalReferral = evidence(payload.originalReferral);
      if (record.consent !== 'documented' || record.originalReferral !== true) {
        fail('VALIDATION_ERROR', 'Record synthetic consent and original referral evidence before marking this referral ready.');
      }
      record.informationRequest = null;
      record.status = STATUS.READY_TO_ASSIGN;
      break;
    }
    case 'ASSIGN': {
      requireRole(actor, [ROLES.ADMIN]);
      requireStatus(record, [STATUS.READY_TO_ASSIGN]);
      if (!approvedPharmacist(next, payload.pharmacistId)) {
        fail('VALIDATION_ERROR', 'Allocate only to an approved demo pharmacist.');
      }
      // Operational capacity is displayed by the UI; no PPA caps are inferred.
      record.assignedTo = payload.pharmacistId;
      record.status = STATUS.ALLOCATED;
      record.assignmentHistory.push({
        id: nextId(next, 'assignment', 'ASN-', next.cases.flatMap((item) => item.assignmentHistory)),
        pharmacistId: payload.pharmacistId,
        assignedBy: actor.id,
        assignedAt: actionTime,
        acceptedAt: null,
        declinedAt: null,
        declineReason: null,
        cancelledAt: null,
      });
      details.pharmacistId = payload.pharmacistId;
      break;
    }
    case 'ACCEPT': {
      requireRole(actor, [ROLES.PHARMACIST]);
      requireStatus(record, [STATUS.ALLOCATED]);
      record.status = STATUS.ACCEPTED;
      record.assignmentHistory.at(-1).acceptedAt = actionTime;
      break;
    }
    case 'DECLINE': {
      requireRole(actor, [ROLES.PHARMACIST]);
      requireStatus(record, [STATUS.ALLOCATED]);
      const reason = text(payload.reason, 'Reason for declining', 3, 2000);
      const assignment = record.assignmentHistory.at(-1);
      assignment.declinedAt = actionTime;
      assignment.declineReason = reason;
      record.assignedTo = null;
      record.status = STATUS.READY_TO_ASSIGN;
      addNote(next, record, actor, reason, actionTime, 'decline');
      details.reason = reason;
      break;
    }
    case 'START_REVIEW': {
      requireRole(actor, [ROLES.PHARMACIST]);
      requireStatus(record, [STATUS.ACCEPTED]);
      record.status = STATUS.IN_PROGRESS;
      record.reviewStartedAt = actionTime;
      break;
    }
    case 'CANCEL': {
      requireRole(actor, [ROLES.ADMIN, ROLES.CLINIC]);
      requireStatus(record, BEFORE_ACCEPTED);
      const reason = text(payload.reason, 'Cancellation reason', 3, 2000);
      record.status = STATUS.CANCELLED;
      record.cancellationReason = reason;
      record.cancelledAt = actionTime;
      const activeAssignment = record.assignedTo
        ? [...record.assignmentHistory].reverse().find((assignment) => (
          assignment.pharmacistId === record.assignedTo && !assignment.declinedAt && !assignment.cancelledAt
        ))
        : null;
      if (activeAssignment) activeAssignment.cancelledAt = actionTime;
      addNote(next, record, actor, reason, actionTime, 'cancellation');
      details.reason = reason;
      break;
    }
    case 'ADD_NOTE': {
      const note = text(payload.text, 'Note', 1, 4000);
      addNote(next, record, actor, note, actionTime);
      break;
    }
    default:
      fail('VALIDATION_ERROR', 'Unknown workflow action.');
  }

  record.version += 1;
  record.updatedAt = actionTime;
  appendAudit(next, actor, command.type, record, existing, actionTime, details);
  next.revision += 1;
  return next;
}

export function createInitialState(now) {
  const base = timestamp(now);
  const earlier = (days) => new Date(new Date(base).getTime() - days * DAY).toISOString();
  const users = DEMO_USERS.map((user) => ({ ...user }));
  const pharmacists = [
    { id: 'pharm-1', name: 'Alex Morgan · Demo', approvalStatus: 'approved', availability: 'available', capacity: 8, postcodes: ['3023', '3020', '3012', '3030'] },
    { id: 'pharm-2', name: 'Priya Shah · Demo', approvalStatus: 'approved', availability: 'limited', capacity: 5, postcodes: ['3056', '3064', '3030'] },
    { id: 'pending-1', name: 'Taylor Brooks · Demo', approvalStatus: 'pending', availability: 'unavailable', capacity: 0, postcodes: ['3023', '3056'] },
  ];
  const specifications = [
    { id: 'PA-1001', program: 'HMR', patientName: 'TEST Amelia Hart', postcode: '3023', clinicId: 'clinic-1', days: 2, reason: 'Review requested after a fictional hospital discharge.', status: STATUS.RECEIVED },
    { id: 'PA-1002', program: 'HMR', patientName: 'TEST Noah Wilson', postcode: '3030', clinicId: 'clinic-1', days: 4, reason: 'Fictional patient would like support organising medicines.', status: STATUS.READY_TO_ASSIGN },
    { id: 'PA-1003', program: 'HMR', patientName: 'TEST Olivia Chen', postcode: '3020', clinicId: 'clinic-1', days: 5, reason: 'Fictional referral to discuss medicine-use concerns.', status: STATUS.ALLOCATED, assignedTo: 'pharm-1' },
    { id: 'PA-1004', program: 'RMMR', patientName: 'TEST Henry Patel', postcode: '3056', clinicId: 'clinic-2', days: 7, reason: 'Fictional residential care medication review request.', facilityName: 'TEST Banksia Lodge', status: STATUS.ACCEPTED, assignedTo: 'pharm-2' },
    { id: 'PA-1005', program: 'HMR', patientName: 'TEST Grace Williams', postcode: '3012', clinicId: 'clinic-1', days: 9, reason: 'Fictional patient reports difficulty using their medicine list.', status: STATUS.IN_PROGRESS, assignedTo: 'pharm-1' },
    { id: 'PA-1006', program: 'RMMR', patientName: 'TEST Leo Martin', postcode: '3064', clinicId: 'clinic-2', days: 1, reason: 'Fictional residential care review awaiting documentation.', facilityName: 'TEST Cedar Care', status: STATUS.NEEDS_INFORMATION, consent: 'pending', originalReferral: false },
  ];
  let assignmentNumber = 1;
  const cases = specifications.map(({ days, ...item }) => {
    const createdAt = earlier(days);
    const assignedTo = item.assignedTo ?? null;
    return {
      ...item,
      referralDate: createdAt.slice(0, 10),
      clinicName: users.find((user) => user.clinicId === item.clinicId).clinicName,
      facilityName: item.facilityName ?? '',
      consent: item.consent ?? 'documented',
      originalReferral: item.originalReferral ?? true,
      assignedTo,
      version: 1,
      createdAt,
      updatedAt: createdAt,
      notes: [],
      assignmentHistory: assignedTo ? [{
        id: `ASN-${assignmentNumber++}`,
        pharmacistId: assignedTo,
        assignedBy: 'admin-1',
        assignedAt: createdAt,
        acceptedAt: [STATUS.ACCEPTED, STATUS.IN_PROGRESS].includes(item.status) ? createdAt : null,
        declinedAt: null,
        declineReason: null,
        cancelledAt: null,
      }] : [],
      informationRequest: item.status === STATUS.NEEDS_INFORMATION ? 'Record fictional consent and original referral evidence.' : null,
      cancellationReason: null,
      ...(item.status === STATUS.IN_PROGRESS ? { reviewStartedAt: createdAt } : {}),
    };
  });
  const state = {
    schemaVersion: 1,
    mode: 'synthetic',
    revision: 0,
    users,
    pharmacists,
    cases,
    audit: [],
    nextIds: { case: 1007, audit: 1, note: 1, assignment: assignmentNumber },
  };
  for (const record of cases) appendAudit(state, users[0], 'DEMO_CASE_LOADED', record, null, base, { synthetic: true });
  return state;
}
