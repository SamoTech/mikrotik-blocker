# Contributing

Thank you for your interest in contributing to **MikroTik Blocker**, a SamoTech open-source project.

## Project Overview

MikroTik Blocker provides firewall tooling, RouterOS parsing/validation utilities, policy schemas, a serverless API, a Node.js backend, and a React/Vite frontend.

Key directories:

- `api/` — serverless API endpoints (`resolve.js`, `validate.js`, `health.js`, `doctor.js`, `remediate.js`)
- `backend/` — Express + `node-routeros` API service
- `frontend/` — React + Vite web interface
- `tools/` — RouterOS parser, drift/fleet audit tools, Firewall Doctor, and Node.js unit tests
- `schemas/` — policy manifest and configuration schemas
- `recipes/` — firewall recipe definitions
- `docs/` — architecture, firewall reference, and knowledge base documentation

## Development Prerequisites

- Node.js 24 (matches CI) or a compatible current LTS release
- `npm`
- Git

## Local Setup and Installation

1. Fork the repository and clone your fork:

   ```bash
   git clone https://github.com/<your-username>/mikrotik-blocker.git
   cd mikrotik-blocker
   ```

2. Install dependencies for the part you are working on:

   ```bash
   # Frontend
   cd frontend && npm install

   # Backend
   cd ../backend && npm install
   ```

3. Copy `.env.example` to `.env` inside `backend/` or `frontend/` if needed for local development. Never commit `.env` files.

## Development and Testing Commands

```bash
# API syntax checks (matches CI Backend job)
node --check api/resolve.js
node --check api/validate.js
node --check api/health.js
node --check api/doctor.js
node --check api/remediate.js

# Frontend production build (matches CI Frontend job)
cd frontend && npm run build

# Run tooling unit tests (Node built-in test runner)
node --test tools/*.test.js
```

## Start with an Issue

- Read the [README.md](README.md), [LICENSE](LICENSE), and [SECURITY.md](SECURITY.md) before making changes.
- Search existing issues and pull requests first to avoid duplicate work.
- For substantial changes, comment on an issue (or open a new one) with your proposed approach before coding.

## Branch Naming and Commit Conventions

- Fork the repository and create a focused branch from `main`.
- Suggested branch prefixes:
  - `feat/<short-description>`
  - `fix/<short-description>`
  - `docs/<short-description>`
  - `test/<short-description>`
  - `chore/<short-description>`
- Write clear, concise commit messages (Conventional Commits style such as `fix: handle empty RouterOS comment field` is encouraged).

## Pull Request Expectations

- Open a pull request against `main` using the PR template.
- Explain the problem, proposed change, and expected behavior.
- Link the relevant issue.
- Keep the diff focused and avoid unrelated refactoring or broad formatting changes.
- Add or update tests for behavior changes.
- Update documentation when behavior, setup, or configuration changes.
- List the exact commands you ran and their results.
- Include screenshots or reproduction steps where useful.

## Security and Privacy

Never commit API keys, passwords, tokens, signing credentials, private logs, real router exports, or personal data. Use fictional examples and RFC 5737 documentation IP addresses. Do not alter production secrets, release signing, deployment configuration, domains, billing, or account ownership. Report vulnerabilities privately using [SECURITY.md](SECURITY.md).

## Dependencies and Cost

Do not introduce paid services, new dependencies, telemetry, or external network calls without explaining the need and obtaining maintainer approval. Prefer existing project conventions and zero-cost solutions.

## Review and Release Process

- A pull request is a proposal, not permission to merge or deploy.
- Required CI checks (`Backend (Node.js)` and `Frontend (Vite build)`) and code owner review (`@SamoTech`) apply to `main`.
- Only maintainers decide when changes are merged and released.
- Do not bypass required checks or branch rules.

## Contributor Recognition

Accepted contributions may be credited in release notes, `CHANGELOG.md`, or relevant project documentation. Recognition is based on merged, useful work.

## Conduct

Please follow our [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Be respectful, constructive, and focused on technical evidence.
