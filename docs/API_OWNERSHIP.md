# API and Backend Ownership

This document defines the ownership boundary between the two HTTP package surfaces in this repository.

## Production Web API — `api/` (Vercel Serverless)

- **Deployment target:** Vercel (configured in [`vercel.json`](../vercel.json)).
- **Role:** Primary production API backing the public web app (`https://mikrotik-blocker.vercel.app`).
- **Safety posture:** Stateless, read-only analysis and script generation. Does not open RouterOS API/REST/SSH connections or apply changes.
- **Handlers:**
  - `api/health.js` — liveness check.
  - `api/resolve.js` — DNS/IP/ASN resolution and script generation.
  - `api/validate.js` — input validation.
  - `api/doctor.js` — RouterOS export analysis via `tools/firewall-doctor.js`.
  - `api/remediate.js` — reviewable remediation artifact generation via `tools/firewall-remediation.js`.

## Companion Self-Hosted Server — `backend/` (Optional Local / Docker)

- **Deployment target:** Optional local/Docker Compose service ([`docker-compose.yml`](../docker-compose.yml)). Not deployed to Vercel.
- **Role:** Local companion server for self-hosted domain resolution and legacy RouterOS push experiments.
- **Safety hardening:**
  - `POST /api/mikrotik/push` is **disabled by default** (`403`) via `backend/src/routes/mikrotik-guard.js`.
  - Enabling requires both `MT_ALLOW_UNSAFE_PUSH=true` and `MT_PUSH_TOKEN` (≥16 characters) supplied as `Authorization: Bearer <token>`.
  - Connections default to TLS on API-SSL port `8729` (`MT_TLS !== 'false'`), script payloads are bounded to `256 KB`, and error responses omit raw driver messages.
  - Operators should prefer the deterministic offline pipeline (`parse` → `model` → `doctor` → `drift` → `reconcile`) over direct push.

## Consolidation Status

Do not delete `backend/` until self-hosted Docker usage is explicitly retired. New production endpoints belong in `api/` (and should delegate to shared modules in `tools/`).
