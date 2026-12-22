'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { validateRecord, validateKnowledgeBase } = require('./validate-knowledge-base');

const result = validateKnowledgeBase();
assert.strictEqual(result.valid, true, `Knowledge base errors: ${result.errors.join('; ')}`);
assert.ok(result.count >= 11, `Expected at least 11 KB records, got ${result.count}`);

const valid = {
  id: 'test.valid-record',
  title: 'Test Record',
  domain: 'ip.service',
  source: {
    url: 'https://manual.mikrotik.com/docs/system-information-and-utilities/services/',
    title: 'Services - RouterOS Manual',
    section: 'Summary',
    lastChecked: '2026-12-22',
  },
  intent: 'Validate official provenance checks.',
  evidence: ['Official doc evidence.'],
  severity: 'medium',
  confidence: 'high',
  remediation: 'review-only',
  tests: ['tools/validate-knowledge-base.test.js'],
  lastVerified: '2026-12-22',
};
assert.deepStrictEqual(validateRecord(valid), []);

// Reject non-MikroTik URLs
const thirdParty = { ...valid, source: { ...valid.source, url: 'https://example.com/blog/mikrotik' } };
assert.ok(validateRecord(thirdParty).some(err => err.includes('official mikrotik.com')));

// Reject invalid remediation enum and invalid dates
assert.ok(validateRecord({ ...valid, remediation: 'review-required' }).length > 0);
assert.ok(validateRecord({ ...valid, lastVerified: '2026-02-30' }).length > 0);
assert.ok(validateRecord({ ...valid, extraField: true }).length > 0);

// Reject duplicate IDs
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-validate-'));
try {
  fs.writeFileSync(path.join(tmpDir, 'a.json'), JSON.stringify(valid), 'utf8');
  fs.writeFileSync(path.join(tmpDir, 'b.json'), JSON.stringify(valid), 'utf8');
  const dup = validateKnowledgeBase(tmpDir);
  assert.strictEqual(dup.valid, false);
  assert.ok(dup.errors.some(err => err.includes('duplicate')));
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log('validate-knowledge-base.test.js: all tests passed');
