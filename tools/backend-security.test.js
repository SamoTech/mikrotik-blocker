'use strict';

const assert = require('assert');
const { evaluatePushRequest, timingSafeEqualToken, extractBearerToken, MAX_SCRIPT_BYTES } = require('../backend/src/routes/mikrotik-guard');

// Disabled by default (fail-closed)
const disabled = evaluatePushRequest({ body: { script: '/system identity print' }, env: {} });
assert.strictEqual(disabled.allowed, false);
assert.strictEqual(disabled.status, 403);

// Missing or short token fails closed
const shortToken = evaluatePushRequest({
  body: { script: '/system identity print' },
  env: { MT_ALLOW_UNSAFE_PUSH: 'true', MT_PUSH_TOKEN: 'short' },
});
assert.strictEqual(shortToken.allowed, false);
assert.strictEqual(shortToken.status, 503);

// Bad auth token rejected
const validToken = 'a-very-long-test-token-value-123456';
const unauth = evaluatePushRequest({
  headers: { authorization: 'Bearer wrong-token-value-0000000000' },
  body: { script: '/system identity print' },
  env: { MT_ALLOW_UNSAFE_PUSH: 'true', MT_PUSH_TOKEN: validToken },
});
assert.strictEqual(unauth.allowed, false);
assert.strictEqual(unauth.status, 401);

// Oversized script rejected
const oversized = evaluatePushRequest({
  headers: { authorization: `Bearer ${validToken}` },
  body: { script: 'x'.repeat(MAX_SCRIPT_BYTES + 1) },
  env: { MT_ALLOW_UNSAFE_PUSH: 'true', MT_PUSH_TOKEN: validToken },
});
assert.strictEqual(oversized.allowed, false);
assert.strictEqual(oversized.status, 413);

// Comment-only script rejected
const commentsOnly = evaluatePushRequest({
  headers: { authorization: `Bearer ${validToken}` },
  body: { script: '# just a comment\n   \n' },
  env: { MT_ALLOW_UNSAFE_PUSH: 'true', MT_PUSH_TOKEN: validToken },
});
assert.strictEqual(commentsOnly.allowed, false);
assert.strictEqual(commentsOnly.status, 400);

// Authorized request defaults to TLS port 8729
const allowed = evaluatePushRequest({
  headers: { authorization: `Bearer ${validToken}` },
  body: { script: '# comment\n/system identity print\n' },
  env: { MT_ALLOW_UNSAFE_PUSH: 'true', MT_PUSH_TOKEN: validToken, MT_HOST: 'router.example', MT_USER: 'ops' },
});
assert.strictEqual(allowed.allowed, true);
assert.deepStrictEqual(allowed.commands, ['/system identity print']);
assert.strictEqual(allowed.connection.port, 8729);
assert.strictEqual(allowed.connection.tls, true);

// Helpers
assert.strictEqual(extractBearerToken('Bearer abc'), 'abc');
assert.strictEqual(extractBearerToken('Basic abc'), '');
assert.strictEqual(timingSafeEqualToken(validToken, validToken), true);
assert.strictEqual(timingSafeEqualToken('a', 'b'), false);

console.log('backend-security.test.js: all tests passed');
