#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { analyze, formatReport } = require('../tools/firewall-doctor');
const { parse } = require('../tools/routeros-parser');
const { normalize } = require('../tools/routeros-semantic');
const { validate } = require('../tools/validate-manifest');
const { simulate } = require('../tools/policy-simulator');
const { runDryRun } = require('../tools/routeros-dry-run');
const { createSnapshot } = require('../tools/routeros-snapshot');
const { createDriftReport } = require('../tools/routeros-drift');
const { createDriftHistory, appendDriftHistory } = require('../tools/routeros-drift-history');
const { saveDriftHistory, loadDriftHistory } = require('../tools/routeros-drift-store');
const { evaluateFleetFreshness } = require('../tools/routeros-freshness');
const { createReconciliationPlan } = require('../tools/routeros-reconciliation');
const { formatDriftAlert } = require('../tools/routeros-alerts');
const { validateKnowledgeBase } = require('../tools/validate-knowledge-base');

const args = process.argv.slice(2);
const command = args[0];

function usage() {
  console.log(`MikroTik Configuration Manager CLI\n\nCommands:\n  inspect <router.rsc> [--json]    Analyze a RouterOS export\n  parse <router.rsc> [--json]      Parse raw RouterOS export\n  model <router.rsc> [--json]      Build semantic configuration model\n  validate <router.rsc>            Analyze and fail on high/critical findings\n  kb validate [records-dir]        Validate official MikroTik knowledge base records\n  manifest validate <file.json>   Validate a Policy Manifest\n  simulate <file.json>            Estimate policy scope and warnings\n  dry-run <actual.rsc> <desired.json> [--approval file.json] [--json]\n                                  Run the offline configuration safety pipeline\n  drift <actual.rsc> <desired.json> [--evaluated-at <iso>] [--json]\n                                  Run read-only semantic drift comparison\n  drift-store record <history.json> <target-id> <actual.rsc> <desired.json> --recorded-at <iso> [--evaluated-at <iso>]\n                                  Append a validated drift report to a local JSON ledger\n  reconcile <actual.rsc> <desired.json> [--evaluated-at <iso>] [--history <file.json>] [--json]\n                                  Generate a non-executable reconciliation plan\n  alert <actual.rsc> <desired.json> [--format markdown|telegram|webhook] [--target <name>] [--evaluated-at <iso>]\n                                  Format an offline read-only drift alert payload\n  freshness <fleet-snapshot.json> --evaluated-at <iso> [--max-age <seconds>]\n                                  Evaluate fleet snapshot freshness and coverage\n  recipe search [term]             Search local recipe registry\n  recipe show <id>                 Show a recipe\n`);
}

function readRouter(file) {
  if (!file || !fs.existsSync(file)) { console.error('RouterOS export file not found.'); process.exit(2); }
  return fs.readFileSync(file, 'utf8');
}

function recipeDirs() {
  const root = path.join(__dirname, '..', 'recipes');
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
}

if (!command || command === 'help' || command === '--help') { usage(); process.exit(0); }

if (command === 'parse') {
  const result = parse(readRouter(args[1]));
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.diagnostics.some(d => d.severity === 'error') ? 1 : 0);
}

if (command === 'model') {
  const result = normalize(parse(readRouter(args[1])));
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.diagnostics.some(d => d.severity === 'error') ? 1 : 0);
}

if (command === 'inspect' || command === 'validate') {
  const result = analyze(readRouter(args[1]));
  console.log(args.includes('--json') ? JSON.stringify(result, null, 2) : formatReport(result));
  if (command === 'validate' && (result.summary.high || result.summary.critical)) process.exit(1);
  process.exit(0);
}

if (command === 'manifest' && args[1] === 'validate') {
  const file = args[2];
  if (!file || !fs.existsSync(file)) { console.error('Manifest file not found.'); process.exit(2); }
  const result = validate(JSON.parse(fs.readFileSync(file, 'utf8')));
  console.log(result.valid ? 'Policy manifest: valid' : `Policy manifest: invalid\n${result.errors.map(e => `- ${e}`).join('\n')}`);
  process.exit(result.valid ? 0 : 1);
}

