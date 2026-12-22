'use strict';

const assert = require('assert');
const { createSnapshot } = require('./routeros-snapshot');
const { createDriftReport } = require('./routeros-drift');
const { createDriftHistory, appendDriftHistory, recordDriftAcknowledgment } = require('./routeros-drift-history');
const { createReconciliationPlan, BOUNDARY } = require('./routeros-reconciliation');

const snapshot = createSnapshot({
  fingerprint: 'rec-sem-1',
  routeros: { major: 7, version: '7.21.4' },
  source: { name: 'fixture' },
  resources: [
    { kind: 'firewall.filter', path: '/ip/firewall/filter', identity: 'firewall.filter:comment=Mgmt', attributes: { chain: 'input', comment: 'Mgmt', action: 'accept' }, status: 'recognized', order: 0 },
    { kind: 'system.identity', path: '/system/identity', identity: 'system.identity:name=r1', attributes: { name: 'r1' }, status: 'recognized', order: 1 },
  ],
  diagnostics: [],
}, { captured_at: '2026-10-11T10:00:00Z' });

const desired = {
  schema_version: '1.0',
  complete: true,
  resources: [
    { kind: 'firewall.filter', path: '/ip/firewall/filter', attributes: { chain: 'input', comment: 'Mgmt', action: 'drop' }, order: 0 },
    { kind: 'system.identity', path: '/system/identity', attributes: { name: 'r2' }, order: 1 },
  ],
};

const report = createDriftReport(snapshot, desired, { evaluated_at: '2026-10-11T12:00:00Z' });
const plan = createReconciliationPlan(report);
assert.strictEqual(plan.read_only, true);
assert.strictEqual(plan.mutation_enabled, false);
assert.strictEqual(plan.executable, false);
assert.strictEqual(plan.boundary, BOUNDARY);
assert.strictEqual(plan.status, 'review_required');
assert.strictEqual(plan.summary.review_security_relevant, 1);
assert.ok(plan.summary.review_operational >= 1);

// Accepted acknowledgment skips only while unexpired
const secItem = report.items.find(item => item.classification === 'security_relevant_drift');
let history = appendDriftHistory(createDriftHistory({ target_id: 'router:rec' }), report, { recorded_at: '2026-10-11T12:05:00Z' });
history = recordDriftAcknowledgment(history, {
  report_id: report.id,
  report_fingerprint: report.fingerprint,
  item_id: secItem.id,
  decision: 'accepted',
  reason: 'Approved temporary exception',
  actor: 'op@example',
  approval_ref: 'CHG-300',
  decided_at: '2026-10-11T12:10:00Z',
  expires_at: '2026-10-12T12:10:00Z',
});

const ackedPlan = createReconciliationPlan(report, { history, evaluated_at: '2026-10-11T18:00:00Z' });
assert.strictEqual(ackedPlan.summary.skip_acknowledged, 1);
assert.strictEqual(ackedPlan.summary.review_security_relevant, 0);

const expiredPlan = createReconciliationPlan(report, { history, evaluated_at: '2026-10-13T00:00:00Z' });
assert.strictEqual(expiredPlan.summary.skip_acknowledged, 0);
assert.strictEqual(expiredPlan.summary.review_security_relevant, 1);

// Caller-supplied id/fingerprint forbidden
assert.throws(() => createReconciliationPlan(report, { id: 'forged' }), /User-controlled/);

console.log('routeros-reconciliation.test.js: all tests passed');
