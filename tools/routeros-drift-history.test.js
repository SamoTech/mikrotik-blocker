'use strict';

const assert = require('assert');
const { createSnapshot } = require('./routeros-snapshot');
const { createDriftReport } = require('./routeros-drift');
const {
  createDriftHistory,
  appendDriftHistory,
  recordDriftAcknowledgment,
  activeAcknowledgments,
  validateDriftHistory,
  entryHash,
  ackHash,
  historyFingerprint,
} = require('./routeros-drift-history');

function makeSnapshot(action, comment, capturedAt, semFp) {
  return createSnapshot({
    fingerprint: semFp,
    routeros: { major: 7, version: '7.21.4' },
    source: { name: 'fixture' },
    resources: [
      {
        kind: 'firewall.filter',
        path: '/ip/firewall/filter',
        identity: `firewall.filter:comment=${comment}`,
        attributes: { chain: 'input', comment, action },
        source: { commandIndex: 0, line: 1, endLine: 1, raw: null },
        status: 'recognized',
        order: 0,
      },
    ],
    diagnostics: [],
  }, { captured_at: capturedAt });
}

const desired = {
  schema_version: '1.0',
  complete: true,
  routeros: { major: 7 },
  resources: [
    { kind: 'firewall.filter', path: '/ip/firewall/filter', attributes: { chain: 'input', comment: 'Allow mgmt', action: 'drop' }, order: 0 },
  ],
};

const snap1 = makeSnapshot('accept', 'Allow mgmt', '2026-10-11T09:00:00Z', 'sem-1');
const snap2 = makeSnapshot('accept', 'Allow mgmt', '2026-10-11T10:00:00Z', 'sem-2');
const report1 = createDriftReport(snap1, desired, { evaluated_at: '2026-10-11T10:00:00Z' });
const report2 = createDriftReport(snap2, desired, { evaluated_at: '2026-10-11T12:00:00Z' });
const item1 = report1.items[0];
assert.ok(item1, 'Drift report must include at least one item.');

const empty = createDriftHistory({ target_id: 'router:core-01' });
assert.strictEqual(empty.read_only, true);
assert.strictEqual(empty.mutation_enabled, false);
assert.strictEqual(empty.reconciliation_executable, false);
assert.strictEqual(validateDriftHistory(empty, { target_id: 'router:core-01' }).valid, true);
assert.strictEqual(Object.isFrozen(empty), true);

const h1 = appendDriftHistory(empty, report1, { recorded_at: '2026-10-11T10:05:00Z' });
assert.strictEqual(h1.entries.length, 1);
assert.strictEqual(h1.entries[0].previous_entry_hash, null);
assert.strictEqual(validateDriftHistory(h1).valid, true);

// Original history stays immutable
assert.strictEqual(empty.entries.length, 0);

// Reject duplicate report fingerprint and backwards recorded_at
assert.throws(() => appendDriftHistory(h1, report1, { recorded_at: '2026-10-11T10:10:00Z' }), /Duplicate drift report fingerprint/);
assert.throws(() => appendDriftHistory(h1, report2, { recorded_at: '2026-10-11T09:00:00Z' }), /must not precede/);

const h2 = appendDriftHistory(h1, report2, { recorded_at: '2026-10-11T12:05:00Z' });
assert.strictEqual(h2.entries.length, 2);
assert.strictEqual(h2.entries[1].previous_entry_hash, h2.entries[0].entry_hash);
assert.strictEqual(validateDriftHistory(h2).valid, true);

// Deterministic repeatability
const h1Repeat = appendDriftHistory(empty, report1, { recorded_at: '2026-10-11T10:05:00Z' });
assert.deepStrictEqual(h1, h1Repeat);

// Accept drift with explicit approval ref and expiry
const hAccepted = recordDriftAcknowledgment(h2, {
  report_id: report1.id,
  report_fingerprint: report1.fingerprint,
  item_id: item1.id,
  decision: 'accepted',
  reason: 'Maintenance exception approved',
  actor: 'operator@example',
  approval_ref: 'CHG-2001',
  decided_at: '2026-10-11T12:10:00Z',
  expires_at: '2026-10-12T12:10:00Z',
});
assert.strictEqual(validateDriftHistory(hAccepted).valid, true);
// Underlying report evidence must remain intact
assert.strictEqual(hAccepted.entries[0].report.items.length, report1.items.length);

const activeNow = activeAcknowledgments(hAccepted, { evaluated_at: '2026-10-11T18:00:00Z' });
assert.strictEqual(activeNow.length, 1);
assert.strictEqual(activeNow[0].effective_state, 'accepted');

