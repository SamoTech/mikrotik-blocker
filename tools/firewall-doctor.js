#!/usr/bin/env node
'use strict';

/**
 * MikroTik RouterOS Doctor — semantic configuration analyzer.
 *
 * The deterministic RouterOS parser owns syntax extraction. The semantic model
 * owns normalized resources. Doctor consumes that model and attaches official
 * knowledge provenance where a finding has a documented basis.
 */

const fs = require('fs');
const path = require('path');
const { parse } = require('./routeros-parser');
const { normalize } = require('./routeros-semantic');
const { createFinding, attachProvenance, sortFindings, summarizeFindings } = require('./finding-engine');

const KNOWLEDGE = new Map([
  ['firewall.filter-order', require('../docs/knowledge-base/records/firewall-filter-order.json')],
  ['firewall.ipv6-coverage', require('../docs/knowledge-base/records/firewall-ipv6-coverage.json')],
  ['firewall.fasttrack-bypass', require('../docs/knowledge-base/records/firewall-fasttrack-bypass.json')],
  ['system.services-hardening', require('../docs/knowledge-base/records/system-services-hardening.json')],
  ['system.default-admin-account', require('../docs/knowledge-base/records/system-default-admin-account.json')],
  ['ip.dns-open-resolver', require('../docs/knowledge-base/records/ip-dns-open-resolver.json')],
  ['ip.neighbor-discovery', require('../docs/knowledge-base/records/ip-neighbor-discovery.json')],
  ['tool.mac-server-access', require('../docs/knowledge-base/records/tool-mac-server-access.json')],
  ['tool.bandwidth-server', require('../docs/knowledge-base/records/tool-bandwidth-server.json')],
  ['ip.proxy-socks-exposure', require('../docs/knowledge-base/records/ip-proxy-socks-exposure.json')],
  ['system.remote-logging', require('../docs/knowledge-base/records/system-remote-logging.json')],
]);

const PLAINTEXT_SERVICES = new Set(['telnet', 'ftp', 'www', 'api']);
const ENCRYPTED_MGMT_SERVICES = new Set(['winbox', 'ssh', 'api-ssl', 'www-ssl']);

function parseAttrs(line) {
  const attrs = {};
  const re = /([\w-]+)=("(?:[^"\\]|\\.)*"|\S+)/g;
  let m;
  while ((m = re.exec(line))) attrs[m[1]] = m[2].replace(/^"|"$/g, '');
  return attrs;
}

function lineOf(resource) {
  return (resource && resource.source && resource.source.line) || (resource && resource.line) || '?';
}

function knowledgeFor(id) {
  return KNOWLEDGE.get(id) || null;
}

function withKnowledge(finding, knowledgeId) {
  const normalized = createFinding(finding);
  return attachProvenance(normalized, knowledgeFor(knowledgeId));
}

function dstPortMatches(dstPort, targets) {
  if (!dstPort) return false;
  const parts = String(dstPort).split(',').map(p => p.trim());
  return parts.some(p => targets.includes(p));
}

