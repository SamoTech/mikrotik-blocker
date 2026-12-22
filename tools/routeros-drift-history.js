'use strict';

const { canonicalValue, sha256 } = require('./routeros-semantic');
const { validateDriftReport, assertNoSecrets } = require('./routeros-drift');

const SCHEMA_VERSION = '1.0.0';
const DECISIONS = new Set(['accepted', 'rejected']);

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  Object.values(value).forEach(deepFreeze);
  return value;
}

function parseTimestamp(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} must be a non-empty ISO timestamp string.`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new Error(`${label} must be a valid timestamp.`);
  }
  return ms;
}

function nonEmptyString(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  return value.trim();
}

function entryHash(entry) {
  return sha256(JSON.stringify(canonicalValue({
    sequence: entry.sequence,
    previous_entry_hash: entry.previous_entry_hash,
    recorded_at: entry.recorded_at,
    report_id: entry.report_id,
    report_fingerprint: entry.report_fingerprint,
    snapshot_fingerprint: entry.snapshot_fingerprint,
    desired_fingerprint: entry.desired_fingerprint,
    evaluated_at: entry.evaluated_at,
    summary: entry.summary,
    report: entry.report,
  })));
}

function ackHash(ack) {
  return sha256(JSON.stringify(canonicalValue({
    sequence: ack.sequence,
    previous_ack_hash: ack.previous_ack_hash,
    report_id: ack.report_id,
    report_fingerprint: ack.report_fingerprint,
    item_id: ack.item_id,
    decision: ack.decision,
    reason: ack.reason,
    actor: ack.actor,
    approval_ref: ack.approval_ref,
    decided_at: ack.decided_at,
    expires_at: ack.expires_at,
  })));
}

function historyId(targetId) {
  return 'drift-history:' + sha256(JSON.stringify(canonicalValue({ target_id: targetId }))).slice(0, 20);
}

function historyFingerprint(history) {
  return sha256(JSON.stringify(canonicalValue({
    schema_version: history.schema_version,
    id: history.id,
    target_id: history.target_id,
    entries: history.entries,
    acknowledgments: history.acknowledgments,
    read_only: true,
    mutation_enabled: false,
    reconciliation_executable: false,
  })));
}

function finalizeHistory(targetId, entries, acknowledgments) {
  const history = {
    schema_version: SCHEMA_VERSION,
    id: historyId(targetId),
    target_id: targetId,
    entries: entries.map(item => JSON.parse(JSON.stringify(item))),
    acknowledgments: acknowledgments.map(item => JSON.parse(JSON.stringify(item))),
    read_only: true,
    mutation_enabled: false,
    reconciliation_executable: false,
    fingerprint: null,
  };
  assertNoSecrets(history);
  history.fingerprint = historyFingerprint(history);
  return deepFreeze(history);
}

function createDriftHistory(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('Drift history options must be an object.');
  }
  if (options.id !== undefined || options.fingerprint !== undefined) {
    throw new Error('User-controlled drift history IDs and fingerprints are forbidden.');
  }
  assertNoSecrets(options);
  const targetId = nonEmptyString(options.target_id, 'target_id');
  return finalizeHistory(targetId, [], []);
}

function validateDriftHistory(history, expected = {}) {
  const errors = [];
  if (!history || typeof history !== 'object' || Array.isArray(history)) {
    return { valid: false, errors: ['Drift history must be an object.'] };
  }
  if (history.schema_version !== SCHEMA_VERSION) errors.push('Unsupported drift history schema version.');
  if (history.read_only !== true || history.mutation_enabled !== false) {
    errors.push('Drift history must be read-only with mutation disabled.');
  }
  if (history.reconciliation_executable !== false) {
    errors.push('Drift history must not enable executable reconciliation.');
  }
  if (typeof history.target_id !== 'string' || !history.target_id.trim()) {
    errors.push('Drift history target_id must be a non-empty string.');
  }
  if (expected.target_id !== undefined && history.target_id !== expected.target_id) {
    errors.push('Drift history target_id mismatch.');
  }
  if (expected.fingerprint !== undefined && history.fingerprint !== expected.fingerprint) {
    errors.push('Drift history fingerprint mismatch.');
  }
  try { assertNoSecrets(history); } catch (error) { errors.push(error.message); }

  const entryByFingerprint = new Map();
  if (!Array.isArray(history.entries)) {
    errors.push('Drift history entries must be an array.');
  } else {
    let prevHash = null;
    let prevRecordedMs = -Infinity;
    history.entries.forEach((entry, index) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        errors.push(`Drift history entry ${index} must be an object.`);
        return;
      }
      if (entry.sequence !== index) {
        errors.push(`Drift history entry ${index} has non-contiguous sequence ${entry.sequence}.`);
      }
      if (entry.previous_entry_hash !== prevHash) {
        errors.push(`Drift history entry ${index} breaks the previous_entry_hash chain.`);
      }
      let recordedMs = NaN;
      try {
        recordedMs = parseTimestamp(entry.recorded_at, `Entry ${index} recorded_at`);
        if (recordedMs < prevRecordedMs) {
          errors.push(`Drift history entry ${index} recorded_at moves backwards.`);
        }
        prevRecordedMs = recordedMs;
      } catch (error) {
        errors.push(error.message);
      }
      const reportValidation = validateDriftReport(entry.report);
      if (!reportValidation.valid) {
        errors.push(`Drift history entry ${index} contains an invalid drift report: ${reportValidation.errors.join(' ')}`);
      } else {
        if (entry.report_id !== entry.report.id ||
            entry.report_fingerprint !== entry.report.fingerprint ||
            entry.snapshot_fingerprint !== entry.report.snapshot_fingerprint ||
            entry.desired_fingerprint !== entry.report.desired_fingerprint ||
            entry.evaluated_at !== entry.report.evaluated_at ||
            JSON.stringify(canonicalValue(entry.summary)) !== JSON.stringify(canonicalValue(entry.report.summary))) {
          errors.push(`Drift history entry ${index} metadata does not match its embedded report.`);
        }
        if (entryByFingerprint.has(entry.report_fingerprint)) {
          errors.push(`Duplicate drift report fingerprint in history: ${entry.report_fingerprint}`);
        } else {
          entryByFingerprint.set(entry.report_fingerprint, entry);
        }
      }
      if (entry.entry_hash !== entryHash(entry)) {
        errors.push(`Drift history entry ${index} hash mismatch.`);
      }
      prevHash = entry.entry_hash;
    });
  }

  if (!Array.isArray(history.acknowledgments)) {
    errors.push('Drift history acknowledgments must be an array.');
  } else {
    let prevAckHash = null;
    let prevDecidedMs = -Infinity;
    history.acknowledgments.forEach((ack, index) => {
      if (!ack || typeof ack !== 'object' || Array.isArray(ack)) {
        errors.push(`Drift acknowledgment ${index} must be an object.`);
        return;
      }
      if (ack.sequence !== index) {
        errors.push(`Drift acknowledgment ${index} has non-contiguous sequence ${ack.sequence}.`);
      }
      if (ack.previous_ack_hash !== prevAckHash) {
        errors.push(`Drift acknowledgment ${index} breaks the previous_ack_hash chain.`);
      }
      if (!DECISIONS.has(ack.decision)) {
        errors.push(`Drift acknowledgment ${index} has unsupported decision: ${ack.decision}.`);
      }
      if (typeof ack.reason !== 'string' || !ack.reason.trim()) {
        errors.push(`Drift acknowledgment ${index} requires a non-empty reason.`);
      }
      if (typeof ack.actor !== 'string' || !ack.actor.trim()) {
        errors.push(`Drift acknowledgment ${index} requires a non-empty actor.`);
      }
      if (typeof ack.approval_ref !== 'string' || !ack.approval_ref.trim()) {
        errors.push(`Drift acknowledgment ${index} requires a non-empty approval_ref.`);
      }
      let decidedMs = NaN;
      try {
        decidedMs = parseTimestamp(ack.decided_at, `Acknowledgment ${index} decided_at`);
        if (decidedMs < prevDecidedMs) {
          errors.push(`Drift acknowledgment ${index} decided_at moves backwards.`);
        }
        prevDecidedMs = decidedMs;
      } catch (error) {
        errors.push(error.message);
      }
      if (ack.decision === 'accepted') {
        try {
          const expiresMs = parseTimestamp(ack.expires_at, `Acknowledgment ${index} expires_at`);
          if (Number.isFinite(decidedMs) && expiresMs <= decidedMs) {
            errors.push(`Drift acknowledgment ${index} expires_at must be after decided_at.`);
          }
        } catch (error) {
          errors.push(error.message);
        }
      } else if (ack.expires_at !== null && ack.expires_at !== undefined) {
        try {
          parseTimestamp(ack.expires_at, `Acknowledgment ${index} expires_at`);
        } catch (error) {
          errors.push(error.message);
        }
      }
      const entry = entryByFingerprint.get(ack.report_fingerprint);
      if (!entry) {
        errors.push(`Drift acknowledgment ${index} references an unknown report_fingerprint.`);
      } else {
        if (ack.report_id !== entry.report_id) {
          errors.push(`Drift acknowledgment ${index} report_id does not match referenced report.`);
        }
        const items = Array.isArray(entry.report?.items) ? entry.report.items : [];
        if (!items.some(item => item && item.id === ack.item_id)) {
          errors.push(`Drift acknowledgment ${index} references an unknown item_id: ${ack.item_id}.`);
        }
      }
      if (ack.ack_hash !== ackHash(ack)) {
        errors.push(`Drift acknowledgment ${index} hash mismatch.`);
      }
      prevAckHash = ack.ack_hash;
    });
  }

  if (typeof history.target_id === 'string' && history.target_id.trim() && history.id !== historyId(history.target_id)) {
    errors.push('Drift history ID mismatch.');
  }
  if (history.fingerprint !== historyFingerprint(history)) {
    errors.push('Drift history fingerprint mismatch.');
  }
  return { valid: errors.length === 0, errors };
}

function appendDriftHistory(history, driftReport, options = {}) {
  const historyValidation = validateDriftHistory(history);
  if (!historyValidation.valid) {
    throw new Error('Invalid drift history: ' + historyValidation.errors.join(' '));
  }
  if (options.id !== undefined || options.fingerprint !== undefined || options.sequence !== undefined ||
      options.previous_entry_hash !== undefined || options.entry_hash !== undefined) {
    throw new Error('User-controlled drift history entry integrity fields are forbidden.');
  }
  assertNoSecrets(options);
  const reportValidation = validateDriftReport(driftReport);
  if (!reportValidation.valid) {
    throw new Error('Invalid drift report: ' + reportValidation.errors.join(' '));
  }
  const recordedAt = nonEmptyString(options.recorded_at, 'recorded_at');
  const recordedMs = parseTimestamp(recordedAt, 'recorded_at');
  if (history.entries.some(item => item.report_fingerprint === driftReport.fingerprint)) {
    throw new Error('Duplicate drift report fingerprint cannot be appended twice.');
  }
  const prevEntry = history.entries[history.entries.length - 1] || null;
  if (prevEntry && recordedMs < Date.parse(prevEntry.recorded_at)) {
    throw new Error('Drift history recorded_at must not precede the previous entry.');
  }
  const entry = {
    sequence: history.entries.length,
    previous_entry_hash: prevEntry ? prevEntry.entry_hash : null,
    recorded_at: recordedAt,
    report_id: driftReport.id,
    report_fingerprint: driftReport.fingerprint,
    snapshot_fingerprint: driftReport.snapshot_fingerprint,
    desired_fingerprint: driftReport.desired_fingerprint,
    evaluated_at: driftReport.evaluated_at,
    summary: JSON.parse(JSON.stringify(driftReport.summary)),
    report: JSON.parse(JSON.stringify(driftReport)),
    entry_hash: null,
  };
  entry.entry_hash = entryHash(entry);
  return finalizeHistory(history.target_id, [...history.entries, entry], history.acknowledgments);
}

function recordDriftAcknowledgment(history, input = {}) {
  const historyValidation = validateDriftHistory(history);
  if (!historyValidation.valid) {
    throw new Error('Invalid drift history: ' + historyValidation.errors.join(' '));
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Drift acknowledgment must be an object.');
  }
  if (input.id !== undefined || input.fingerprint !== undefined || input.sequence !== undefined ||
      input.previous_ack_hash !== undefined || input.ack_hash !== undefined || input.status !== undefined) {
    throw new Error('User-controlled drift acknowledgment integrity fields are forbidden.');
  }
  assertNoSecrets(input);
  const reportFingerprint = nonEmptyString(input.report_fingerprint, 'report_fingerprint');
  const reportId = nonEmptyString(input.report_id, 'report_id');
  const itemId = nonEmptyString(input.item_id, 'item_id');
  const decision = nonEmptyString(input.decision, 'decision');
  if (!DECISIONS.has(decision)) {
    throw new Error(`Unsupported drift acknowledgment decision: ${decision}`);
  }
  const reason = nonEmptyString(input.reason, 'reason');
  const actor = nonEmptyString(input.actor, 'actor');
  const approvalRef = nonEmptyString(input.approval_ref, 'approval_ref');
  const decidedAt = nonEmptyString(input.decided_at, 'decided_at');
  const decidedMs = parseTimestamp(decidedAt, 'decided_at');

  let expiresAt = null;
  if (decision === 'accepted') {
    expiresAt = nonEmptyString(input.expires_at, 'expires_at');
    const expiresMs = parseTimestamp(expiresAt, 'expires_at');
    if (expiresMs <= decidedMs) {
      throw new Error('Accepted drift acknowledgment expires_at must be strictly after decided_at.');
    }
  } else if (input.expires_at !== undefined && input.expires_at !== null) {
    expiresAt = nonEmptyString(input.expires_at, 'expires_at');
    parseTimestamp(expiresAt, 'expires_at');
  }

  const entry = history.entries.find(item => item.report_fingerprint === reportFingerprint);
  if (!entry) {
    throw new Error('Referenced drift report does not exist in history.');
  }
  if (entry.report_id !== reportId) {
    throw new Error('Referenced report_id does not match the stored drift report.');
  }
  if (!entry.report.items.some(item => item.id === itemId)) {
    throw new Error(`Referenced drift item does not exist in report: ${itemId}`);
  }

  const prevAck = history.acknowledgments[history.acknowledgments.length - 1] || null;
  if (prevAck && decidedMs < Date.parse(prevAck.decided_at)) {
    throw new Error('Drift acknowledgment decided_at must not precede the previous acknowledgment.');
  }

  const ack = {
    sequence: history.acknowledgments.length,
    previous_ack_hash: prevAck ? prevAck.ack_hash : null,
    report_id: reportId,
    report_fingerprint: reportFingerprint,
    item_id: itemId,
    decision,
    reason,
    actor,
    approval_ref: approvalRef,
    decided_at: decidedAt,
    expires_at: expiresAt,
    ack_hash: null,
  };
  ack.ack_hash = ackHash(ack);
  return finalizeHistory(history.target_id, history.entries, [...history.acknowledgments, ack]);
}

function activeAcknowledgments(history, options = {}) {
  const validation = validateDriftHistory(history);
  if (!validation.valid) {
    throw new Error('Invalid drift history: ' + validation.errors.join(' '));
  }
  const evaluatedAtMs = parseTimestamp(options.evaluated_at, 'evaluated_at');
  const latest = new Map();
  for (const ack of history.acknowledgments) {
    if (options.report_fingerprint !== undefined && ack.report_fingerprint !== options.report_fingerprint) continue;
    if (options.item_id !== undefined && ack.item_id !== options.item_id) continue;
    const key = `${ack.report_fingerprint}|${ack.item_id}`;
    latest.set(key, ack);
  }
  return [...latest.values()]
    .map(ack => {
      const effectiveState = ack.decision === 'accepted'
        ? (Date.parse(ack.expires_at) > evaluatedAtMs ? 'accepted' : 'expired')
        : 'rejected';
      return {
        report_id: ack.report_id,
        report_fingerprint: ack.report_fingerprint,
        item_id: ack.item_id,
        decision: ack.decision,
        effective_state: effectiveState,
        reason: ack.reason,
        actor: ack.actor,
        approval_ref: ack.approval_ref,
        decided_at: ack.decided_at,
        expires_at: ack.expires_at,
        ack_hash: ack.ack_hash,
      };
    })
    .sort((a, b) => a.report_fingerprint.localeCompare(b.report_fingerprint) || a.item_id.localeCompare(b.item_id));
}

module.exports = {
  SCHEMA_VERSION,
  createDriftHistory,
  appendDriftHistory,
  recordDriftAcknowledgment,
  activeAcknowledgments,
  validateDriftHistory,
  entryHash,
  ackHash,
  historyFingerprint,
};
