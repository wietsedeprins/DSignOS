# DSignOS

Eigen multi-tenant platform voor digitale schermen in horeca, winkels en evenementen, met offline afspelen op Raspberry Pi en geboekte advertenties met proof-of-play.

De repository bevat de technische basis (sprint 0), inloggen, klanten, rollen en locaties (sprint 1), het koppelen van players (sprint 2), de mediabibliotheek (sprint 3), afspeellijsten, schermindelingen en planning (sprint 4), de software voor de Raspberry Pi (sprint 5), opvolging op afstand (sprint 6), advertenties (sprint 7), facturatie, back-ups en bewaking (sprint 8), apps zoals een klok, het weer en een agenda (sprint 9), menukaarten en prijslijsten (sprint 10), slimmer afspelen met voorwaarden, tags en overnames (sprint 11), zelf ontwerpen met sjablonen, huisstijl en documenten (sprint 13), en webpagina's, livebeeld en muziek (sprint 15).

## Wat er staat

| Map                        | Inhoud                                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `apps/web`                 | Dashboard (Next.js). Inloggen en klanten, leden, locaties, players, media en planning beheren.                           |
| `apps/api`                 | REST API (NestJS). De OpenAPI-beschrijving staat in `openapi.json`.                                                      |
| `apps/worker`              | Achtergrondtaken (NestJS, BullMQ). Controleert uploads, mailt over schermen die offline zijn, haalt weer en agenda's op. |
| `apps/player-agent`        | Programma op de Raspberry Pi: koppelen, downloaden, plannen en terugmelden.                                              |
| `apps/player-renderer`     | De pagina die het scherm vult.                                                                                           |
| `apps/site`                | De website die DSignOS verkoopt, los van de rest. Zie [docs/WEBSITE.md](docs/WEBSITE.md).                                |
| `packages/player-protocol` | Het ondertekende afspeelplan (manifest) tussen API en player.                                                            |
| `packages/app-views`       | Tekent de apps, voor de player en voor het voorbeeld in het dashboard.                                                   |
| `packages/contracts`       | Gedeelde API-schema's (zod) voor web, API en worker.                                                                     |
| `packages/scheduling`      | Bepaalt wat wanneer speelt: tijdzones, herhaling en voorrang.                                                            |
| `packages/billing`         | Wat klanten verschuldigd zijn, en de koppeling met Mollie.                                                               |
| `packages/server-kit`      | Gedeelde serverbouwstenen: configuratie, verbindingen, health, foutformaat.                                              |
| `deploy`                   | Docker Compose, Caddy en het configuratievoorbeeld.                                                                      |
| `database`                 | Prisma-schema, SQL-migraties en databaseclient. `schema.sql` is enkel het ontwerp uit het masterplan.                    |
| `docs`, `CLAUDE.md`        | Architectuur, beslissingen en werkafspraken.                                                                             |

## Lokaal starten

Nodig: Docker, Node.js 24 (minimaal 22.13) en pnpm 11 (`npm install --global pnpm@11.29.1`). Voor video's en PDF heeft de worker ook ffmpeg en Poppler nodig (`brew install ffmpeg poppler` of `apt install ffmpeg poppler-utils`); in Docker zitten ze al in de image. Voor Word, Excel en PowerPoint: zie `DOCUMENT_CONVERTER_URL` in `deploy/.env.example`.

```bash
pnpm install
pnpm env:init     # maakt deploy/.env met willekeurige wachtwoorden
pnpm infra:up     # PostgreSQL, Redis, mediaopslag en testmailbox
pnpm db:migrate   # maakt of actualiseert de tabellen
pnpm db:seed      # voorbeeldklanten en -accounts, alleen voor ontwikkeling
pnpm dev          # web, API en worker, met automatisch herladen
```

| Adres                                | Wat                                                           |
| ------------------------------------ | ------------------------------------------------------------- |
| <http://localhost:3000>              | Dashboard                                                     |
| <http://localhost:4000/health/ready> | Status van de API                                             |
| <http://localhost:4100/health/ready> | Status van de worker                                          |
| <http://localhost:8025>              | Testmailbox: alle mail die DSignOS verstuurt                  |
| <http://localhost:9001>              | Beheer van de mediaopslag (sleutels `S3_*` uit `deploy/.env`) |

