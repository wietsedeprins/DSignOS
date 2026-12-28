# DSignOS

Eigen multi-tenant platform voor digitale schermen in horeca, winkels en evenementen, met offline afspelen op Raspberry Pi en geboekte advertenties met proof-of-play.

De repository bevat nu de technische basis (sprint 0). Inloggen, media, planning en players volgen in de sprints onder `prompts/`.

## Wat er staat

| Map                   | Inhoud                                                                      |
| --------------------- | --------------------------------------------------------------------------- |
| `apps/web`            | Dashboard (Next.js). Toont nu enkel de platformstatus.                      |
| `apps/api`            | REST API (NestJS). De OpenAPI-beschrijving staat in `openapi.json`.         |
| `apps/worker`         | Achtergrondtaken (NestJS). Controleert nu enkel zijn verbindingen.          |
| `packages/contracts`  | Gedeelde API-schema's (zod) voor web, API en worker.                        |
| `packages/server-kit` | Gedeelde serverbouwstenen: configuratie, verbindingen, health, foutformaat. |
| `deploy`              | Docker Compose, Caddy en het configuratievoorbeeld.                         |
| `database/schema.sql` | Startschema uit het masterplan. Migraties beginnen in sprint 1.             |
| `docs`, `CLAUDE.md`   | Architectuur, beslissingen en werkafspraken.                                |

## Lokaal starten

Nodig: Docker, Node.js 24 (minimaal 22.13) en pnpm 11 (`npm install --global pnpm@11.29.1`).

```bash
pnpm install
pnpm env:init     # maakt deploy/.env met willekeurige wachtwoorden
pnpm infra:up     # PostgreSQL, Redis en mediaopslag
pnpm dev          # web, API en worker, met automatisch herladen
```

| Adres                                | Wat                                                           |
| ------------------------------------ | ------------------------------------------------------------- |
| <http://localhost:3000>              | Dashboard                                                     |
| <http://localhost:4000/health/ready> | Status van de API                                             |
| <http://localhost:4100/health/ready> | Status van de worker                                          |
| <http://localhost:9001>              | Beheer van de mediaopslag (sleutels `S3_*` uit `deploy/.env`) |

`pnpm infra:down` stopt alles en bewaart de gegevens. Is een poort al bezet, pas dan in `deploy/.env` zowel de `*_HOST_PORT` als de bijbehorende URL aan.

### Alles in Docker

```bash
pnpm stack:up                  # bouwt de images en start ook web, API, worker en Caddy
node scripts/smoke-test.mjs    # controleert het geheel via https://localhost
```

Je browser waarschuwt voor het certificaat, omdat Caddy het lokaal zelf ondertekent. Poorten 80 en 443 moeten vrij zijn.

## Controles

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:integration   # heeft pnpm infra:up nodig
pnpm format             # past de opmaak aan
pnpm openapi            # na een wijziging aan de API
```

CI voert deze controles uit op elke pull request, bouwt de Docker-images en test de volledige stack.

## Health-endpoints

- `GET /health`: het proces draait.
- `GET /health/ready`: 200 als database en Redis antwoorden, anders 503. De mediaopslag staat mee in het antwoord, maar maakt de dienst niet onbeschikbaar.

De oorzaak van een fout staat in de log en niet in het antwoord. Caddy maakt de health-endpoints van API en worker niet publiek.

## Bekende beperkingen

- Deze stack is voor ontwikkeling. Productie vraagt nog back-ups, monitoring, geheimenbeheer en beheerde S3-opslag.
- Er zijn nog geen databasetabellen of migraties. `database/schema.sql` wordt niet automatisch uitgevoerd.
- De worker heeft nog geen wachtrijen. BullMQ komt erbij met de eerste echte taak.
- TypeScript staat vast op 6.0, omdat `typescript-eslint` versie 7 nog niet ondersteunt.
- MQTT zit niet in de stack: het masterplan verwees naar configuratie die niet bestond, en ADR-005 kiest voor HTTPS-polling.
