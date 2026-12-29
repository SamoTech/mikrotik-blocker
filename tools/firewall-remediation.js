#!/usr/bin/env node
'use strict';

/**
 * Safe remediation layer for RouterOS Doctor.
 *
 * Never modifies a router and never mutates the source export. Produces
 * reviewable, allowlisted RouterOS patch + rollback artifacts for findings.
 */

const { analyze } = require('./firewall-doctor');

const MARKER = '# MikroTik Config Manager — RouterOS Doctor remediation';
const PLAINTEXT_SERVICES = new Set(['telnet', 'ftp', 'www', 'api']);
const ENCRYPTED_MGMT_SERVICES = new Set(['winbox', 'ssh', 'api-ssl', 'www-ssl']);

function extractAllowedService(evidence, allowlist) {
  const match = String(evidence || '').match(/Service "([a-z-]+)"/);
  if (!match) return null;
  return allowlist.has(match[1]) ? match[1] : null;
}

function remediationFor(finding) {
  switch (finding.id) {
    case 'IPV6_COVERAGE':
      return {
        id: 'add-ipv6-review-guard',
        title: 'Add an IPv6 review guard',
        rationale: 'The export has IPv4 firewall filtering but no IPv6 firewall filter section.',
        patch: [
          MARKER,
          '# REVIEW REQUIRED: confirm the intended IPv6 policy before applying.',
          '/ipv6 firewall filter',
          'add chain=forward action=drop dst-address-list=blocked comment="MikroTik Blocker: IPv6 review guard"',
        ].join('\n'),
        rollback: [
          '# MikroTik Blocker — rollback IPv6 review guard',
          '/ipv6 firewall filter remove [find comment="MikroTik Blocker: IPv6 review guard"]',
        ].join('\n'),
        safety: 'review_required',
      };
    case 'STATEFUL_BASELINE':
      return {
        id: 'add-stateful-review-guard',
        title: 'Add an established/related review rule',
        rationale: 'No established/related IPv4 baseline was detected.',
        patch: [
          MARKER,
          '# REVIEW REQUIRED: place this rule according to the router policy.',
          '/ip firewall filter',
          'add chain=forward action=accept connection-state=established,related comment="MikroTik Blocker: stateful baseline"',
        ].join('\n'),
        rollback: [
          '# MikroTik Blocker — rollback stateful baseline',
          '/ip firewall filter remove [find comment="MikroTik Blocker: stateful baseline"]',
        ].join('\n'),
        safety: 'review_required',
      };
    case 'INSECURE_SERVICE': {
      const svc = extractAllowedService(finding.evidence, PLAINTEXT_SERVICES);
      if (!svc) {
        return {
          id: 'disable-insecure-service-review-only',
          title: 'Disable plaintext management service (manual review)',
          rationale: 'An unencrypted management service appears enabled in /ip/service.',
          patch: `${MARKER}\n# REVIEW ONLY: disable unused telnet/ftp/www/api services under /ip/service.`,
          rollback: '# No automatic rollback required: review-only recommendation.',
          safety: 'review_only',
        };
      }
      return {
        id: `disable-service-${svc}`,
        title: `Disable plaintext service "${svc}"`,
        rationale: `Service "${svc}" is enabled without encryption in /ip/service.`,
        patch: [
          MARKER,
          `# REVIEW REQUIRED: confirm no automation depends on "${svc}" before disabling.`,
          '/ip service',
          `set ${svc} disabled=yes`,
        ].join('\n'),
        rollback: [
          `# Rollback: re-enable "${svc}" service`,
          '/ip service',
          `set ${svc} disabled=no`,
        ].join('\n'),
        safety: 'review_required',
      };
    }
    case 'SERVICE_UNRESTRICTED': {
      const svc = extractAllowedService(finding.evidence, ENCRYPTED_MGMT_SERVICES) || 'winbox';
      return {
        id: `restrict-service-${svc}-review-only`,
        title: `Restrict "${svc}" source addresses (manual review)`,
        rationale: `Management service "${svc}" is enabled without an IP restriction.`,
        patch: [
          MARKER,
          `# REVIEW ONLY: replace <MGMT_CIDR> with your trusted admin/VPN subnet before running.`,
          `# /ip service set ${svc} address=<MGMT_CIDR>`,
        ].join('\n'),
        rollback: '# No automatic rollback required: review-only recommendation.',
        safety: 'review_only',
      };
    }
    case 'DEFAULT_ADMIN_ACTIVE':
      return {
        id: 'default-admin-review-only',
        title: 'Replace default admin account (manual review)',
        rationale: 'The default "admin" username is active.',
        patch: [
          MARKER,
          '# REVIEW ONLY — never disable admin until your named account is verified.',
          '# 1. Create a named admin user in /user with a strong password.',
          '# 2. Test logging in with the new user in a separate session.',
          '# 3. Run: /user disable admin',
        ].join('\n'),
        rollback: '# No automatic rollback required: review-only recommendation.',
        safety: 'review_only',
      };
    case 'DNS_OPEN_RESOLVER':
      return {
        id: 'block-wan-dns',
        title: 'Block WAN DNS queries (TCP/UDP 53)',
        rationale: 'allow-remote-requests=yes is enabled without an obvious port 53 input drop rule.',
        patch: [
          MARKER,
          '# REVIEW REQUIRED: verify WAN is the correct untrusted interface list before applying.',
          '/ip firewall filter',
          'add chain=input action=drop protocol=udp dst-port=53 in-interface-list=WAN comment="MikroTik Blocker: drop WAN DNS udp"',
          'add chain=input action=drop protocol=tcp dst-port=53 in-interface-list=WAN comment="MikroTik Blocker: drop WAN DNS tcp"',
        ].join('\n'),
        rollback: [
          '# MikroTik Blocker — rollback WAN DNS drop rules',
          '/ip firewall filter remove [find comment="MikroTik Blocker: drop WAN DNS udp"]',
          '/ip firewall filter remove [find comment="MikroTik Blocker: drop WAN DNS tcp"]',
        ].join('\n'),
        safety: 'review_required',
      };
    case 'NEIGHBOR_DISCOVERY_EXPOSED':
      return {
        id: 'restrict-neighbor-discovery',
        title: 'Restrict neighbor discovery to LAN interface list',
        rationale: 'MNDP/CDP/LLDP discovery is enabled on all interfaces.',
        patch: [
          MARKER,
          '# REVIEW REQUIRED: ensure the LAN interface list exists before applying.',
          '/ip neighbor discovery-settings',
          'set discover-interface-list=LAN',
        ].join('\n'),
        rollback: [
          '# Rollback: restore neighbor discovery interface list',
          '/ip neighbor discovery-settings',
          'set discover-interface-list=all',
        ].join('\n'),
        safety: 'review_required',
      };
    case 'MAC_SERVER_EXPOSED':
      return {
        id: 'restrict-mac-server',
        title: 'Restrict MAC server access to LAN interface list',
        rationale: 'MAC Telnet/WinBox bypasses IP firewall rules and is allowed on all interfaces.',
        patch: [
          MARKER,
          '# REVIEW REQUIRED: verify your management interface is a member of LAN before applying.',
          '/tool mac-server',
          'set allowed-interface-list=LAN',
          '/tool mac-server mac-winbox',
          'set allowed-interface-list=LAN',
        ].join('\n'),
        rollback: [
          '# Rollback: restore MAC server interface list',
          '/tool mac-server',
          'set allowed-interface-list=all',
          '/tool mac-server mac-winbox',
          'set allowed-interface-list=all',
        ].join('\n'),
        safety: 'review_required',
      };
    case 'BANDWIDTH_SERVER_ENABLED':
      return {
        id: 'disable-bandwidth-server',
        title: 'Disable bandwidth test server',
        rationale: '/tool/bandwidth-server exposes TCP/UDP 2000+ and can exhaust CPU/bandwidth.',
        patch: [
          MARKER,
          '# REVIEW REQUIRED: confirm no active throughput testing depends on btest server.',
          '/tool bandwidth-server',
          'set enabled=no authenticate=yes',
        ].join('\n'),
        rollback: [
          '# Rollback: re-enable bandwidth test server (keep authenticate=yes)',
          '/tool bandwidth-server',
          'set enabled=yes authenticate=yes',
        ].join('\n'),
        safety: 'review_required',
      };
    case 'PROXY_OR_SOCKS_ENABLED': {
      const isSocks = String(finding.evidence || '').includes('/ip/socks');
      const menu = isSocks ? '/ip socks' : '/ip proxy';
      const label = isSocks ? 'SOCKS' : 'HTTP proxy';
      return {
        id: isSocks ? 'disable-socks-proxy' : 'disable-http-proxy',
        title: `Disable ${label} service`,
        rationale: `${menu} is enabled and can relay traffic if not strictly restricted.`,
        patch: [
          MARKER,
          `# REVIEW REQUIRED: confirm no clients require ${label} before disabling.`,
          menu,
          'set enabled=no',
        ].join('\n'),
        rollback: [
          `# Rollback: re-enable ${label}`,
          menu,
          'set enabled=yes',
        ].join('\n'),
        safety: 'review_required',
      };
    }
    case 'FASTTRACK_ACCEPT_MISSING':
      return {
        id: 'fasttrack-accept-review-only',
        title: 'Add established/related accept after FastTrack (manual review)',
        rationale: 'FastTrack does not handle every packet of a connection on the fast path.',
        patch: [
          MARKER,
          '# REVIEW ONLY: place directly after your fasttrack-connection rule:',
          '# /ip firewall filter add chain=forward action=accept connection-state=established,related',
        ].join('\n'),
        rollback: '# No automatic rollback required: review-only recommendation.',
        safety: 'review_only',
      };
    case 'FASTTRACK_BYPASS_REVIEW':
      return {
        id: 'fasttrack-bypass-review-only',
        title: 'Verify FastTrack bypass impact (manual review)',
        rationale: 'FastTracked traffic bypasses simple queues, global queue trees, mangle marks, and IPsec.',
        patch: `${MARKER}\n# REVIEW ONLY: exclude traffic requiring queues, mangle, or IPsec from FastTrack.`,
        rollback: '# No automatic rollback required: review-only recommendation.',
        safety: 'review_only',
      };
    case 'REMOTE_LOGGING_MISSING':
      return {
        id: 'remote-logging-review-only',
        title: 'Configure remote syslog collector (manual review)',
        rationale: 'No logging rule targets action=remote for durable auditability.',
        patch: [
          MARKER,
          '# REVIEW ONLY: replace <SYSLOG_IP> with your central log collector.',
          '# /system logging action set [find name="remote"] remote=<SYSLOG_IP> remote-log-format=syslog',
          '# /system logging add action=remote topics=critical',
          '# /system logging add action=remote topics=account',
        ].join('\n'),
        rollback: '# No automatic rollback required: review-only recommendation.',
        safety: 'review_only',
      };
    case 'SHADOWED_RULE':
      return {
        id: 'shadowed-rule-review-only',
        title: 'Review shadowed firewall rule order',
        rationale: 'An earlier drop/reject rule shares the same match signature in the same IP family.',
        patch: `${MARKER}\n# REVIEW ONLY: verify rule ordering before removing or reordering rules.`,
        rollback: '# No automatic rollback required: review-only recommendation.',
        safety: 'review_only',
      };
    case 'DUPLICATE_ADDRESS':
      return {
        id: 'duplicate-address-review-only',
        title: 'Deduplicate repeated address-list entry',
        rationale: 'Duplicate address-list entries increase configuration noise.',
        patch: `${MARKER}\n# REVIEW ONLY: deduplicate generated or static address-list entries.`,
        rollback: '# No automatic rollback required: review-only recommendation.',
        safety: 'review_only',
      };
    case 'MGMT_REVIEW':
      return {
        id: 'management-review-only',
        title: 'Generate a management-access review note',
        rationale: 'The analyzer did not find an obvious protection rule for common management ports.',
        patch: [
          MARKER,
          '# REVIEW ONLY — no automatic management rule is generated.',
          '# Restrict WinBox/SSH/API access to trusted source addresses/interfaces.',
          '# Verify the existing policy before changing management access.',
        ].join('\n'),
        rollback: '# No automatic rollback required: review-only recommendation.',
        safety: 'review_only',
      };
    case 'LAYER7_COST':
      return {
        id: 'layer7-review-only',
        title: 'Generate a Layer7 performance review note',
        rationale: 'Multiple Layer7 matchers were detected.',
        patch: [
          MARKER,
          '# REVIEW ONLY — no Layer7 rules are removed automatically.',
          '# Prefer address-list/RAW classification where practical.',
          '# Measure router CPU before and after any Layer7 change.',
        ].join('\n'),
        rollback: '# No automatic rollback required: review-only recommendation.',
        safety: 'review_only',
      };
    default:
      return null;
  }
}

function buildRemediation(config) {
  const analysis = analyze(config);
  const remediations = analysis.findings.map(remediationFor).filter(Boolean);
  const patch = remediations.map(r => `# ${r.title}\n${r.patch}`).join('\n\n');
  const rollback = remediations.map(r => r.rollback).join('\n\n');

  return {
    schema_version: '1.1',
    source: 'RouterOS Doctor',
    safe_mode: true,
    read_only: true,
    mutation_enabled: false,
    summary: {
      findings: analysis.summary.findings,
      proposed_changes: remediations.filter(r => r.safety === 'review_required').length,
      review_only: remediations.filter(r => r.safety === 'review_only').length,
    },
    analysis,
    remediations,
    patch: patch || '# No remediation patch generated.',
    rollback: rollback || '# No rollback generated.',
    instructions: [
      'Export and back up the router configuration first (and use Safe Mode when testing interactively).',
      'Review every generated command and placeholder before applying it.',
      'Apply the patch manually or through your own controlled deployment process.',
      'Keep the rollback script with the change record.',
    ],
  };
}

module.exports = { buildRemediation, remediationFor };
