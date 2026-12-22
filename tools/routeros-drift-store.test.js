'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSnapshot } = require('./routeros-snapshot');
const { createDriftReport } = require('./routeros-drift');
const { createDriftHistory, appendDriftHistory } = require('./routeros-drift-history');
const { saveDriftHistory, loadDriftHistory } = require('./routeros-drift-store');

const snapshot = createSnapshot({
  fingerprint: 'store-sem-1',
  routeros: { major: 7, version: '7.21.4' },
  source: { name: 'fixture' },
  resources: [{ kind: 'system.identity', path: '/system/identity', identity: 'system.identity:name=r1', attributes: { name: 'r1' }, status: 'recognized' }],
  diagnostics: [],
}, { captured_at: '2026-10-11T10:00:00Z' });
const desired = {
  schema_version: '1.0',
  complete: true,
  resources: [{ kind: 'system.identity', path: '/system/identity', attributes: { name: 'r2' } }],
};
const report = createDriftReport(snapshot, desired, { evaluated_at: '2026-10-11T11:00:00Z' });
const history = appendDriftHistory(createDriftHistory({ target_id: 'router:store-1' }), report, { recorded_at: '2026-10-11T11:05:00Z' });

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drift-store-'));
try {
  const filePath = path.join(tmpDir, 'nested', 'history.json');
  const saved = saveDriftHistory(filePath, history);
  assert.strictEqual(saved.saved, true);
  assert.strictEqual(saved.fingerprint, history.fingerprint);

  const loaded = loadDriftHistory(filePath, { target_id: 'router:store-1', fingerprint: history.fingerprint });
  assert.deepStrictEqual(loaded, history);

  // Reject wrong expected target
  assert.throws(() => loadDriftHistory(filePath, { target_id: 'router:other' }), /target_id mismatch/);

  // Reject tampered file on disk
  const tampered = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  tampered.target_id = 'router:evil';
  fs.writeFileSync(filePath, JSON.stringify(tampered), 'utf8');
  assert.throws(() => loadDriftHistory(filePath), /failed validation/);

  // Reject symlink read/write
  const linkPath = path.join(tmpDir, 'link.json');
  fs.symlinkSync(filePath, linkPath);
  assert.throws(() => loadDriftHistory(linkPath), /symbolic link/);
  assert.throws(() => saveDriftHistory(linkPath, history), /symbolic link/);

  // Reject saving invalid history
  assert.throws(() => saveDriftHistory(path.join(tmpDir, 'bad.json'), { bad: true }), /invalid drift history/);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log('routeros-drift-store.test.js: all tests passed');
