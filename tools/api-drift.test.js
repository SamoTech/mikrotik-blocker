'use strict';

const assert = require('assert');
const handler = require('../api/drift');

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    payload: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.payload = data; return this; },
    end() { return this; },
  };
}

const getRes = mockRes();
handler({ method: 'GET' }, getRes);
assert.strictEqual(getRes.statusCode, 405);

const missingRes = mockRes();
handler({ method: 'POST', body: { actual: '' } }, missingRes);
assert.strictEqual(missingRes.statusCode, 400);

const okRes = mockRes();
handler({
  method: 'POST',
  body: {
    target: 'edge-01',
    evaluated_at: '2026-12-29T12:00:00Z',
    actual: '/system identity\nset name="edge-01"\n/ip firewall filter\nadd chain=input action=accept comment="Mgmt"\n',
    desired: {
      schema_version: '1.0',
      complete: true,
      routeros: { major: 7 },
      resources: [
        { kind: 'system.identity', path: '/system/identity', attributes: { name: 'edge-01' } },
        { kind: 'firewall.filter', path: '/ip/firewall/filter', attributes: { chain: 'input', action: 'drop', comment: 'Mgmt' } },
      ],
    },
  },
}, okRes);
assert.strictEqual(okRes.statusCode, 200);
assert.strictEqual(okRes.payload.read_only, true);
assert.strictEqual(okRes.payload.mutation_enabled, false);
assert.strictEqual(okRes.payload.reconciliation_executable, false);
assert.strictEqual(okRes.payload.report.summary.security_relevant_drift, 1);
assert.strictEqual(okRes.payload.reconciliation.executable, false);
assert.ok(okRes.payload.alerts.markdown.includes('edge-01'));
assert.ok(okRes.payload.alerts.telegram.includes('no router mutation performed'));
assert.strictEqual(okRes.payload.alerts.webhook.read_only, true);

// Reject secret-bearing desired state
const secretRes = mockRes();
handler({
  method: 'POST',
  body: {
    actual: '/system identity\nset name="edge-01"\n',
    desired: { schema_version: '1.0', complete: true, resources: [{ kind: 'user', attributes: { api_token: 'leak' } }] },
  },
}, secretRes);
assert.strictEqual(secretRes.statusCode, 400);

console.log('api-drift.test.js: all tests passed');