const activeLater = activeAcknowledgments(hAccepted, { evaluated_at: '2026-10-13T00:00:00Z' });
assert.strictEqual(activeLater.length, 1);
assert.strictEqual(activeLater[0].effective_state, 'expired');

// Later rejection supersedes acceptance without deleting prior history
const hRejected = recordDriftAcknowledgment(hAccepted, {
  report_id: report1.id,
  report_fingerprint: report1.fingerprint,
  item_id: item1.id,
  decision: 'rejected',
  reason: 'Maintenance window revoked',
  actor: 'secops@example',
  approval_ref: 'CHG-2002',
  decided_at: '2026-10-11T13:00:00Z',
});
assert.strictEqual(hRejected.acknowledgments.length, 2);
assert.strictEqual(hRejected.acknowledgments[1].previous_ack_hash, hRejected.acknowledgments[0].ack_hash);
assert.strictEqual(validateDriftHistory(hRejected).valid, true);
assert.strictEqual(activeAcknowledgments(hRejected, { evaluated_at: '2026-10-11T18:00:00Z' })[0].effective_state, 'rejected');

// Reject invalid inputs / caller-controlled hashes / secrets
assert.throws(() => createDriftHistory({ target_id: 'router:1', id: 'forged' }), /User-controlled/);
assert.throws(() => createDriftHistory({ target_id: 'router:1', fingerprint: 'forged' }), /User-controlled/);
assert.throws(() => createDriftHistory({ target_id: '' }), /non-empty/);
assert.throws(() => appendDriftHistory(empty, report1, { recorded_at: '2026-10-11T10:00:00Z', entry_hash: 'forged' }), /User-controlled/);
assert.throws(() => activeAcknowledgments(hAccepted, {}), /evaluated_at/);
assert.throws(() => recordDriftAcknowledgment(h2, {
  report_id: report1.id,
  report_fingerprint: report1.fingerprint,
  item_id: item1.id,
  decision: 'accepted',
  reason: 'Missing expiry',
  actor: 'op',
  approval_ref: 'CHG-1',
  decided_at: '2026-10-11T12:10:00Z',
}), /expires_at/);
assert.throws(() => recordDriftAcknowledgment(h2, {
  report_id: report1.id,
  report_fingerprint: report1.fingerprint,
  item_id: item1.id,
  decision: 'accepted',
  reason: 'Expired before decided',
  actor: 'op',
  approval_ref: 'CHG-1',
  decided_at: '2026-10-11T12:10:00Z',
  expires_at: '2026-10-11T12:00:00Z',
}), /strictly after/);
assert.throws(() => recordDriftAcknowledgment(h2, {
  report_id: report1.id,
  report_fingerprint: report1.fingerprint,
  item_id: 'nonexistent-item',
  decision: 'rejected',
  reason: 'Bad ref',
  actor: 'op',
  approval_ref: 'CHG-1',
  decided_at: '2026-10-11T12:10:00Z',
}), /does not exist/);
assert.throws(() => recordDriftAcknowledgment(h2, {
  report_id: report1.id,
  report_fingerprint: report1.fingerprint,
  item_id: item1.id,
  decision: 'rejected',
  reason: 'Secret leak',
  actor: 'op',
  approval_ref: 'CHG-1',
  decided_at: '2026-10-11T12:10:00Z',
  api_token: 'never-allow',
}), /Secret-bearing/);

// Tampering tests including recomputed hashes
const brokenChain = JSON.parse(JSON.stringify(h2));
brokenChain.entries[1].previous_entry_hash = '0'.repeat(64);
brokenChain.entries[1].entry_hash = entryHash(brokenChain.entries[1]);
brokenChain.fingerprint = historyFingerprint(brokenChain);
assert.strictEqual(validateDriftHistory(brokenChain).valid, false);

const tamperedAckItem = JSON.parse(JSON.stringify(hAccepted));
tamperedAckItem.acknowledgments[0].item_id = 'forged-item';
tamperedAckItem.acknowledgments[0].ack_hash = ackHash(tamperedAckItem.acknowledgments[0]);
tamperedAckItem.fingerprint = historyFingerprint(tamperedAckItem);
assert.strictEqual(validateDriftHistory(tamperedAckItem).valid, false);

const tamperedTarget = JSON.parse(JSON.stringify(h2));
tamperedTarget.target_id = 'router:other';
tamperedTarget.fingerprint = historyFingerprint(tamperedTarget);
assert.strictEqual(validateDriftHistory(tamperedTarget).valid, false);

const mutationEnabled = JSON.parse(JSON.stringify(h2));
mutationEnabled.mutation_enabled = true;
mutationEnabled.fingerprint = historyFingerprint(mutationEnabled);
assert.strictEqual(validateDriftHistory(mutationEnabled).valid, false);

console.log('routeros-drift-history.test.js: all tests passed');
