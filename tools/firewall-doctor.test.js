'use strict';
const assert = require('assert');
const { analyze, analyzeModel, parseAttrs } = require('./firewall-doctor');
const { parse } = require('./routeros-parser');
const { normalize } = require('./routeros-semantic');

assert.deepStrictEqual(parseAttrs('add chain=forward dst-port=443 action=drop comment="test rule"'), {
  chain: 'forward', 'dst-port': '443', action: 'drop', comment: 'test rule'
});

const ipv4Only = `/ip firewall filter\nadd chain=forward connection-state=established,related action=accept\nadd chain=forward dst-address-list=blocked action=drop\n/ip firewall address-list\nadd list=blocked address=203.0.113.10 comment="example"`;
const result = analyze(ipv4Only);
assert.strictEqual(result.coverage.ipv4, true);
assert.strictEqual(result.coverage.ipv6, false);
assert.ok(result.findings.some(f => f.id === 'IPV6_COVERAGE'));
const ipv6Finding = result.findings.find(f => f.id === 'IPV6_COVERAGE');
assert.strictEqual(ipv6Finding.provenance.knowledge_id, 'firewall.ipv6-coverage');
assert.ok(ipv6Finding.provenance.source.url.includes('help.mikrotik.com'));
assert.strictEqual(result.schema_version, '2.0');
assert.ok(result.findings.every(f => f.check_id && f.rule_id && f.kind && f.status));
assert.strictEqual(ipv6Finding.confidence, 'high');
assert.strictEqual(result.engine.name, 'RouterOS Doctor');
assert.ok(result.model.fingerprint);

const layer7 = `/ip firewall filter\nadd chain=forward layer7-protocol=a action=drop\nadd chain=forward layer7-protocol=b action=drop\nadd chain=forward layer7-protocol=c action=drop\nadd chain=forward layer7-protocol=d action=drop\n`;
assert.ok(analyze(layer7).findings.some(f => f.id === 'LAYER7_COST'));

const duplicate = `/ip firewall address-list\nadd list=blocked address=203.0.113.5\nadd list=blocked address=203.0.113.5`;
assert.ok(analyze(duplicate).findings.some(f => f.id === 'DUPLICATE_ADDRESS'));

const model = normalize(parse(`/ip firewall filter\nadd chain=input action=drop dst-port=22\n`));
const direct = analyzeModel(model);
assert.strictEqual(direct.model.fingerprint, model.fingerprint);
assert.strictEqual(direct.coverage.ipv4, true);

const crossFamily = `/ip firewall filter\nadd chain=input dst-port=22 protocol=tcp action=drop\n/ipv6 firewall filter\nadd chain=input dst-port=22 protocol=tcp action=drop\n`;
assert.strictEqual(analyze(crossFamily).findings.some(f => f.id === 'SHADOWED_RULE'), false);

const shadowed = `/ip firewall filter\nadd chain=input dst-port=22 protocol=tcp action=drop\nadd chain=input dst-port=22 protocol=tcp action=accept\n`;
const shadowedFinding = analyze(shadowed).findings.find(f => f.id === 'SHADOWED_RULE');
assert.ok(shadowedFinding, 'Duplicate same-family rule after drop must be flagged as shadowed.');
assert.ok(shadowedFinding.evidence.includes('source line 3'), `Expected source line 3 in evidence, got: ${shadowedFinding.evidence}`);

const fs = require('fs');
const path = require('path');
const fullAudit = analyze(fs.readFileSync(path.join(__dirname, 'routeros-fixtures', 'routeros7-full-audit.rsc'), 'utf8'));
const fullIds = new Set(fullAudit.findings.map(f => f.id));
for (const expectedId of [
  'INSECURE_SERVICE',
  'SERVICE_UNRESTRICTED',
  'DEFAULT_ADMIN_ACTIVE',
  'DNS_OPEN_RESOLVER',
  'NEIGHBOR_DISCOVERY_EXPOSED',
  'MAC_SERVER_EXPOSED',
  'BANDWIDTH_SERVER_ENABLED',
  'PROXY_OR_SOCKS_ENABLED',
  'FASTTRACK_ACCEPT_MISSING',
  'FASTTRACK_BYPASS_REVIEW',
  'REMOTE_LOGGING_MISSING',
]) {
  assert.ok(fullIds.has(expectedId), `Expected finding ${expectedId} in routeros7-full-audit.rsc`);
  const f = fullAudit.findings.find(item => item.id === expectedId);
  assert.ok(f.provenance && f.provenance.source && /^https:\/\/(help|manual)\.mikrotik\.com\//.test(f.provenance.source.url), `Finding ${expectedId} must have official MikroTik provenance`);
}

const legacyHardened = analyze(fs.readFileSync(path.join(__dirname, 'routeros-fixtures', 'routeros6-legacy.rsc'), 'utf8'));
const legacyIds = new Set(legacyHardened.findings.map(f => f.id));
for (const absentId of [
  'IPV6_COVERAGE',
  'INSECURE_SERVICE',
  'SERVICE_UNRESTRICTED',
  'DEFAULT_ADMIN_ACTIVE',
  'DNS_OPEN_RESOLVER',
  'NEIGHBOR_DISCOVERY_EXPOSED',
  'MAC_SERVER_EXPOSED',
  'BANDWIDTH_SERVER_ENABLED',
  'PROXY_OR_SOCKS_ENABLED',
  'REMOTE_LOGGING_MISSING',
]) {
  assert.strictEqual(legacyIds.has(absentId), false, `Hardened fixture should not trigger ${absentId}`);
}

console.log('Firewall Doctor tests passed');