function analyzeModel(model) {
  if (!model || !Array.isArray(model.resources)) throw new TypeError('Semantic RouterOS model is required');

  const findings = [];
  const rules = [];
  const addressLists = new Map();
  const ipv4Rules = model.resources.filter(r => r.kind === 'firewall.filter');
  const ipv6Rules = model.resources.filter(r => r.kind === 'ipv6.firewall.filter');
  const ipv4Lists = model.resources.filter(r => r.kind === 'firewall.address-list');
  const ipv6Lists = model.resources.filter(r => r.kind === 'ipv6.firewall.address-list');

  const hasIPv4 = ipv4Rules.length > 0;
  const hasIPv6 = ipv6Rules.length > 0;
  let hasEstablished = false;
  let hasManagementProtection = false;
  let hasDnsInputDrop = false;
  let hasFastTrack = false;
  let hasForwardEstRelAcceptAfterFastTrack = false;
  let layer7Count = 0;

  for (const resource of [...ipv4Rules, ...ipv6Rules]) {
    const attrs = resource.attributes || {};
    const family = resource.kind === 'firewall.filter' ? 4 : 6;
    const isEstRel = attrs['connection-state'] && /(?:^|,)established(?:,|$)|(?:^|,)related(?:,|$)/.test(attrs['connection-state']);
    if (family === 4 && isEstRel) hasEstablished = true;
    if (family === 4 && attrs.chain === 'forward' && attrs.action === 'fasttrack-connection') hasFastTrack = true;
    if (family === 4 && hasFastTrack && attrs.chain === 'forward' && attrs.action === 'accept' && isEstRel) {
      hasForwardEstRelAcceptAfterFastTrack = true;
    }
    if (family === 4 && (attrs.action === 'drop' || attrs.action === 'reject') && dstPortMatches(attrs['dst-port'], ['8291', '22', '8728', '8729'])) {
      hasManagementProtection = true;
    }
    if (family === 4 && attrs.chain === 'input' && (attrs.action === 'drop' || attrs.action === 'reject') && dstPortMatches(attrs['dst-port'], ['53'])) {
      hasDnsInputDrop = true;
    }
    if (family === 4 && attrs['layer7-protocol']) layer7Count++;
    rules.push({ family, resource });
  }

  for (const resource of [...ipv4Lists, ...ipv6Lists]) {
    const attrs = resource.attributes || {};
    const family = resource.kind === 'firewall.address-list' ? 4 : 6;
    const key = `${family}|${attrs.list || ''}|${attrs.address || ''}`;
    addressLists.set(key, (addressLists.get(key) || 0) + 1);
  }

  if (hasIPv4 && !hasIPv6) {
    findings.push(withKnowledge({
      id: 'IPV6_COVERAGE', severity: 'high', title: 'IPv4 policy without IPv6 firewall coverage',
      evidence: 'The semantic model contains IPv4 firewall filter resources but no IPv6 firewall filter resources.',
      fix: 'Review the intended IPv6 design and mirror required controls in /ipv6 firewall filter when IPv6 is enabled.',
    }, 'firewall.ipv6-coverage'));
  }
  if (hasIPv4 && !hasEstablished) findings.push(withKnowledge({ id: 'STATEFUL_BASELINE', severity: 'medium', title: 'No established/related baseline detected', evidence: 'No IPv4 filter resource matched connection-state=established or related.', fix: 'Review rule ordering and add an appropriate stateful baseline for your router design.' }, 'firewall.filter-order'));
  if (layer7Count >= 3) findings.push({ id: 'LAYER7_COST', severity: 'medium', title: 'Multiple Layer7 rules detected', evidence: `${layer7Count} Layer7 matchers were detected in semantic firewall resources.`, fix: 'Prefer address-list/RAW classification where possible; keep Layer7 narrowly scoped because it can be expensive.' });
  if (hasIPv4 && !hasManagementProtection) findings.push({ id: 'MGMT_REVIEW', severity: 'medium', title: 'Management access protection needs review', evidence: 'No obvious drop rule for common management ports was detected in semantic IPv4 filter resources.', fix: 'Verify that WinBox/SSH/API management is restricted to trusted source addresses or interfaces.' });

  if (hasFastTrack && !hasForwardEstRelAcceptAfterFastTrack) {
    findings.push(withKnowledge({
      id: 'FASTTRACK_ACCEPT_MISSING',
      severity: 'medium',
      title: 'FastTrack rule missing following established/related accept',
      evidence: 'A forward fasttrack-connection rule was detected without a subsequent established/related accept rule.',
      fix: 'Place an action=accept connection-state=established,related rule directly after fasttrack-connection.',
    }, 'firewall.fasttrack-bypass'));
  }
  if (hasFastTrack) {
    findings.push(withKnowledge({
      id: 'FASTTRACK_BYPASS_REVIEW',
      severity: 'low',
      title: 'FastTrack bypasses queues, mangle, and IPsec',
      evidence: 'An IPv4 forward fasttrack-connection rule is configured.',
      fix: 'Confirm that traffic requiring simple queues, global queue trees, packet marks, or IPsec policy is excluded from FastTrack.',
    }, 'firewall.fasttrack-bypass'));
  }

  for (const resource of model.resources.filter(r => r.kind === 'ip.service')) {
    const attrs = resource.attributes || {};
    const serviceName = String(attrs.name || resource.target || '').toLowerCase();
    const disabled = attrs.disabled === 'yes' || resource.verb === 'disable';
    if (!serviceName || disabled) continue;
    if (PLAINTEXT_SERVICES.has(serviceName)) {
      findings.push(withKnowledge({
        id: 'INSECURE_SERVICE',
        severity: 'high',
        title: `Plaintext management service enabled (${serviceName})`,
        evidence: `Service "${serviceName}" is enabled in /ip/service at source line ${lineOf(resource)}.`,
        fix: `Disable "${serviceName}" if unused or restrict it to a trusted management subnet/VRF and prefer encrypted alternatives.`,
      }, 'system.services-hardening'));
    } else if (ENCRYPTED_MGMT_SERVICES.has(serviceName)) {
      const addr = String(attrs.address || '').trim();
      if (!addr || addr === '0.0.0.0/0' || addr === '::/0') {
        findings.push(withKnowledge({
          id: 'SERVICE_UNRESTRICTED',
          severity: 'medium',
          title: `Management service has no IP restriction (${serviceName})`,
          evidence: `Service "${serviceName}" is enabled without a restricted address list at source line ${lineOf(resource)}.`,
          fix: `Set address= on /ip/service "${serviceName}" to trusted management networks or VPN subnets.`,
        }, 'system.services-hardening'));
      }
    }
  }

  for (const resource of model.resources.filter(r => r.kind === 'user')) {
    const attrs = resource.attributes || {};
    const name = String(attrs.name || resource.target || '').toLowerCase();
    if (name === 'admin' && attrs.disabled !== 'yes' && resource.verb !== 'disable') {
      findings.push(withKnowledge({
        id: 'DEFAULT_ADMIN_ACTIVE',
        severity: 'medium',
        title: 'Default admin account is active',
        evidence: `User account "admin" is enabled in /user at source line ${lineOf(resource)}.`,
        fix: 'Create a named administrator account with a strong password, verify access, then disable the default admin account.',
      }, 'system.default-admin-account'));
    }
  }

  const dnsSettings = model.resources.filter(r => r.kind === 'ip.dns');
  if (dnsSettings.some(r => (r.attributes || {})['allow-remote-requests'] === 'yes') && !hasDnsInputDrop) {
    findings.push(withKnowledge({
      id: 'DNS_OPEN_RESOLVER',
      severity: 'high',
      title: 'DNS remote requests enabled without input drop rule',
      evidence: 'allow-remote-requests=yes is set in /ip/dns and no IPv4 input drop/reject rule for port 53 was detected.',
      fix: 'Drop UDP and TCP port 53 from untrusted/WAN interfaces in /ip/firewall/filter input chain or disable allow-remote-requests.',
    }, 'ip.dns-open-resolver'));
  }

  for (const resource of model.resources.filter(r => r.kind === 'ip.neighbor.discovery')) {
    const list = String((resource.attributes || {})['discover-interface-list'] || '').toLowerCase();
    if (list === 'all') {
      findings.push(withKnowledge({
        id: 'NEIGHBOR_DISCOVERY_EXPOSED',
        severity: 'medium',
        title: 'Neighbor discovery enabled on all interfaces',
        evidence: `discover-interface-list=all configured at source line ${lineOf(resource)}.`,
        fix: 'Restrict /ip/neighbor/discovery-settings discover-interface-list to trusted LAN/management interfaces.',
      }, 'ip.neighbor-discovery'));
    }
  }

  for (const resource of model.resources.filter(r => r.kind === 'tool.mac-server')) {
    const list = String((resource.attributes || {})['allowed-interface-list'] || '').toLowerCase();
    if (list === 'all') {
      findings.push(withKnowledge({
        id: 'MAC_SERVER_EXPOSED',
        severity: 'high',
        title: 'MAC server allowed on all interfaces',
        evidence: `allowed-interface-list=all configured in ${resource.path} at source line ${lineOf(resource)}.`,
        fix: 'Restrict allowed-interface-list to a dedicated trusted LAN/management interface list or none; IP firewall rules do not stop Layer-2 MAC access.',
      }, 'tool.mac-server-access'));
    }
  }

  for (const resource of model.resources.filter(r => r.kind === 'tool.bandwidth-server')) {
    const attrs = resource.attributes || {};
    if (attrs.enabled === 'yes' || attrs.authenticate === 'no') {
      findings.push(withKnowledge({
        id: 'BANDWIDTH_SERVER_ENABLED',
        severity: attrs.authenticate === 'no' ? 'high' : 'medium',
        title: attrs.authenticate === 'no' ? 'Bandwidth server enabled without authentication' : 'Bandwidth test server enabled',
        evidence: `/tool/bandwidth-server reports enabled=${attrs.enabled || 'default'}, authenticate=${attrs.authenticate || 'default'} at source line ${lineOf(resource)}.`,
        fix: 'Disable /tool/bandwidth-server when unused, or require authentication and block TCP/UDP 2000+ from untrusted interfaces.',
      }, 'tool.bandwidth-server'));
    }
  }

  for (const resource of model.resources.filter(r => r.kind === 'ip.proxy' || r.kind === 'ip.socks')) {
    const attrs = resource.attributes || {};
    if (attrs.enabled === 'yes') {
      findings.push(withKnowledge({
        id: 'PROXY_OR_SOCKS_ENABLED',
        severity: 'high',
        title: `Relay proxy service enabled (${resource.kind})`,
        evidence: `${resource.path} has enabled=yes at source line ${lineOf(resource)}.`,
        fix: `Disable ${resource.path} if unused, or enforce strict ACLs and firewall input rules to prevent open-proxy abuse.`,
      }, 'ip.proxy-socks-exposure'));
    }
  }

  const loggingRules = model.resources.filter(r => r.kind === 'system.logging');
  if (loggingRules.length > 0 && !loggingRules.some(r => (r.attributes || {}).action === 'remote')) {
    findings.push(withKnowledge({
      id: 'REMOTE_LOGGING_MISSING',
      severity: 'informational',
      title: 'No remote syslog logging rule detected',
      evidence: `${loggingRules.length} logging rule(s) found without any rule targeting action=remote.`,
      fix: 'Forward critical, error, and account topics to a remote syslog or CEF collector for durable audit history.',
    }, 'system.remote-logging'));
  }

  for (const [key, count] of addressLists) {
    if (count > 1) {
      const [, list, address] = key.split('|');
      findings.push({ id: 'DUPLICATE_ADDRESS', severity: 'low', title: 'Duplicate address-list entry', evidence: `${list} contains ${address} ${count} times.`, fix: 'Deduplicate generated/static entries to reduce configuration noise.' });
    }
  }

  const terminal = new Set();
  for (const rule of rules) {
    const a = rule.resource.attributes || {};
    const key = `family=${rule.family}&` + ['chain', 'src-address', 'dst-address', 'src-address-list', 'dst-address-list', 'protocol', 'dst-port', 'in-interface', 'out-interface'].map(k => `${k}=${a[k] || ''}`).join('&');
    const sourceLine = lineOf(rule.resource);
    if (terminal.has(key)) findings.push(withKnowledge({ id: 'SHADOWED_RULE', severity: 'medium', title: 'Potentially shadowed duplicate rule', evidence: `Resource ${rule.resource.identity} repeats an earlier match signature at source line ${sourceLine}.`, fix: 'Review rule order and remove or intentionally reorder duplicate rules.' }, 'firewall.filter-order'));
    if (a.action === 'drop' || a.action === 'reject') terminal.add(key);
  }

  const normalizedFindings = sortFindings(findings.map(f => createFinding({
    ...f,
    engine: { name: 'RouterOS Doctor', model: model.schemaVersion },
    routeros: model.routeros,
  })));

  return {
    schema_version: '2.0',
    engine: { name: 'RouterOS Doctor', model: model.schemaVersion },
    routeros: model.routeros,
    source: model.source,
    summary: {
      ...summarizeFindings(normalizedFindings),
    },
    coverage: { ipv4: hasIPv4, ipv6: hasIPv6, ipv4_rules: ipv4Rules.length, ipv6_rules: ipv6Rules.length, ipv4_address_lists: ipv4Lists.length, ipv6_address_lists: ipv6Lists.length },
    model: { fingerprint: model.fingerprint, resources: model.statistics },
    findings: normalizedFindings,
  };
}