`pnpm db:seed` toont de accounts die je kunt gebruiken, zoals `owner@cafe-demo.test`. Het wachtwoord staat als `SEED_PASSWORD` in `deploy/.env`. Heb je al een `deploy/.env` van sprint 0, dan vult `pnpm env:init` de nieuwe instellingen aan.

`pnpm infra:down` stopt alles en bewaart de gegevens. Is een poort al bezet, pas dan in `deploy/.env` zowel de `*_HOST_PORT` als de bijbehorende URL aan.

### Een player zonder Raspberry Pi

Dit start de echte playersoftware op je eigen computer, met een browservenster als scherm:

```bash
pnpm player:dev                          # met je lokale DSignOS
pnpm player:dev https://jouw-adres:8444  # met een andere server
```

Open <http://127.0.0.1:8750>, maak in het dashboard een player en geef daar de code in die in het venster staat. Zet daarna een afspeellijst klaar als standaardinhoud of in de planning. Stop de API en je ziet dat de inhoud blijft spelen. De player onthoudt alles in `.player/`; verwijder die map om opnieuw te beginnen.

Heeft de server een certificaat dat hij zelf ondertekent, zet dan `NODE_EXTRA_CA_CERTS=/pad/naar/root.crt` voor de opdracht.

`pnpm player:test` is een kleinere nabootsing die alleen metingen stuurt en niets afspeelt.

### Een echte Raspberry Pi

Zie [docs/PLAYER_INSTALLATIE.md](docs/PLAYER_INSTALLATIE.md). De techniek en de tests op hardware staan in [docs/PLAYER.md](docs/PLAYER.md).

### Een nieuwe klant

1. Een platformbeheerder voegt de klant toe onder **Klanten**. De eigenaar krijgt een mail met een link.
2. De eigenaar kiest een wachtwoord, logt in en ziet op het overzicht **Stap voor stap instellen**.
3. De vier stappen: de zaak, een ontwerp met eigen tekst en foto, het scherm koppelen met de code, en wachten tot het speelt.

DSignOS leidt af hoe ver een klant is uit wat er al bestaat. Stoppen en later verdergaan kan dus altijd, ook op een ander toestel. De start verdwijnt van het overzicht zodra er een scherm gekoppeld is. Alleen eigenaars en beheerders zien hem, en een platformbeheerder in supportmodus.

### Media

De browser stuurt een bestand rechtstreeks naar de mediaopslag. Daarna bekijkt de worker de inhoud, berekent de SHA-256, meet afmetingen en duur, en maakt een miniatuur. Pas dan is het klaar voor gebruik.

- Toegelaten: afbeeldingen tot 25 MB, video's tot 1 GB en een uur, documenten (PDF, Word, Excel, PowerPoint, OpenDocument) tot 50 MB en 50 pagina's, en lettertypes tot 5 MB.
- Wat een scherm niet kan tonen, zet de worker om: video naar H.264 tot 1080p, afbeeldingen naar WebP, en elke pagina van een document naar een afbeelding in een map. Het origineel wordt niet bewaard.
- Mappen gaan tot vijf niveaus diep. Tags werken over alle mappen heen.
- **Gratis foto's** zoekt bij [Pexels](https://www.pexels.com). Zet daarvoor `PEXELS_API_KEY` in `deploy/.env`.
- Een taak die mislukt, wordt nog drie keer geprobeerd. Daarna staat de media op "controle mislukt" en kan een gebruiker het opnieuw proberen.
- Elke klant heeft een opslaglimiet, uit zijn abonnement. Zonder abonnement is dat 20 GB.
- Het abonnement bepaalt ook de functies. Wat er niet in zit, kan een klant niet toevoegen of wijzigen, maar wat er al is blijft spelen. Zonder abonnement kan een klant alles.
- Virusscan: zie [docs/PILOT.md](docs/PILOT.md). Zonder scanner staat bij elk bestand dat er niet gescand is.

