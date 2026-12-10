import { DEMO_USERS, STATUS } from './workflow.js';

// This is a format guard for a local demo, not an authorisation boundary.
// Bound collections before walking them so damaged storage is cheap to reject.
const LIMITS = { cases: 10000, audit: 100000, history: 10000 };
const STATUSES = new Set(Object.values(STATUS));
const ACTIONS = new Set(['DEMO_CASE_LOADED', 'CREATE_REFERRAL', 'REQUEST_INFORMATION', 'MARK_READY', 'ASSIGN', 'ACCEPT', 'DECLINE', 'START_REVIEW', 'CANCEL', 'ADD_NOTE']);
const NOTE_KINDS = new Set(['note', 'information_request', 'decline', 'cancellation']);
const EXPECTED_USERS = new Map(DEMO_USERS.map(user => [user.id, user]));
const EXPECTED_PHARMACISTS = DEMO_USERS.filter(user => user.role === 'pharmacist');

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = (value, max = 4000) => typeof value === 'string' && value.length > 0 && value.length <= max;
const integer = (value, minimum = 0) => Number.isSafeInteger(value) && value >= minimum && value < Number.MAX_SAFE_INTEGER;
const list = (value, maximum) => Array.isArray(value) && value.length <= maximum;
const nullableText = value => value === null || string(value);
const postcode = value => typeof value === 'string' && /^\d{4}$/.test(value);

function instant(value) {
  if (typeof value !== 'string' || value.length !== 24) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

function calendarDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && instant(`${value}T00:00:00.000Z`);
}

function uniqueId(value, prefix, seen) {
  if (typeof value !== 'string' || !new RegExp(`^${prefix}[1-9]\\d*$`).test(value) || value.length > 30 || seen.has(value)) return false;
  const number = Number(value.slice(prefix.length));
  if (!integer(number, 1)) return false;
  seen.add(value);
  return true;
}

function summary(value, userIds) {
  return object(value) && STATUSES.has(value.status) &&
    (value.assignedTo === null || userIds.has(value.assignedTo)) && integer(value.version, 1) &&
    ['pending', 'documented'].includes(value.consent) && typeof value.originalReferral === 'boolean' &&
    integer(value.noteCount) && integer(value.assignmentCount);
}