function analyze(config) {
  const parsed = parse(String(config || ''));
  const model = normalize(parsed);
  return analyzeModel(model);
}

function formatReport(result) {
  const lines = [`RouterOS Doctor — ${result.summary.findings} finding(s)`, `Coverage: IPv4=${result.coverage.ipv4 ? 'yes' : 'no'} IPv6=${result.coverage.ipv6 ? 'yes' : 'no'}`, `Model: ${result.model.fingerprint}`, ''];
  if (!result.findings.length) lines.push('No findings. This is not a proof of a secure configuration; review remains necessary.');
  for (const f of result.findings) {
    lines.push(`[${f.severity.toUpperCase()}] ${f.title}`);
    lines.push(`  Evidence: ${f.evidence}`);
    if (f.provenance) lines.push(`  Source: ${f.provenance.source.title} — ${f.provenance.source.section}`);
    lines.push(`  Fix: ${f.fix}`, '');
  }
  return lines.join('\n');
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('Usage: node tools/firewall-doctor.js <router-export.rsc> [--json]'); process.exit(2); }
  const result = analyze(fs.readFileSync(path.resolve(file), 'utf8'));
  console.log(process.argv.includes('--json') ? JSON.stringify(result, null, 2) : formatReport(result));
  process.exit(result.summary.critical || result.summary.high ? 1 : 0);
}

module.exports = { analyze, analyzeModel, formatReport, parseAttrs, knowledgeFor };