### Ontwerpen

Een schermindeling begint leeg, met een sjabloon van DSignOS of met een eigen sjabloon.

- Zones tonen media, een afspeellijst of een app. Daarnaast zijn er tekst en vormen.
- **Huisstijl** bevat het logo, de kleuren en de lettertypes. Een ontwerp neemt ze over als je het maakt; daarna verandert het niet mee.
- Eigenaars en beheerders kunnen een deel vastzetten: enkel de tekst of het beeld kan nog anders, of niets. De API controleert dat.
- Een kant-en-klare noodmelding maak je onder **Planning**, bij **Noodmelding**. Versturen is een aparte stap.

### Hulp van AI

Zet `ANTHROPIC_API_KEY` in `deploy/.env`. Zonder sleutel toont het dashboard er niets van.

- Bij een nieuwe schermindeling kun je beschrijven wat je wilt. Je krijgt een voorstel dat je eerst bekijkt.
- Bij teksten staat **Hulp van AI**: verbeteren, inkorten of vertalen. Niets verandert voor je het overneemt.
- Hoe vaak een klant per maand iets mag vragen, staat in zijn abonnement. Zonder abonnement is dat `AI_MONTHLY_REQUESTS`. Het verbruik staat bij **Facturatie**, onder **AI-verbruik**.

Los daarvan kan een klant zijn eigen AI-assistent schermen laten bedienen. Een eigenaar of beheerder maakt daarvoor een sleutel bij **Koppelingen**. Het adres is `/api/v1/mcp` (Model Context Protocol). Daarvoor is geen sleutel van Anthropic nodig.

### Planning

Media komt op een scherm via een afspeellijst of een schermindeling. Een schermindeling verdeelt het scherm in zones met media, een afspeellijst of een app.

- **Opslaan** verandert niets op je schermen. Pas na **Publiceren** krijgen ze de nieuwe versie. Een gepubliceerde versie verandert nooit meer.
- Een planning geldt voor schermen en schermgroepen, eenmalig, elke week op gekozen dagen, elke maand of elk jaar, en gaat in zodra je ze bewaart. Ze volgt haar eigen tijdzone, ook bij de overgang naar zomer- of winteruur.
- In een afspeellijst staan media, apps, reclameplaatsen, andere afspeellijsten, schermindelingen en tags. Een tag speelt alle media met die tag, ook wat je later toevoegt.
- Onder **Voorwaarden** kies je per item op welke dagen en uren het speelt, en op schermen met welke tag. Schermen krijgen tags op hun pagina onder **Players**. Een bestand kan ook zelf dagen en uren hebben; die gelden overal en meteen.
- **Schermen overnemen** toont meteen iets anders, voor een kwartier tot een dag of tot iemand het stopt.
- Voorrang: noodmelding, overname, planning, standaardinhoud van het scherm, van de groep, van de klant. Bij gelijke voorrang telt de prioriteit en dan de nieuwste.
- Media, afspeellijsten en schermindelingen die in gebruik zijn, kun je niet verwijderen.

### Apps

Een klok, aftellen, tekst, een lichtkrant, een QR-code, wifi delen, het weer of een agenda, in eigen kleuren. Een app staat in een afspeellijst of in een zone.