function validate(saved) {
  if (!object(saved) || saved.schemaVersion !== 1 || saved.mode !== 'synthetic' || !integer(saved.revision)) return false;
  if (!object(saved.nextIds) || !['case', 'audit', 'note', 'assignment'].every(key => integer(saved.nextIds[key], 1))) return false;
  if (!list(saved.users, DEMO_USERS.length) || saved.users.length !== DEMO_USERS.length) return false;
  if (!list(saved.pharmacists, EXPECTED_PHARMACISTS.length) || saved.pharmacists.length !== EXPECTED_PHARMACISTS.length) return false;
  if (!list(saved.cases, LIMITS.cases) || !list(saved.audit, LIMITS.audit)) return false;

  const userIds = new Set();
  const clinics = new Set();
  for (const user of saved.users) {
    if (!object(user) || userIds.has(user.id)) return false;
    const expected = EXPECTED_USERS.get(user.id);
    if (!expected || user.role !== expected.role || !string(user.name, 200)) return false;
    if (expected.role === 'clinic') {
      if (user.clinicId !== expected.clinicId || !string(user.clinicName, 200)) return false;
      clinics.add(user.clinicId);
    }
    if (expected.role === 'pharmacist' && user.approvalStatus !== expected.approvalStatus) return false;
    userIds.add(user.id);
  }

  const pharmacistIds = new Set();
  const approvedIds = new Set();
  for (const profile of saved.pharmacists) {
    if (!object(profile) || pharmacistIds.has(profile.id)) return false;
    const expected = EXPECTED_USERS.get(profile.id);
    if (expected?.role !== 'pharmacist' || profile.approvalStatus !== expected.approvalStatus || !string(profile.name, 200)) return false;
    if (!['available', 'limited', 'unavailable'].includes(profile.availability) || !integer(profile.capacity)) return false;
    if (!list(profile.postcodes, 1000) || !profile.postcodes.every(postcode)) return false;
    pharmacistIds.add(profile.id);
    if (profile.approvalStatus === 'approved') approvedIds.add(profile.id);
  }

  const caseIds = new Set(), noteIds = new Set(), assignmentIds = new Set();
  let totalHistory = 0;
  for (const record of saved.cases) {
    if (!object(record) || !uniqueId(record.id, 'PA-', caseIds)) return false;
    if (!string(record.patientName, 120) || !/^TEST(?:\s|[-_:])/i.test(record.patientName) || !['HMR', 'RMMR'].includes(record.program)) return false;
    if (!postcode(record.postcode) || !calendarDate(record.referralDate) || !string(record.reason, 2000)) return false;
    if (!clinics.has(record.clinicId) || !string(record.clinicName, 200) || typeof record.facilityName !== 'string' || record.facilityName.length > 120) return false;
    if (record.program === 'RMMR' && !record.facilityName.trim()) return false;
    if (!STATUSES.has(record.status) || !integer(record.version, 1) || !instant(record.createdAt) || !instant(record.updatedAt)) return false;
    if (!['pending', 'documented'].includes(record.consent) || typeof record.originalReferral !== 'boolean') return false;
    if (record.assignedTo !== null && !approvedIds.has(record.assignedTo)) return false;
    if (!nullableText(record.informationRequest) || !nullableText(record.cancellationReason)) return false;
    if ('reviewStartedAt' in record && !instant(record.reviewStartedAt)) return false;
    if ('cancelledAt' in record && !instant(record.cancelledAt)) return false;
    if (!list(record.notes, LIMITS.history) || !list(record.assignmentHistory, LIMITS.history)) return false;
    totalHistory += record.notes.length + record.assignmentHistory.length;
    if (totalHistory > LIMITS.audit) return false;

    for (const note of record.notes) {
      if (!object(note) || !uniqueId(note.id, 'NOTE-', noteIds) || !userIds.has(note.authorId)) return false;
      if (!string(note.authorName, 200) || !string(note.text, 4000) || !NOTE_KINDS.has(note.kind) || !instant(note.createdAt)) return false;
    }
    for (const assignment of record.assignmentHistory) {
      if (!object(assignment) || !uniqueId(assignment.id, 'ASN-', assignmentIds) || !approvedIds.has(assignment.pharmacistId)) return false;
      if (EXPECTED_USERS.get(assignment.assignedBy)?.role !== 'admin' || !instant(assignment.assignedAt)) return false;
      if (!['acceptedAt', 'declinedAt', 'cancelledAt'].every(key => assignment[key] === null || instant(assignment[key])) || !nullableText(assignment.declineReason)) return false;
    }
    if (['allocated', 'accepted', 'in_progress'].includes(record.status)) {
      const latest = record.assignmentHistory.at(-1);
      if (!approvedIds.has(record.assignedTo) || !latest || latest.pharmacistId !== record.assignedTo || latest.declinedAt !== null || latest.cancelledAt !== null) return false;
    }
  }

  const auditIds = new Set();
  for (const event of saved.audit) {
    if (!object(event) || !uniqueId(event.id, 'AUD-', auditIds) || !userIds.has(event.actorId) || !caseIds.has(event.caseId)) return false;
    if (!string(event.actorName, 200) || !ACTIONS.has(event.action) || !instant(event.timestamp)) return false;
    if (event.before !== null && !summary(event.before, userIds)) return false;
    if (!summary(event.after, userIds) || !object(event.details)) return false;
    if ('reason' in event.details && !string(event.details.reason)) return false;
    if ('pharmacistId' in event.details && !approvedIds.has(event.details.pharmacistId)) return false;
  }
  return true;
}

/** Returns false, never throws, for incomplete or unsupported saved data. */
export function isSavedState(saved) {
  try { return validate(saved); } catch { return false; }
}

/** Parsing is deliberately all-or-nothing; the caller chooses the reset UI. */
export function parseSavedState(raw) {
  if (typeof raw !== 'string' || raw.length > 20_000_000) return null;
  try {
    const saved = JSON.parse(raw);
    return isSavedState(saved) ? saved : null;
  } catch { return null; }
}
