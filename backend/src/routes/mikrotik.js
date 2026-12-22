const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const { evaluatePushRequest } = require('./mikrotik-guard');

/**
 * POST /api/mikrotik/push
 * Body: { script: string }
 *
 * Disabled by default (fail-closed) to preserve the repository read-only boundary.
 * Requires MT_ALLOW_UNSAFE_PUSH=true and Authorization: Bearer <MT_PUSH_TOKEN>.
 */
router.post('/push', async (req, res) => {
  const decision = evaluatePushRequest({
    headers: req.headers,
    body: req.body,
    env: process.env,
  });

  if (!decision.allowed) {
    return res.status(decision.status).json({ error: decision.error });
  }

  const { host, user, password, port, tls, timeout } = decision.connection;
  if (!host || !user) {
    return res.status(503).json({ error: 'MikroTik API not configured. Set MT_HOST, MT_USER, and MT_PASS in .env.' });
  }

  try {
    // Dynamic import to avoid crash when package not installed
    const { RouterOSAPI } = require('node-routeros');
    const conn = new RouterOSAPI({ host, user, password, port, tls, timeout });

    await conn.connect();

    const results = [];
    for (const cmd of decision.commands) {
      try {
        const parts = cmd.split(/\s+/);
        await conn.write(parts);
        results.push({ status: 'ok' });
      } catch (_err) {
        results.push({ status: 'error' });
      }
    }

    await conn.close();
    return res.json({ success: true, count: results.length, results });
  } catch (_err) {
    const errorId = crypto.randomBytes(6).toString('hex');
    console.error(`MikroTik push error [${errorId}]`);
    return res.status(500).json({ error: 'Failed to connect to MikroTik API.', error_id: errorId });
  }
});

module.exports = router;
