'use strict';

const assert = require('assert');
const { createConnectionProfile } = require('./routeros-connection-profile');
const { createCapabilityRecord } = require('./routeros-capability-matrix');
const { createFleetInventory } = require('./routeros-fleet-inventory');
const { createSnapshot } = require('./routeros-snapshot');
const { createFleetSnapshot } = require('./routeros-fleet-snapshot');
const { evaluateFleetFreshness } = require('./routeros-freshness');

function makeProfile(name, url) {
  return createConnectionProfile({ name, base_url: url, auth_reference: name.toLowerCase().replace(/\s+/g, '-'), created_at: '2026-09-19T00:00:00.000Z' });
}
function makeCap(profile) {
  return createCapabilityRecord({
    connection_profile: profile,
    routeros_version: '7.21.4',
    capabilities: { supported_operations: ['read', 'snapshot'], api: { rest_available: true, rest_readonly: true }, resources: ['system/resource'] },
  });
}
function makeRouterSnap(fp, capturedAt) {
  return createSnapshot({
    fingerprint: fp,
    routeros: { major: 7, version: '7.21.4' },
    source: { name: 'rest' },
    resources: [{ kind: 'system.resource', path: '/system/resource', identity: 'system.resource', attributes: { uptime: '1d' }, status: 'recognized' }],
    diagnostics: [],
  }, { captured_at: capturedAt });
}

const p1 = makeProfile('R1', 'https://r1.example');
const p2 = makeProfile('R2', 'https://r2.example');
const p3 = makeProfile('R3', 'https://r3.example');
const fleet = createFleetInventory({
  routers: [
    { connection_profile: p1, name: 'R1', site: 'A', capability: makeCap(p1) },
    { connection_profile: p2, name: 'R2', site: 'B', capability: makeCap(p2) },
    { connection_profile: p3, name: 'R3', site: 'C', capability: makeCap(p3) },
  ],
});
const [r1, r2, r3] = fleet.routers;

const fleetSnapshot = createFleetSnapshot({
  fleet,
  entries: [
    { router_id: r1.id, status: 'captured', snapshot: makeRouterSnap('fp-1', '2026-10-11T11:30:00Z') },
    { router_id: r2.id, status: 'captured', snapshot: makeRouterSnap('fp-2', '2026-10-11T08:00:00Z') },
    { router_id: r3.id, status: 'failed', error: 'timeout' },
  ],
});

const report = evaluateFleetFreshness(fleetSnapshot, {
  fleet,
  evaluated_at: '2026-10-11T12:00:00Z',
  max_age_seconds: 3600,
});
assert.strictEqual(report.read_only, true);
assert.strictEqual(report.mutation_enabled, false);
assert.strictEqual(report.summary.fresh, 1);
assert.strictEqual(report.summary.stale, 1);
assert.strictEqual(report.summary.failed, 1);
assert.strictEqual(report.summary.coverage_ratio, 0.3333);
assert.strictEqual(report.summary.oldest_capture_at, '2026-10-11T08:00:00Z');

// Deterministic repeatability
const repeat = evaluateFleetFreshness(fleetSnapshot, {
  fleet,
  evaluated_at: '2026-10-11T12:00:00Z',
  max_age_seconds: 3600,
});
assert.deepStrictEqual(report, repeat);

// Invalid inputs fail closed
assert.throws(() => evaluateFleetFreshness(fleetSnapshot, { max_age_seconds: 3600 }), /evaluated_at/);
assert.throws(() => evaluateFleetFreshness(fleetSnapshot, { evaluated_at: '2026-10-11T12:00:00Z', max_age_seconds: 0 }), /positive number/);

console.log('routeros-freshness.test.js: all tests passed');
