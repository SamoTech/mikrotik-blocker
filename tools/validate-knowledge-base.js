#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_RECORDS_DIR = path.join(__dirname, '..', 'docs', 'knowledge-base', 'records');
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const URL_PATTERN = /^https:\/\/((help|manual)\.)?mikrotik\.com\/.+/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const VERSION_PATTERN = /^[0-9]+\.[0-9]+$/;
const SEVERITIES = new Set(['informational', 'low', 'medium', 'high', 'critical']);
const CONFIDENCES = new Set(['high', 'medium', 'low']);
const REMEDIATIONS = new Set(['informational', 'review-only', 'generated', 'safe-to-apply']);
const ALLOWED_TOP_KEYS = new Set([
  'id', 'title', 'domain', 'routeros', 'source', 'intent', 'evidence',
  'severity', 'confidence', 'remediation', 'tests', 'lastVerified',
]);
const ALLOWED_SOURCE_KEYS = new Set(['url', 'title', 'section', 'lastChecked']);

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidDateString(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function validateRecord(record, fileName = '<record>') {
  const errors = [];
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return [`${fileName}: record must be a JSON object.`];
  }
  for (const key of Object.keys(record)) {
    if (!ALLOWED_TOP_KEYS.has(key)) errors.push(`${fileName}: unexpected field "${key}".`);
  }
  for (const required of ['id', 'title', 'domain', 'source', 'intent', 'evidence', 'severity', 'confidence', 'remediation', 'tests', 'lastVerified']) {
    if (!(required in record)) errors.push(`${fileName}: missing required field "${required}".`);
  }
  if (!isNonEmptyString(record.id) || !ID_PATTERN.test(record.id)) {
    errors.push(`${fileName}: invalid id "${record.id}".`);
  }
  if (!isNonEmptyString(record.title)) errors.push(`${fileName}: title must be a non-empty string.`);
  if (!isNonEmptyString(record.domain)) errors.push(`${fileName}: domain must be a non-empty string.`);
  if (!isNonEmptyString(record.intent)) errors.push(`${fileName}: intent must be a non-empty string.`);
  if (record.routeros !== undefined) {
    if (!record.routeros || typeof record.routeros !== 'object' || Array.isArray(record.routeros)) {
      errors.push(`${fileName}: routeros must be an object.`);
    } else {
      for (const [k, v] of Object.entries(record.routeros)) {
        if (!['min', 'max'].includes(k)) errors.push(`${fileName}: unexpected routeros field "${k}".`);
        else if (typeof v !== 'string' || !VERSION_PATTERN.test(v)) errors.push(`${fileName}: invalid routeros.${k} "${v}".`);
      }
    }
  }
  if (!record.source || typeof record.source !== 'object' || Array.isArray(record.source)) {
    errors.push(`${fileName}: source must be an object.`);
  } else {
    for (const key of Object.keys(record.source)) {
      if (!ALLOWED_SOURCE_KEYS.has(key)) errors.push(`${fileName}: unexpected source field "${key}".`);
    }
    if (!isNonEmptyString(record.source.url) || !URL_PATTERN.test(record.source.url)) {
      errors.push(`${fileName}: source.url must be an official mikrotik.com HTTPS URL.`);
    }
    if (!isNonEmptyString(record.source.title)) errors.push(`${fileName}: source.title must be a non-empty string.`);
    if (!isNonEmptyString(record.source.section)) errors.push(`${fileName}: source.section must be a non-empty string.`);
    if (record.source.lastChecked !== undefined && !isValidDateString(record.source.lastChecked)) {
      errors.push(`${fileName}: source.lastChecked must be a valid YYYY-MM-DD date.`);
    }
  }
  if (!Array.isArray(record.evidence) || record.evidence.length === 0 || !record.evidence.every(isNonEmptyString)) {
    errors.push(`${fileName}: evidence must be a non-empty array of non-empty strings.`);
  }
  if (!SEVERITIES.has(record.severity)) errors.push(`${fileName}: invalid severity "${record.severity}".`);
  if (!CONFIDENCES.has(record.confidence)) errors.push(`${fileName}: invalid confidence "${record.confidence}".`);
  if (!REMEDIATIONS.has(record.remediation)) errors.push(`${fileName}: invalid remediation "${record.remediation}".`);
  if (!Array.isArray(record.tests) || record.tests.length === 0 || !record.tests.every(isNonEmptyString)) {
    errors.push(`${fileName}: tests must be a non-empty array of non-empty strings.`);
  }
  if (!isValidDateString(record.lastVerified)) {
    errors.push(`${fileName}: lastVerified must be a valid YYYY-MM-DD date.`);
  }
  return errors;
}

function validateKnowledgeBase(recordsDir = DEFAULT_RECORDS_DIR) {
  if (!fs.existsSync(recordsDir) || !fs.statSync(recordsDir).isDirectory()) {
    return { valid: false, count: 0, errors: [`Records directory not found: ${recordsDir}`], ids: [] };
  }
  const files = fs.readdirSync(recordsDir).filter(name => name.endsWith('.json')).sort();
  if (files.length === 0) {
    return { valid: false, count: 0, errors: ['No knowledge base records found.'], ids: [] };
  }
  const errors = [];
  const seenIds = new Set();
  const ids = [];
  for (const file of files) {
    const fullPath = path.join(recordsDir, file);
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    } catch (error) {
      errors.push(`${file}: invalid JSON (${error.message}).`);
      continue;
    }
    errors.push(...validateRecord(parsed, file));
    if (parsed && typeof parsed.id === 'string') {
      if (seenIds.has(parsed.id)) errors.push(`${file}: duplicate knowledge record id "${parsed.id}".`);
      seenIds.add(parsed.id);
      ids.push(parsed.id);
    }
  }
  return { valid: errors.length === 0, count: files.length, errors, ids: ids.sort() };
}

if (require.main === module) {
  const dir = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_RECORDS_DIR;
  const result = validateKnowledgeBase(dir);
  if (result.valid) {
    console.log(`Knowledge base valid: ${result.count} record(s).`);
    process.exit(0);
  }
  console.error(`Knowledge base invalid (${result.errors.length} error(s)):`);
  for (const err of result.errors) console.error(`- ${err}`);
  process.exit(1);
}

module.exports = { DEFAULT_RECORDS_DIR, validateRecord, validateKnowledgeBase };
