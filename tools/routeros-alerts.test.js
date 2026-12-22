'use strict';

const assert = require('assert');
const { createSnapshot } = require('./routeros-snapshot');
const { createDriftReport } = require('./routeros-drift');
const { createReconciliationPlan } = require('./routeros-reconciliation');
const { formatDriftAlert } = require('./routeros-alerts');

const snapshot = createSnapshot({
  fingerprint: 'alert-sem-1',
  routeros: { major: 7, version: '7.21.4' },
  source: { name: 'fixture' },
  resources: [{ kind: 'firewall.filter', path: '/ip/firewall/filter', identity: 'firewall.filter:comment=a', attributes: { chain: 'input', comment: 'a', action: 'accept' }, status: 'recognized', order: 0 }],
  diagnostics: [],
}, { captured_at: '2026-10-11T10:00:00Z' });
const desired = {
  schema_version: '1.0',
  complete: true,
  resources: [{ kind: 'firewall.filter', path: '/ip/firewall/filter', attributes: { chain: 'input', comment: 'a', action: 'drop' }, order: 0 }],
};
const report = createDriftReport(snapshot, desired, { evaluated_at: '2026-10-11T12:00:00Z' });
const reconciliation = createReconciliationPlan(report);

const md = formatDriftAlert(report, { format: 'markdown', target: 'core-01', reconciliation });
assert.ok(md.includes('HIGH'));
assert.ok(md.includes('core-01'));
assert.ok(md.includes('read-only'));
assert.ok(md.includes(reconciliation.status));

const tg = formatDriftAlert(report, { format: 'telegram', target: 'core-01', reconciliation });
assert.ok(tg.includes('[HIGH]'));
assert.ok(tg.includes('no router mutation performed'));

const wh = formatDriftAlert(report, { format: 'webhook', target: 'core-01', reconciliation });
assert.strictEqual(wh.read_only, true);
assert.strictEqual(wh.mutation_enabled, false);
assert.strictEqual(wh.reconciliation_executable, false);
assert.strictEqual(wh.severity, 'high');

assert.throws(() => formatDriftAlert(report, { format: 'email' }), /Unsupported alert format/);
assert.throws(() => formatDriftAlert(report, { format: 'webhook', api_token: 'never' }), /Secret-bearing/);

console.log('routeros-alerts.test.js: all tests passed');
