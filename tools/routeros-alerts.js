'use strict';

const { validateDriftReport, assertNoSecrets } = require('./routeros-drift');

const FORMATS = new Set(['markdown', 'telegram', 'webhook']);

function buildAlertData(driftReport, options = {}) {
  const validation = validateDriftReport(driftReport);
  if (!validation.valid) {
    throw new Error('Invalid drift report: ' + validation.errors.join(' '));
  }
  assertNoSecrets(options);

  const target = typeof options.target === 'string' && options.target.trim()
    ? options.target.trim()
    : 'unspecified-router';
  const s = driftReport.summary;
  const severity = s.security_relevant_drift > 0 || s.unknown > 0
    ? 'high'
    : s.operational_drift > 0
      ? 'medium'
      : 'info';

  return {
    event: 'routeros.drift.evaluated',
    severity,
    target,
    report_id: driftReport.id,
    report_fingerprint: driftReport.fingerprint,
    evaluated_at: driftReport.evaluated_at,
    summary: s,
    reconciliation_status: options.reconciliation ? options.reconciliation.status : null,
    read_only: true,
    mutation_enabled: false,
    reconciliation_executable: false,
  };
}

function formatDriftAlert(driftReport, options = {}) {
  const format = options.format || 'markdown';
  if (!FORMATS.has(format)) {
    throw new Error(`Unsupported alert format: ${format}. Expected markdown, telegram, or webhook.`);
  }
  const data = buildAlertData(driftReport, options);
  const s = data.summary;

  if (format === 'webhook') {
    return data;
  }

  if (format === 'telegram') {
    const lines = [
      `MikroTik Drift Report [${data.severity.toUpperCase()}]`,
      `Target: ${data.target}`,
      `Report: ${data.report_id}`,
      `Security-relevant: ${s.security_relevant_drift} | Unknown: ${s.unknown} | Operational: ${s.operational_drift}`,
      `Expected variance: ${s.expected_variance} | Total items: ${s.total_items}`,
    ];
    if (data.reconciliation_status) lines.push(`Reconciliation status: ${data.reconciliation_status}`);
    lines.push('Mode: read-only (no router mutation performed)');
    return lines.join('\n');
  }

  const lines = [
    `### MikroTik Drift Report — \`${data.severity.toUpperCase()}\``,
    '',
    `- **Target:** \`${data.target}\``,
    `- **Report ID:** \`${data.report_id}\``,
    `- **Evaluated at:** \`${data.evaluated_at || 'unspecified'}\``,
    `- **Mode:** read-only (\`mutation_enabled: false\`, \`reconciliation_executable: false\`)`,
    '',
    '| Classification | Count |',
    '|---|---:|',
    `| Security-relevant drift | ${s.security_relevant_drift} |`,
    `| Unknown / conflict | ${s.unknown} |`,
    `| Operational drift | ${s.operational_drift} |`,
    `| Expected variance | ${s.expected_variance} |`,
    `| **Total items** | **${s.total_items}** |`,
  ];
  if (data.reconciliation_status) {
    lines.push('', `Reconciliation plan status: \`${data.reconciliation_status}\` (non-executable)`);
  }
  return lines.join('\n');
}

module.exports = {
  FORMATS,
  buildAlertData,
  formatDriftAlert,
};
