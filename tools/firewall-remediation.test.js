'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { buildRemediation, remediationFor } = require('./firewall-remediation');

const fullFixture = fs.readFileSync(path.join(__dirname, 'routeros-fixtures', 'routeros7-full-audit.rsc'), 'utf8');
const result = buildRemediation(fullFixture);

assert.strictEqual(result.schema_version, '1.1');
assert.strictEqual(result.safe_mode, true);
assert.strictEqual(result.read_only, true);
assert.strictEqual(result.mutation_enabled, false);
assert.ok(result.summary.proposed_changes >= 6, `Expected >= 6 proposed changes, got ${result.summary.proposed_changes}`);
assert.ok(result.summary.review_only >= 4, `Expected >= 4 review-only notes, got ${result.summary.review_only}`);
assert.ok(result.patch.includes('set telnet disabled=yes'));
assert.ok(result.patch.includes('set ftp disabled=yes'));
assert.ok(result.patch.includes('set www disabled=yes'));
assert.ok(result.patch.includes('drop WAN DNS udp'));
assert.ok(result.patch.includes('/tool mac-server'));
assert.ok(result.patch.includes('/tool bandwidth-server'));
assert.ok(result.patch.includes('/ip proxy'));
assert.ok(result.patch.includes('/ip socks'));
assert.ok(result.rollback.includes('set telnet disabled=no'));
assert.ok(result.rollback.includes('drop WAN DNS tcp'));

// Untrusted service names must never be interpolated into RouterOS commands
const injected = remediationFor({
  id: 'INSECURE_SERVICE',
  evidence: 'Service "telnet; /system reboot" is enabled in /ip/service at source line 1.',
});
assert.strictEqual(injected.safety, 'review_only');
assert.ok(!injected.patch.includes('reboot'));

// Safe fallback for unknown finding
assert.strictEqual(remediationFor({ id: 'UNKNOWN_FUTURE_FINDING' }), null);

console.log('firewall-remediation.test.js: all tests passed');
