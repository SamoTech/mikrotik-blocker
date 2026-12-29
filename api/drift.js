'use strict';

const { parse } = require('../tools/routeros-parser');
const { normalize } = require('../tools/routeros-semantic');
const { createSnapshot } = require('../tools/routeros-snapshot');
const { createDriftReport } = require('../tools/routeros-drift');
const { createReconciliationPlan } = require('../tools/routeros-reconciliation');
const { formatDriftAlert } = require('../tools/routeros-alerts');

const MAX_ACTUAL_BYTES = 2_000_000;
const MAX_DESIRED_BYTES = 1_000_000;

module.exports = function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST required' });

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const actual = typeof body.actual === 'string' ? body.actual : '';
    if (!actual.trim()) return res.status(400).json({ error: 'Actual RouterOS export (actual) is required.' });
    if (Buffer.byteLength(actual, 'utf8') > MAX_ACTUAL_BYTES) {
      return res.status(413).json({ error: 'Actual RouterOS export is too large (2 MB limit).' });
    }

    let desired;
    if (typeof body.desired === 'string') {
      if (Buffer.byteLength(body.desired, 'utf8') > MAX_DESIRED_BYTES) {
        return res.status(413).json({ error: 'Desired-state JSON is too large (1 MB limit).' });
      }
      desired = JSON.parse(body.desired);
    } else if (body.desired && typeof body.desired === 'object' && !Array.isArray(body.desired)) {
      if (Buffer.byteLength(JSON.stringify(body.desired), 'utf8') > MAX_DESIRED_BYTES) {
        return res.status(413).json({ error: 'Desired-state JSON is too large (1 MB limit).' });
      }
      desired = body.desired;
    } else {
      return res.status(400).json({ error: 'Complete desired-state JSON (desired) is required.' });
    }

    const evaluatedAt = typeof body.evaluated_at === 'string' && body.evaluated_at.trim()
      ? body.evaluated_at.trim()
      : new Date().toISOString();
    const target = typeof body.target === 'string' && body.target.trim()
      ? body.target.trim().slice(0, 80)
      : 'router-export';

    const model = normalize(parse(actual));
    const snapshot = createSnapshot(model, { source: { name: target } });
    const report = createDriftReport(snapshot, desired, { evaluated_at: evaluatedAt });
    const reconciliation = createReconciliationPlan(report, { evaluated_at: evaluatedAt });

    return res.status(200).json({
      read_only: true,
      mutation_enabled: false,
      reconciliation_executable: false,
      report,
      reconciliation,
      alerts: {
        markdown: formatDriftAlert(report, { format: 'markdown', target, reconciliation }),
        telegram: formatDriftAlert(report, { format: 'telegram', target, reconciliation }),
        webhook: formatDriftAlert(report, { format: 'webhook', target, reconciliation }),
      },
    });
  } catch (error) {
    return res.status(400).json({ error: 'Unable to evaluate configuration drift.', detail: error.message });
  }
};
