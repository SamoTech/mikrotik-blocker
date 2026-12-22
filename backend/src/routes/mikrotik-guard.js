'use strict';

const crypto = require('crypto');

const MAX_SCRIPT_BYTES = 256_000;
const MIN_TOKEN_LENGTH = 16;

function timingSafeEqualToken(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (!provided || !expected) return false;
  const a = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function extractBearerToken(headerValue) {
  if (typeof headerValue !== 'string') return '';
  const match = headerValue.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : '';
}

function evaluatePushRequest({ headers = {}, body = {}, env = process.env } = {}) {
  if (env.MT_ALLOW_UNSAFE_PUSH !== 'true') {
    return {
      allowed: false,
      status: 403,
      error: 'Direct router push is disabled by default. Use read-only exports or explicitly enable MT_ALLOW_UNSAFE_PUSH=true with MT_PUSH_TOKEN.',
    };
  }

  const configuredToken = typeof env.MT_PUSH_TOKEN === 'string' ? env.MT_PUSH_TOKEN.trim() : '';
  if (configuredToken.length < MIN_TOKEN_LENGTH) {
    return {
      allowed: false,
      status: 503,
      error: 'Push endpoint misconfigured: MT_PUSH_TOKEN must be set to at least 16 characters.',
    };
  }

  const provided = extractBearerToken(headers.authorization || headers.Authorization || '');
  if (!timingSafeEqualToken(provided, configuredToken)) {
    return {
      allowed: false,
      status: 401,
      error: 'Unauthorized: valid Bearer token required.',
    };
  }

  const script = body && typeof body.script === 'string' ? body.script : '';
  if (!script.trim()) {
    return { allowed: false, status: 400, error: 'script must be a non-empty string.' };
  }
  if (Buffer.byteLength(script, 'utf8') > MAX_SCRIPT_BYTES) {
    return { allowed: false, status: 413, error: 'script exceeds 256 KB limit.' };
  }

  const commands = script
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'));
  if (!commands.length) {
    return { allowed: false, status: 400, error: 'script contains no executable commands.' };
  }

  const port = parseInt(env.MT_PORT || '8729', 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { allowed: false, status: 503, error: 'Invalid MT_PORT configuration.' };
  }

  return {
    allowed: true,
    commands,
    connection: {
      host: env.MT_HOST || '',
      user: env.MT_USER || '',
      password: env.MT_PASS || '',
      port,
      tls: env.MT_TLS !== 'false',
      timeout: 10,
    },
  };
}

module.exports = {
  MAX_SCRIPT_BYTES,
  MIN_TOKEN_LENGTH,
  timingSafeEqualToken,
  extractBearerToken,
  evaluatePushRequest,
};