- Ook een app heeft **Opslaan** en **Publiceren**. Een afspeellijst of schermindeling kun je pas publiceren als de apps erin gepubliceerd zijn. Daarna volgt elk scherm vanzelf als je de app opnieuw publiceert.
- De worker haalt het weer op bij MET Norway, en agenda's via een ICS-link. Vul voor het weer `WEATHER_CONTACT` in `deploy/.env` in.
- Zonder internet gaat een scherm verder met de laatste gegevens. Zijn die te oud, dan slaat een afspeellijst de app over.
- Plaatsnamen komen van [GeoNames](https://www.geonames.org) (CC BY 4.0), het weer van MET Norway (CC BY 4.0).

### Webpagina's, livebeeld en muziek

Ook dit zijn apps. Ze vragen playersoftware 0.13.

- **Webpagina**, **Livestream** (HLS) en **Camera of decoder** (USB) zet je in een afspeellijst of in een zone. Alleen openbare adressen met `https` werken. Een webpagina draait afgeschermd en kan niets op de player.
- **Radio** en **Eigen muziek** kies je als achtergrondmuziek van een afspeellijst of schermindeling. Video's en livebeeld zijn dan stil. Eigen muziek upload je bij **Media** en speelt ook zonder internet.
- De worker kijkt elke zes uur of een adres op een scherm kan werken. Lukt dat niet, dan staat de reden bij de app.
- Licenties voor muziek en televisie, zoals van Unisono, regel je zelf.

### Aanraken en samenspelen

Dit vraagt playersoftware 0.14.

- Bij een deel van een schermindeling kies je wat er gebeurt **Bij aanraken**: iets openen, een stap terug of naar het begin. Zonder aanraking volgt het scherm na een tijd weer de planning. Een noodmelding of overname wacht daar niet op.
- De apps **Catalogus om aan te raken** en **Fotoalbum of brochure** laten bezoekers bladeren. De catalogus gebruikt je producten, met een foto per product.
- Bij **Planning** → **Knoppen en sensoren** kies je wat een scherm toont na een druk op een knop of een signaal van een sensor.
- Bij **Players** → **Schermgroepen** laat je schermen gelijk lopen, of maak je er een videomuur van. Zulke schermen tonen geen reclame.

### Menukaarten en prijslijsten

Onder **Producten** vul je gerechten, dranken of artikelen één keer in. De app **Menukaart of prijslijst** toont de categorieën die je kiest.

- Producten, prijzen en acties publiceer je samen, met één knop. Alleen **Uitverkocht** staat binnen een minuut op elk scherm met internet, zonder te publiceren. Een vorige versie van een scherm terugzetten brengt nooit oude prijzen terug.
- **Acties en happy hour** wisselen vanzelf op de gekozen dagen en uren, volgens de klok van de locatie, ook zonder internet. Bij meer acties tegelijk telt de laagste prijs.
- Vink per product aan dat de allergenen nagekeken zijn. Zolang dat voor een product niet zo is, vraagt de kaart gasten om naar allergenen te vragen.
- **Excel** leest een `.xlsx` of `.csv` en toont eerst wat er zal gebeuren. Er wordt nooit iets verwijderd. Je kunt de lijst ook downloaden, aanpassen en opnieuw inlezen.
- Hoogstens 500 producten, 50 categorieën en 50 acties per klant.

### Schermen opvolgen

- **Players** toont per scherm de status, wat er speelt, of de nieuwste inhoud al actief is, en wat er misgaat.
- Op de pagina van een player staan grafieken, storingen, afspeelfouten, een schermafdruk en de laatste versies. Je kunt er een vorige versie terugzetten. Dat blijft zo tot je de planning weer laat volgen; alleen een noodmelding of overname komt erdoor.
- Opdrachten (vernieuwen, herstarten, schermafdruk, volume) geef je aan één scherm of aan een hele groep. Ze staan in het auditlog.
- Onder **Meldingen** kies je na hoeveel minuten stilte er een mail gaat, en naar wie. Lokaal komen die mails in de testmailbox.

### Reclame

Elke klant verkoopt en keurt zijn eigen reclame. Zo komt een advertentie op een scherm:

1. Maak een reclameplaats en zet ze in een afspeellijst, tussen de eigen inhoud. Publiceer de lijst.
2. Voeg een adverteerder toe en maak een campagne met afbeeldingen of video's.
3. Boek: welke reclameplaats, welke schermen, welke dagen en uren, en hoe vaak hoogstens.
4. Een eigenaar of beheerder keurt de campagne en elke afbeelding of video goed.

- Is er niets geboekt, dan slaat het scherm de plaats over. Tijdens een noodmelding speelt er geen reclame.
- De player kiest zelf wat er komt, ook zonder internet. Een totaal voor meerdere schermen is vooraf over die schermen verdeeld.
- Het rapport telt geverifieerde weergaven: van begin tot einde getoond. Het zegt niet hoeveel mensen keken. Het downloadt als CSV.

### Facturatie

Alleen voor platformbeheerders, onder **Facturatie**. Eigenaars en beheerders van een klant zien hun eigen contract en facturen.

1. Kies een abonnement: Start, Zaak en Keten staan klaar. Je kunt de prijs per scherm, de opslag, de functies en het aantal AI-aanvragen aanpassen.
2. Open bij een klant het contract: geef het abonnement, voeg verhuurde hardware toe en vul de factuurgegevens in.
3. Op de eerste dag van de maand staat er voor elke klant een concept klaar. Kijk het na en verstuur het.

Bij **Automatisch versturen** kun je facturen en herinneringen vanzelf laten vertrekken. Dat staat uit tot je het aanzet. Een klant kan bij zijn eigen **Facturatie** instellen dat facturen automatisch geïnd worden.

Mollie maakt de factuur, bezorgt ze via Peppol en e-mail, en int het geld. Zonder `MOLLIE_API_KEY` worden er alleen concepten gemaakt. Begin met een sleutel die met `test_` begint.

### Naar productie

[docs/PILOT.md](docs/PILOT.md) is het draaiboek: instellen, back-ups, bijwerken, terugdraaien en wat te doen bij een storing. [docs/PENTEST.md](docs/PENTEST.md) is de lijst voor een veiligheidstest en [docs/LOAD_TEST.md](docs/LOAD_TEST.md) toont hoeveel schermen een server aankan.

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
pnpm test:e2e           # heeft ook db:migrate en db:seed nodig
pnpm format             # past de opmaak aan
pnpm openapi            # na een wijziging aan de API
```

De browsertests (`apps/web/e2e`) gebruiken Playwright. Installeer de browser eenmalig met `pnpm --filter=@dsignos/web exec playwright install chromium`. Elke run laat een testklant achter in je ontwikkeldatabase.

CI voert deze controles uit op elke pull request, bouwt de Docker-images en test de volledige stack.

## Toegang

- Elke API-route verklaart wie erbij mag. Routes voor gegevens van een klant vragen de header `X-Tenant-Id`, en de API controleert je lidmaatschap bij elk verzoek.
- De rechten per rol staan in `packages/contracts/src/access.ts`.
- Medewerkers van het platform zien gegevens van een klant alleen in supportmodus: tijdelijk, met een reden, en zichtbaar in het auditlog van die klant.
- De eerste platformbeheerder maak je met `pnpm db:create-admin <e-mail> "<naam>"`. Die persoon kiest daarna een wachtwoord via "Wachtwoord vergeten".

## Schermen

| Adres                             | Wat                                                                 |
| --------------------------------- | ------------------------------------------------------------------- |
| `/klanten`                        | Alle klanten, voor medewerkers van het platform                     |
| `/klanten/nieuw`                  | Klant toevoegen, voor platformbeheerders                            |
| `/klanten/<id>`                   | Overzicht: schermen, wat aandacht vraagt en wat vandaag gepland is  |
| `/klanten/<id>/start`             | Begeleide start: in vier stappen naar het eerste werkende scherm    |
| `/klanten/<id>/zoeken`            | Players, bestanden en producten zoeken op naam                      |
| `/klanten/<id>/locaties`          | Locaties bekijken, toevoegen, wijzigen en verwijderen               |
| `/klanten/<id>/players`           | Players toevoegen, koppelen, opvolgen, bedienen en terugzetten      |
| `/klanten/<id>/players/groepen`   | Schermgroepen beheren en opdrachten geven aan een groep             |
| `/klanten/<id>/players/meldingen` | Kiezen wie een mail krijgt over schermen die offline zijn           |
| `/klanten/<id>/media`             | Media uploaden, zoeken, taggen, bekijken, archiveren en verwijderen |
| `/klanten/<id>/apps`              | Apps maken en aanpassen, met voorbeeld                              |
| `/klanten/<id>/producten`         | Producten, prijzen en allergenen, acties, en inlezen uit Excel      |
| `/klanten/<id>/afspeellijsten`    | Afspeellijsten samenstellen en publiceren                           |
| `/klanten/<id>/schermindelingen`  | Ontwerpen met sjablonen, zones, tekst en vormen, en publiceren      |
| `/klanten/<id>/huisstijl`         | Logo, kleuren en lettertypes                                        |
| `/klanten/<id>/planning`          | Kalender, schermen overnemen, noodmelding en standaardinhoud        |
| `/klanten/<id>/reclame`           | Campagnes, adverteerders, reclameplaatsen en het rapport            |
| `/klanten/<id>/leden`             | Leden toevoegen, hun rol wijzigen en verwijderen                    |
| `/klanten/<id>/gegevens`          | Gegevens van de organisatie. Medewerkers starten hier supportmodus  |

De schermen tonen alleen wat je rol toelaat. De API controleert dat bij elk verzoek opnieuw.

## Database wijzigen

Pas `database/schema.prisma` aan en maak een migratie met `pnpm --filter=@dsignos/database exec prisma migrate dev --create-only --name <naam>`. Kijk de SQL na en voer `pnpm db:migrate` uit. Wijzig nooit een migratie die al gemerged is.

## Health-endpoints

- `GET /health`: het proces draait.
- `GET /health/ready`: 200 als database en Redis antwoorden, anders 503. De mediaopslag staat mee in het antwoord, maar maakt de dienst niet onbeschikbaar.

De oorzaak van een fout staat in de log en niet in het antwoord. Caddy maakt de health-endpoints van API en worker niet publiek.

## Bekende beperkingen

- De playersoftware is nog niet op een echte Raspberry Pi getest, alleen op een nagebootste. Voer eerst de tests uit `docs/PLAYER.md` uit.
- Apps vragen playersoftware 0.9 en een menukaart 0.10. Voorwaarden, tags, afspeellijsten in afspeellijsten en overgangen vragen 0.11, tekst en vormen in een schermindeling 0.12, webpagina's, livebeeld en muziek 0.13, en aanraken, knoppen en gelijk lopen 0.14. Oudere players slaan ze over.
- Past er op een moment niets in een afspeellijst, dan is het scherm zwart.
- DSignOS controleert de wettelijke regels voor aangekondigde prijsverlagingen niet, zoals het tonen van de laagste prijs van de voorbije 30 dagen.
- Reclame vraagt playersoftware 0.7. Oudere players spelen alleen de eigen inhoud. Zonder internet speelt ingetrokken reclame door tot de verbinding terug is.
- Er zijn nog geen prijzen of facturen voor reclame, en DSignOS waarschuwt niet als je een plaats te vol boekt.
- Een schermafdruk toont wat de player tekent. Of de televisie aan staat, weet DSignOS niet.
- Ligt DSignOS zelf plat, dan stuurt niemand een mail. Dat vraagt monitoring van buitenaf.
- Een player bijwerken gaat met de hand: het installatiescript opnieuw uitvoeren.
- Verandert `MANIFEST_SIGNING_SECRET`, dan moet elke player opnieuw gekoppeld worden.
- Deze stack is voor ontwikkeling. Productie vraagt nog back-ups, monitoring, geheimenbeheer en beheerde S3-opslag.
- Het auditlog van een klant lees je nog enkel via de API. Een klant opschorten of afsluiten kan nog niet.
- Tweestapsverificatie voor platformbeheerders ontbreekt nog. `docs/SECURITY_GDPR.md` vraagt die voor productie.
- PostgreSQL row-level security volgt later als extra laag. De scheiding tussen klanten zit nu in de API.
- Video's worden niet omgezet: 4K en HEVC, zoals veel telefoons opnemen, worden geweigerd met de reden erbij.
- Er is nog geen limiet op de totale opslag per klant, en standaard geen virusscanner.
- TypeScript staat vast op 6.0, omdat `typescript-eslint` versie 7 nog niet ondersteunt.
- MQTT zit niet in de stack: het masterplan verwees naar configuratie die niet bestond, en ADR-005 kiest voor HTTPS-polling.
