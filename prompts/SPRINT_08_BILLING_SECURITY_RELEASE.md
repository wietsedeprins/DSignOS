# Sprint 08 — Billing, hardening & release candidate

## Doel
Maak DSignOS klaar voor een gecontroleerde pilot met betalende klanten.

## Taken
- Plans, subscriptions, customer billing profile and invoice records.
- Integrate payment provider behind adapter; do not hardcode provider.
- Support SaaS per screen/month and rental contract as separate billing dimensions.
- VAT fields and invoice numbering strategy; validate Belgian/EU accounting requirements with accountant before production.
- MFA for platform admins, security headers, CSP, upload scanning, secret rotation.
- PostgreSQL backup/restore scripts and object storage lifecycle policy.
- Metrics, structured logs, tracing and alerting.
- Dependency/container scanning and SBOM.
- Load test API, manifest endpoint and event ingestion.
- Pen-test checklist and cross-tenant authorization regression suite.
- Pilot deployment guide and rollback plan.

## Acceptatie
- Restore drill documented and successful.
- No critical/high known vulnerabilities without accepted mitigation.
- Load test results documented.
- Production secrets not stored in repository.
- Pilot runbook and release notes complete.
