'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { validateDriftHistory } = require('./routeros-drift-history');

const MAX_STORE_BYTES = 10 * 1024 * 1024;

function assertSafeTarget(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('Drift store file path must be a non-empty string.');
  }
  const resolved = path.resolve(filePath);
  if (fs.existsSync(resolved)) {
    const stat = fs.lstatSync(resolved);
    if (stat.isSymbolicLink()) {
      throw new Error('Refusing to read or write drift history through a symbolic link.');
    }
    if (!stat.isFile()) {
      throw new Error('Drift store path must refer to a regular file.');
    }
  }
  return resolved;
}

function saveDriftHistory(filePath, history) {
  const validation = validateDriftHistory(history);
  if (!validation.valid) {
    throw new Error('Refusing to persist invalid drift history: ' + validation.errors.join(' '));
  }
  const resolved = assertSafeTarget(filePath);
  const serialized = JSON.stringify(history, null, 2) + '\n';
  if (Buffer.byteLength(serialized, 'utf8') > MAX_STORE_BYTES) {
    throw new Error('Drift history exceeds maximum store size limit.');
  }
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = path.join(dir, `.${path.basename(resolved)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tempPath, serialized, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.renameSync(tempPath, resolved);
  } catch (error) {
    if (fs.existsSync(tempPath)) {
      try { fs.unlinkSync(tempPath); } catch (_ignored) {}
    }
    throw error;
  }
  return {
    saved: true,
    path: resolved,
    bytes: Buffer.byteLength(serialized, 'utf8'),
    id: history.id,
    fingerprint: history.fingerprint,
    entries: history.entries.length,
    acknowledgments: history.acknowledgments.length,
  };
}

function loadDriftHistory(filePath, expected = {}) {
  const resolved = assertSafeTarget(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Drift history file not found: ${resolved}`);
  }
  const stat = fs.lstatSync(resolved);
  if (stat.size > MAX_STORE_BYTES) {
    throw new Error('Drift history file exceeds maximum store size limit.');
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch (error) {
    throw new Error(`Invalid drift history JSON: ${error.message}`);
  }
  const validation = validateDriftHistory(parsed, expected);
  if (!validation.valid) {
    throw new Error('Persisted drift history failed validation: ' + validation.errors.join(' '));
  }
  return parsed;
}

module.exports = {
  MAX_STORE_BYTES,
  saveDriftHistory,
  loadDriftHistory,
};