if (command === 'dry-run') {
  const actualFile = args[1];
  const desiredFile = args[2];
  if (!actualFile || !fs.existsSync(actualFile)) { console.error('RouterOS export file not found.'); process.exit(2); }
  if (!desiredFile || !fs.existsSync(desiredFile)) { console.error('Desired-state file not found.'); process.exit(2); }
  const approvalIndex = args.indexOf('--approval');
  const approvalPath = approvalIndex >= 0 ? args[approvalIndex + 1] : null;
  if (approvalIndex >= 0 && (!approvalPath || !fs.existsSync(approvalPath))) { console.error('Approval file not found.'); process.exit(2); }
  try {
    const result = runDryRun(fs.readFileSync(actualFile, 'utf8'), JSON.parse(fs.readFileSync(desiredFile, 'utf8')), {
      source_path: actualFile,
      approval: approvalPath,
    });
    console.log(args.includes('--json') ? JSON.stringify(result, null, 2) : JSON.stringify({
      mode: result.mode,
      mutation_performed: result.mutation_performed,
      diff: result.diff.summary,
      change_set_status: result.change_set.change_set.state,
      approval_status: result.change_set.approval.status,
      deployment_status: result.deployment.deployment.status,
      executable: result.deployment.deployment.executable,
      boundary: result.deployment.deployment.boundary,
    }, null, 2));
    process.exit(result.deployment.deployment.status === 'blocked' ? 1 : 0);
  } catch (error) {
    console.error('Dry-run error: ' + error.message);
    process.exit(1);
  }
}

function flagValue(flag) {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) {
    console.error(`${flag} requires a value.`);
    process.exit(2);
  }
  return value;
}

function buildDriftFromFiles(actualFile, desiredFile, evaluatedAt) {
  if (!actualFile || !fs.existsSync(actualFile)) { console.error('RouterOS export file not found.'); process.exit(2); }
  if (!desiredFile || !fs.existsSync(desiredFile)) { console.error('Desired-state file not found.'); process.exit(2); }
  const model = normalize(parse(fs.readFileSync(actualFile, 'utf8')));
  const snapshot = createSnapshot(model, { source: { name: path.basename(actualFile) } });
  const desired = JSON.parse(fs.readFileSync(desiredFile, 'utf8'));
  return createDriftReport(snapshot, desired, evaluatedAt ? { evaluated_at: evaluatedAt } : {});
}

if (command === 'kb' && args[1] === 'validate') {
  const result = validateKnowledgeBase(args[2] ? path.resolve(args[2]) : undefined);
  if (result.valid) {
    console.log(`Knowledge base valid: ${result.count} record(s).`);
    process.exit(0);
  }
  console.error(`Knowledge base invalid (${result.errors.length} error(s)):`);
  result.errors.forEach(err => console.error(`- ${err}`));
  process.exit(1);
}

if (command === 'drift') {
  const evaluatedAt = flagValue('--evaluated-at');
  try {
    const report = buildDriftFromFiles(args[1], args[2], evaluatedAt);
    console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : JSON.stringify({
      id: report.id,
      read_only: report.read_only,
      mutation_enabled: report.mutation_enabled,
      reconciliation_executable: report.reconciliation_executable,
      summary: report.summary,
    }, null, 2));
    process.exit((report.summary.security_relevant_drift > 0 || report.summary.unknown > 0) ? 1 : 0);
  } catch (error) {
    console.error('Drift error: ' + error.message);
    process.exit(1);
  }
}

if (command === 'drift-store' && args[1] === 'record') {
  const historyPath = args[2];
  const targetId = args[3];
  const actualFile = args[4];
  const desiredFile = args[5];
  const recordedAt = flagValue('--recorded-at');
  const evaluatedAt = flagValue('--evaluated-at');
  if (!historyPath || !targetId || !recordedAt) {
    console.error('Usage: drift-store record <history.json> <target-id> <actual.rsc> <desired.json> --recorded-at <iso> [--evaluated-at <iso>]');
    process.exit(2);
  }
  try {
    const report = buildDriftFromFiles(actualFile, desiredFile, evaluatedAt);
    const base = fs.existsSync(historyPath)
      ? loadDriftHistory(historyPath, { target_id: targetId })
      : createDriftHistory({ target_id: targetId });
    const next = appendDriftHistory(base, report, { recorded_at: recordedAt });
    const saved = saveDriftHistory(historyPath, next);
    console.log(JSON.stringify({ ...saved, report_id: report.id }, null, 2));
    process.exit(0);
  } catch (error) {
    console.error('Drift-store error: ' + error.message);
    process.exit(1);
  }
}

