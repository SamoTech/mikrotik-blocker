'use strict';

const { canonicalValue, sha256 } = require('./routeros-semantic');
const { validateDriftReport, assertNoSecrets } = require('./routeros-drift');
const { activeAcknowledgments } = require('./routeros-drift-history');

const SCHEMA_VERSION = '1.0.0';
const BOUNDARY = 'non-executable-reconciliation-plan';

function planFingerprint(plan) {
  return sha256(JSON.stringify(canonicalValue({
    schema_version: plan.schema_version,
    id: plan.id,
    drift_report_id: plan.drift_report_id,
    drift_report_fingerprint: plan.drift_report_fingerprint,
    evaluated_at: plan.evaluated_at,
    status: plan.status,
    actions: plan.actions,
    summary: plan.summary,
    boundary: BOUNDARY,
    read_only: true,
    mutation_enabled: false,
    executable: false,
  })));
}

function createReconciliationPlan(driftReport, options = {}) {
  if (options.id !== undefined || options.fingerprint !== undefined) {
    throw new Error('User-controlled reconciliation plan IDs and fingerprints are forbidden.');
  }
  const validation = validateDriftReport(driftReport);
  if (!validation.valid) {
    throw new Error('Invalid drift report: ' + validation.errors.join(' '));
  }
  assertNoSecrets(options);

  const evaluatedAt = options.evaluated_at !== undefined ? options.evaluated_at : driftReport.evaluated_at;
  const ackByItem = new Map();
  if (options.history) {
    if (!evaluatedAt) {
      throw new Error('evaluated_at is required when resolving acknowledgments for a reconciliation plan.');
    }
    const acks = activeAcknowledgments(options.history, {
      evaluated_at: evaluatedAt,
      report_fingerprint: driftReport.fingerprint,
    });
    for (const ack of acks) ackByItem.set(ack.item_id, ack);
  }

  const actions = driftReport.items.map(item => {
    const ack = ackByItem.get(item.id) || null;
    let disposition;
    let priority;
    let rationale;

    if (item.classification === 'unknown') {
      disposition = 'blocked_unknown';
      priority = 'high';
      rationale = 'Semantic conflict or opaque resource requires manual investigation before planning a change.';
    } else if (item.classification === 'expected_variance') {
      disposition = 'skip_expected_variance';
      priority = 'none';
      rationale = `Covered by unexpired expected variance (${item.expected_variance.approval_ref}).`;
    } else if (ack && ack.effective_state === 'accepted') {
      disposition = 'skip_acknowledged';
      priority = 'none';
      rationale = `Covered by active accepted acknowledgment (${ack.approval_ref}, expires ${ack.expires_at}).`;
    } else if (item.classification === 'security_relevant_drift') {
      disposition = 'review_security_relevant';
      priority = 'high';
      rationale = ack && ack.effective_state === 'expired'
        ? `Prior acceptance expired (${ack.approval_ref}); review security-relevant drift.`
        : ack && ack.effective_state === 'rejected'
          ? `Prior acknowledgment rejected (${ack.approval_ref}); review security-relevant drift.`
          : 'Security-relevant resource family differs from desired state; review required.';
    } else {
      disposition = 'review_operational';
      priority = 'normal';
      rationale = 'Operational resource differs from desired state; review required before generating a Change Set.';
    }

    return {
      item_id: item.id,
      change_type: item.type || 'unknown',
      kind: item.kind || 'opaque',
      classification: item.classification,
      disposition,
      priority,
      rationale,
      acknowledgment: ack ? {
        effective_state: ack.effective_state,
        approval_ref: ack.approval_ref,
        expires_at: ack.expires_at,
      } : null,
      executable: false,
    };
  }).sort((a, b) => a.item_id.localeCompare(b.item_id));

  const summary = {
    total_items: actions.length,
    skip_expected_variance: actions.filter(a => a.disposition === 'skip_expected_variance').length,
    skip_acknowledged: actions.filter(a => a.disposition === 'skip_acknowledged').length,
    blocked_unknown: actions.filter(a => a.disposition === 'blocked_unknown').length,
    review_security_relevant: actions.filter(a => a.disposition === 'review_security_relevant').length,
    review_operational: actions.filter(a => a.disposition === 'review_operational').length,
  };

  const status = summary.blocked_unknown > 0
    ? 'blocked'
    : (summary.review_security_relevant > 0 || summary.review_operational > 0)
      ? 'review_required'
      : 'no_action_required';

  const plan = {
    schema_version: SCHEMA_VERSION,
    id: null,
    drift_report_id: driftReport.id,
    drift_report_fingerprint: driftReport.fingerprint,
    evaluated_at: evaluatedAt || null,
    status,
    actions,
    summary,
    boundary: BOUNDARY,
    read_only: true,
    mutation_enabled: false,
    executable: false,
    fingerprint: null,
  };
  plan.id = 'reconcile:' + sha256(JSON.stringify(canonicalValue({
    drift_report_fingerprint: plan.drift_report_fingerprint,
    actions: plan.actions,
    summary: plan.summary,
    status: plan.status,
  }))).slice(0, 20);
  plan.fingerprint = planFingerprint(plan);
  return Object.freeze(plan);
}

module.exports = {
  SCHEMA_VERSION,
  BOUNDARY,
  createReconciliationPlan,
  planFingerprint,
};
