# De website

`apps/site` is de website die DSignOS verkoopt: het ontwerp "De straat", gekozen door Wietse op 31 december 2026. Ze bestaat uit gewone bestanden en laadt niets van andere bedrijven. Ze plaatst alleen cookies bij wie ja zegt. Ze staat los van het dashboard en geeft alleen door hoe ze bezocht wordt.

## Nog in te vullen

In `apps/site/site.config.ts` staat wat alleen de eigenaar weet. Alles daar is publiek.

| Veld                                     | Waarvoor                                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------------------- |
| `url`                                    | Het adres van de website                                                              |
| `email`                                  | Waar een aanvraag voor een demo aankomt                                               |
| `company`, `address`, `enterpriseNumber` | Verplicht op de website van een Belgische onderneming                                 |
| `phone`                                  | Mag leeg blijven                                                                      |
| `dashboardUrl`                           | Voor de link "Inloggen". Leeg betekent: geen link                                     |

Zolang een verplicht veld ontbreekt, staat er op die plaats "Nog in te vullen", vraagt de pagina aan zoekmachines om weg te blijven, en waarschuwt de build.

Op 31 december 2026 ontbreekt alleen het ondernemingsnummer nog, omdat de zaak nog wordt opgericht. Twee adressen zijn voorlopig. Vervang ze voor je het ondernemingsnummer invult, want daarna mogen zoekmachines de site tonen:

- `url` is nu `dsignos.int.duatlonhalle.be`.
- `dashboardUrl` is nu `dsignos-app.int.duatlonhalle.be`, het dashboard op de testserver. De link "Inloggen" werkt daardoor alleen op het eigen netwerk.

Laat ook de tekst in `privacy.html` nalezen. Daarin staat dat je gegevens van mensen die geen klant worden, na een jaar verwijdert.

## Bezoekcijfers

In het dashboard staat onder **Platform** de pagina **Website**. Alleen platformbeheerders zien die, na hun tweestapsverificatie. Je ziet er, per 7, 30 of 90 dagen of per jaar en vergeleken met de periode ervoor:

- bezoeken, bekeken pagina's, de gemiddelde tijd op een pagina, en hoeveel bezoekers meteen weer weg waren
- **de weg naar een demo:** welke delen van de startpagina bezoekers bekeken, en hoeveel er klikten
- waar bezoekers vandaan kwamen, en welke bron of campagne een klik voor een demo opleverde
- op welk uur en welke dag ze komen
- toestel, browser, systeem en taal

**Campagnes.** Zet achter een link die je zelf verspreidt `?utm_source=flyer&utm_campaign=opening`. Je ziet die dan apart. Dat werkt ook in een QR-code. Zet er geen namen of e-mailadressen van mensen in.

- Dit telt iedereen, ook wie geen cookies wil. We bewaren alleen aantallen per dag, en nooit een IP-adres. Wie twee keer langskomt, telt als twee bezoeken, en je eigen bezoeken tellen mee.
- Het tellen werkt vanzelf als de website en het dashboard samen in Docker draaien. Bij een gewone webhosting werkt de site ook, maar dan zijn er geen cijfers.
- De zoekwoorden in Google staan in Google Search Console, niet hier.
- De tijd en de bekeken delen komen pas door als iemand de pagina sluit of verlaat. Niet elke browser meldt dat.
- Geef je een deel van de startpagina een andere `id`, pas dan ook `websiteSectionSchema` in `packages/contracts/src/website.ts` aan.
- Bekende zoekrobots tellen niet mee. Een robot die zich voordoet als bezoeker wel.
- Verander je wat er geteld wordt, pas dan ook `privacy.html` aan.

### Met cookies

Onderaan de website staat een vraag over cookies. Alleen van wie ja zegt, zie je ook:

- unieke en terugkerende bezoekers, en hun land
- de weg van elke bezoeker, stap voor stap en over meerdere bezoeken
- na hoeveel bezoeken en dagen iemand voor een demo klikt

Waar je op moet letten:

- **De knoppen voor ja en nee moeten even groot en even opvallend blijven**, en nee moet even makkelijk zijn als ja. Dat vraagt de Belgische [cookie-checklist](https://dataprotectionauthority.be/publications/cookie-checklist.pdf). Een test kijkt dat na.
- Deze cijfers gaan over een deel van je bezoekers. Het dashboard toont hoeveel er ja zeiden.
- Het land komt uit de tijdzone van het toestel. Iemand op reis telt dus mee voor thuis. Een stad of streek kennen we niet.
- Wie een ander toestel gebruikt of zijn cookies wist, telt als een nieuwe bezoeker. Na 180 dagen vraagt de site het opnieuw.
- Kiest iemand later nee, via "Cookies" onderaan, dan worden zijn bezoeken meteen gewist. Na dertien maanden gebeurt dat vanzelf.
- Vraagt iemand welke gegevens je van hem hebt? Zijn nummer staat op de privacypagina. Zoek ermee bij **Laatste bezoeken** in het dashboard.

## Bekijken

- Op je eigen computer: `pnpm --filter=@dsignos/site dev`, en dan http://localhost:3200.
- Op een server: zet `website` bij `COMPOSE_PROFILES` in `deploy/.env` en geef in de map `deploy` `docker compose up -d --build`. De site staat op http://localhost:8090. Zet `WEBSITE_BIND=0.0.0.0` om ze ook op andere computers in je netwerk te zien.
- Achter een eigen proxy, zoals Nginx Proxy Manager: laat de domeinnaam daar doorverwijzen naar poort 8090 van de server. `WEBSITE_ADDRESS` blijft dan leeg.

## Online zetten

1. Vul `site.config.ts` in.
2. Laat de domeinnaam naar de server wijzen.
3. Zet in `deploy/.env`: `website` bij `COMPOSE_PROFILES`, en `WEBSITE_ADDRESS` op de domeinnaam, zoals `www.voorbeeld.be`. Met `www.voorbeeld.be, voorbeeld.be` werken beide.
4. Geef `docker compose up -d --build`. Dit gebruikt `docker-compose.public.yml`, zie [PILOT.md](PILOT.md). Caddy vraagt het certificaat zelf aan.

De inhoud van `apps/site/dist` werkt ook bij elke gewone webhosting. Neem dan de regels uit `apps/site/Caddyfile` over.

## Voor je online gaat

- De site belooft dat een scherm zonder internet verder speelt en dat de tv vanzelf aan en uit gaat. **Dat is nog niet op een echte Raspberry Pi 5 getest.** Doe dat eerst.
- De prijzen staan in `index.html`. Verander je ze, pas dan ook de abonnementen bij Facturatie aan.
- De proefperiode van 30 dagen staat er niet op, omdat ze nog niet vanzelf stopt.