if (command === 'reconcile') {
  const evaluatedAt = flagValue('--evaluated-at');
  const historyFile = flagValue('--history');
  try {
    const report = buildDriftFromFiles(args[1], args[2], evaluatedAt);
    const options = {};
    if (evaluatedAt) options.evaluated_at = evaluatedAt;
    if (historyFile) {
      if (!fs.existsSync(historyFile)) { console.error('History file not found.'); process.exit(2); }
      options.history = loadDriftHistory(historyFile);
    }
    const plan = createReconciliationPlan(report, options);
    console.log(args.includes('--json') ? JSON.stringify(plan, null, 2) : JSON.stringify({
      id: plan.id,
      status: plan.status,
      boundary: plan.boundary,
      executable: plan.executable,
      mutation_enabled: plan.mutation_enabled,
      summary: plan.summary,
    }, null, 2));
    process.exit(plan.status === 'blocked' ? 1 : 0);
  } catch (error) {
    console.error('Reconcile error: ' + error.message);
    process.exit(1);
  }
}

if (command === 'alert') {
  const format = flagValue('--format') || 'markdown';
  const target = flagValue('--target') || path.basename(args[1] || 'router');
  const evaluatedAt = flagValue('--evaluated-at');
  try {
    const report = buildDriftFromFiles(args[1], args[2], evaluatedAt);
    const reconciliation = createReconciliationPlan(report, evaluatedAt ? { evaluated_at: evaluatedAt } : {});
    const output = formatDriftAlert(report, { format, target, reconciliation });
    console.log(typeof output === 'string' ? output : JSON.stringify(output, null, 2));
    process.exit((report.summary.security_relevant_drift > 0 || report.summary.unknown > 0) ? 1 : 0);
  } catch (error) {
    console.error('Alert error: ' + error.message);
    process.exit(1);
  }
}

if (command === 'freshness') {
  const snapshotFile = args[1];
  const evaluatedAt = flagValue('--evaluated-at');
  const maxAgeRaw = flagValue('--max-age') || '86400';
  if (!snapshotFile || !fs.existsSync(snapshotFile)) { console.error('Fleet snapshot file not found.'); process.exit(2); }
  if (!evaluatedAt) { console.error('--evaluated-at is required.'); process.exit(2); }
  try {
    const fleetSnapshot = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
    const report = evaluateFleetFreshness(fleetSnapshot, {
      evaluated_at: evaluatedAt,
      max_age_seconds: Number(maxAgeRaw),
    });
    console.log(JSON.stringify(report, null, 2));
    process.exit((report.summary.stale > 0 || report.summary.failed > 0 || report.summary.missing > 0) ? 1 : 0);
  } catch (error) {
    console.error('Freshness error: ' + error.message);
    process.exit(1);
  }
}

if (command === 'simulate') {
  const file = args[1];
  if (!file || !fs.existsSync(file)) { console.error('Manifest file not found.'); process.exit(2); }
  console.log(JSON.stringify(simulate(JSON.parse(fs.readFileSync(file, 'utf8'))), null, 2));
  process.exit(0);
}

if (command === 'recipe') {
  const sub = args[1];
  const dirs = recipeDirs();
  if (sub === 'search') {
    const term = (args[2] || '').toLowerCase();
    dirs.filter(d => !term || d.toLowerCase().includes(term)).forEach(d => console.log(d));
    process.exit(0);
  }
  if (sub === 'show') {
    const id = args[2];
    if (!id || !dirs.includes(id)) { console.error('Recipe not found.'); process.exit(2); }
    console.log(fs.readFileSync(path.join(__dirname, '..', 'recipes', id, 'recipe.yaml'), 'utf8'));
    process.exit(0);
  }
}

usage();
process.exit(2);
