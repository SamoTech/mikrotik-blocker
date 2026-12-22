# RouterOS CHR Lab Verification & GitOps Guide

This guide describes how to validate parsers, read-only connectors, Doctor checks, and drift workflows against **real MikroTik RouterOS 6 and 7** images (Cloud Hosted Router / CHR) and how to integrate the offline read-only drift pipeline into CI/GitOps.

## 1. CHR Lab Verification Matrix

Before trusting any future live executor or claiming full RouterOS compatibility, test against isolated lab VMs (never production routers):

| Target | Image | Checks |
|---|---|---|
| RouterOS 6 LTS | `chr-6.49.x` | `/export` parsing, `ip.service`, DNS, NAT, firewall order, lack of REST API (explicit unsupported state) |
| RouterOS 7 stable | `chr-7.x` | `/export` parsing, `/rest/system/resource` read-only GET, capability discovery, snapshot determinism, drift detection |

Recommended verification steps on each lab router:

1. Create a read-only group and user (`read,rest-api` on v7; disable `telnet`, `ftp`, `www`, `api`).
2. Capture a sanitized export (`/export hide-sensitive` on v6; `/export` on v7 — never commit unredacted exports).
3. Run:
   ```bash
   node cli/mikrotik-blocker.js parse lab-export.rsc --json
   node cli/mikrotik-blocker.js model lab-export.rsc --json
   node cli/mikrotik-blocker.js inspect lab-export.rsc
   node cli/mikrotik-blocker.js drift lab-export.rsc desired.json --evaluated-at "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
   ```
4. Verify zero secret leakage in generated artifacts (`api_token`, `password`, `private-key`, `cookie`, `authorization`).
5. Confirm that `mutation_enabled: false` and `reconciliation_executable: false` remain set in every artifact.

## 2. Example Read-Only GitOps Drift Workflow

Save the following in a consumer repository (e.g. `.github/workflows/mikrotik-drift.yml`) with **sanitized exports only**:

```yaml
name: MikroTik Read-Only Drift Check

on:
  pull_request:
    paths:
      - "routers/**"
  schedule:
    - cron: "0 */6 * * *"
  workflow_dispatch:

permissions:
  contents: read

jobs:
  drift:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "24"
      - name: Check out SamoTech/mikrotik-blocker
        uses: actions/checkout@v4
        with:
          repository: SamoTech/mikrotik-blocker
          path: .mikrotik-blocker
      - name: Run Doctor audit
        run: node .mikrotik-blocker/cli/mikrotik-blocker.js validate routers/edge.rsc
      - name: Run read-only drift comparison and format Markdown summary
        run: |
          node .mikrotik-blocker/cli/mikrotik-blocker.js alert \
            routers/edge.rsc routers/edge.desired.json \
            --target edge \
            --format markdown \
            --evaluated-at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$GITHUB_STEP_SUMMARY"
```

This workflow performs **offline read-only analysis only** — it requires no router credentials and applies no configuration changes.

## 3. Repository Governance Checklist (Manual GitHub Settings)

Recommended settings on GitHub (not modified automatically):

1. Enable **Branch Protection / Ruleset** on `main`.
2. Require pull requests before merging.
3. Require passing status checks:
   - `Backend (Node.js)`
   - `Frontend (Vite build)`
   - `Configuration Tooling / test`
   - `Firewall Doctor / doctor`
   - `Policy Manifest / validate`
