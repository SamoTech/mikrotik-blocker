'use strict';

const { canonicalValue, sha256 } = require('./routeros-semantic');
const { validateFleetSnapshot } = require('./routeros-fleet-snapshot');

const SCHEMA_VERSION = '1.0.0';

function parseTimestamp(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} must be a non-empty ISO timestamp string.`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new Error(`${label} must be a valid timestamp.`);
  }
  return ms;
}

function classifyAge(capturedAt, evaluatedAtMs, maxAgeSeconds) {
  if (typeof capturedAt !== 'string' || !capturedAt.trim()) {
    return { status: 'missing', age_seconds: null };
  }
  const capturedMs = Date.parse(capturedAt);
  if (!Number.isFinite(capturedMs)) {
    return { status: 'unknown', age_seconds: null };
  }
  const ageSeconds = Math.floor((evaluatedAtMs - capturedMs) / 1000);
  if (ageSeconds < 0) {
    return { status: 'unknown', age_seconds: ageSeconds };
  }
  return {
    status: ageSeconds <= maxAgeSeconds ? 'fresh' : 'stale',
    age_seconds: ageSeconds,
  };
}

function evaluateFleetFreshness(fleetSnapshot, options = {}) {
  const validation = validateFleetSnapshot(fleetSnapshot, options.fleet ? { fleet: options.fleet } : {});
  if (!validation.valid) {
    throw new Error('Invalid fleet snapshot: ' + validation.errors.join(' '));
  }
  const evaluatedAt = options.evaluated_at;
  const evaluatedAtMs = parseTimestamp(evaluatedAt, 'evaluated_at');
  const maxAgeSeconds = options.max_age_seconds;
  if (typeof maxAgeSeconds !== 'number' || !Number.isFinite(maxAgeSeconds) || maxAgeSeconds <= 0) {
    throw new Error('max_age_seconds must be a positive number.');
  }

  const routers = [...fleetSnapshot.entries]
    .map(entry => {
      if (entry.status === 'failed') {
        return {
          router_id: entry.router_id,
          capture_status: 'failed',
          captured_at: null,
          age_seconds: null,
          freshness: 'failed',
        };
      }
      const capturedAt = entry.snapshot && entry.snapshot.snapshot ? entry.snapshot.snapshot.captured_at : null;
      const age = classifyAge(capturedAt, evaluatedAtMs, maxAgeSeconds);
      return {
        router_id: entry.router_id,
        capture_status: 'captured',
        captured_at: capturedAt || null,
        age_seconds: age.age_seconds,
        freshness: age.status,
      };
    })
    .sort((a, b) => a.router_id.localeCompare(b.router_id));

  const counts = { fresh: 0, stale: 0, missing: 0, failed: 0, unknown: 0 };
  let oldestMs = Infinity;
  let oldestCaptureAt = null;
  for (const r of routers) {
    counts[r.freshness] += 1;
    if (r.captured_at) {
      const ms = Date.parse(r.captured_at);
      if (Number.isFinite(ms) && ms < oldestMs) {
        oldestMs = ms;
        oldestCaptureAt = r.captured_at;
      }
    }
  }

  const summary = {
    total_routers: routers.length,
    ...counts,
    coverage_ratio: routers.length === 0 ? 0 : Number((counts.fresh / routers.length).toFixed(4)),
    oldest_capture_at: oldestCaptureAt,
  };

  const report = {
    schema_version: SCHEMA_VERSION,
    fleet_fingerprint: fleetSnapshot.fleet_fingerprint,
    snapshot_fingerprint: fleetSnapshot.content_fingerprint,
    evaluated_at: evaluatedAt,
    max_age_seconds: maxAgeSeconds,
    routers,
    summary,
    read_only: true,
    mutation_enabled: false,
    fingerprint: null,
  };
  report.fingerprint = sha256(JSON.stringify(canonicalValue({
    schema_version: report.schema_version,
    fleet_fingerprint: report.fleet_fingerprint,
    snapshot_fingerprint: report.snapshot_fingerprint,
    evaluated_at: report.evaluated_at,
    max_age_seconds: report.max_age_seconds,
    routers: report.routers,
    summary: report.summary,
    read_only: true,
    mutation_enabled: false,
  })));
  return Object.freeze(report);
}

module.exports = {
  SCHEMA_VERSION,
  evaluateFleetFreshness,
};
