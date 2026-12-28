# Sprint 01 — Identity, tenants & RBAC

Lees CLAUDE.md en ARCHITECTURE.md.

## Doel
Veilige authenticatie en tenant-isolatie.

## Taken
- Prisma/Drizzle kiezen en migrations initialiseren op basis van database/schema.sql.
- User, Tenant, TenantMembership, Location en AuditLog implementeren.
- Login/logout, refresh/session rotation en password reset-token flow.
- Argon2id password hashing; rate limiting; secure cookies; CSRF.
- Tenant context uitsluitend uit geauthenticeerde membership bepalen.
- Rollen owner/admin/editor/viewer/advertiser met permission matrix.
- Platform support mode met verplichte reden, expiry en audit log.
- Seed alleen voor lokale development; geen standaard admin wachtwoord in productie.
- Unit- en integrationtests, inclusief cross-tenant IDOR-tests.

## Acceptatie
- Tenant A kan geen records van tenant B lezen, wijzigen of verwijderen.
- Niet-geautoriseerde support mode wordt geweigerd.
- Auditlog wordt aangemaakt voor gevoelige acties.
- OpenAPI bijgewerkt.
