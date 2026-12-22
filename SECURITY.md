# Security Policy

## Supported Versions

Security fixes are maintained on the default branch (`main`) and the latest tagged release.

| Version | Supported          |
| ------- | ------------------ |
| `main`  | :white_check_mark: |
| `v1.x`  | :white_check_mark: |

## Reporting a Vulnerability

Please **do not** disclose security vulnerabilities, credentials, router exports, or exploitable details in public issues, pull requests, or discussions.

Use GitHub's private vulnerability reporting feature for this repository:

- Open a private advisory at: https://github.com/SamoTech/mikrotik-blocker/security/advisories/new

Include as much of the following as safe and relevant:

- A clear description of the vulnerability and affected files or workflows.
- Reproduction steps using fictional or sanitized data only.
- Potential security impact and any suggested mitigation.

## Handling and Response

- The maintainer (`@SamoTech`) will review private reports as promptly as possible.
- Please allow time for investigation and coordinated remediation before any public disclosure.
- Accepted fixes will be released through the standard maintainer-reviewed pull request workflow.

## Contributor Security Rules

- Never commit API keys, tokens, RouterOS credentials, private logs, or production configuration files.
- Use fictional hostnames, IP ranges (for example, RFC 5737 documentation addresses), and sanitized `.rsc` exports in issues and tests.
- Do not modify release signing, deployment secrets, or production infrastructure settings in pull requests.
