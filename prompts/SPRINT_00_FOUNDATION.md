# Sprint 00 — Repository foundation

Je bent senior full-stack engineer. Lees eerst `CLAUDE.md` en alle relevante docs.

## Doel
Maak een werkende monorepo-basis voor DSignOS zonder productfunctionaliteit te faken.

## Taken
1. Inspecteer git status, branches, bestaande code en package managers.
2. Maak pnpm workspace met apps/web (Next.js), apps/api (NestJS), apps/worker en packages/contracts.
3. Configureer TypeScript strict, ESLint, Prettier, Vitest/Jest en consistente scripts.
4. Maak Dockerfiles voor API, web en worker.
5. Maak health endpoints en een `/health/ready` endpoint dat database/Redis controleert.
6. Voeg `.gitignore`, `.dockerignore`, README startinstructies en `.env.example` toe.
7. Koppel PostgreSQL, Redis en MinIO uit `deploy/docker-compose.yml`.
8. Voeg CI workflow toe voor install, lint, typecheck, tests en build.

## Acceptatie
- `docker compose ... up -d` start infra.
- `pnpm install`, lint, typecheck, test en build werken.
- Geen secrets in repo.
- Health endpoint rapporteert correcte status.
- Documenteer exacte commando's en bekende beperkingen.

Voer tests uit. Maak geen commit tenzij expliciet gevraagd.
