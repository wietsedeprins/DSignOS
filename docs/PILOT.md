# Draaiboek voor de pilot

Voor wie een DSignOS-server beheert. Alle opdrachten geef je op de server, in de map `deploy`, tenzij er iets anders staat.

> Dit draaiboek is getest in een testomgeving en in CI. Een echte server op het internet, een echte Mollie-account en een echte Raspberry Pi zijn nog niet getest.

## 1. Voor je begint

| Wat                                                                                   | Wie                |
| ------------------------------------------------------------------------------------- | ------------------ |
| Server met Docker, 4 kernen, 8 GB geheugen en een schijf voor alle media              | Beheerder          |
| Domeinnaam die naar de server wijst, poorten 80 en 443 open                           | Beheerder          |
| Mailserver of mailprovider met een SMTP-adres                                         | Beheerder          |
| Plaats voor back-ups op een ander toestel, zoals een NAS                              | Beheerder          |
| Mollie-account met Mollie Invoicing en e-facturatie aan                               | Eigenaar           |
| Akkoord over btw, factuurtekst, nummering en bewaartermijn                            | Boekhouder         |
| Contract, algemene voorwaarden, verwerkersovereenkomst en privacyverklaring           | Jurist of eigenaar |

## 2. Instellen

`node ../scripts/init-env.mjs` maakt `.env` met willekeurige wachtwoorden, of vult aan wat ontbreekt. Zet daarna in `.env`:

| Instelling                          | Waarde                                                                                           |
| ----------------------------------- | ------------------------------------------------------------------------------------------------ |
| `SITE_ADDRESS`                      | De domeinnaam, zoals `app.voorbeeld.be`                                                          |
| `S3_PUBLIC_ENDPOINT`                | `https://` gevolgd door die domeinnaam                                                           |
| `COMPOSE_FILE`                      | `docker-compose.yml:docker-compose.public.yml`                                                   |
| `COMPOSE_PROFILES`                  | `app,scan,monitoring`, of enkel wat je wilt                                                      |
| `CLAMD_URL`                         | `tcp://clamav:3310`, als `scan` aanstaat. De virusscanner vraagt ongeveer 1,5 GB geheugen        |
| `MAIL_SERVER_URL` en `MAIL_FROM`    | Bijvoorbeeld `smtps://naam:wachtwoord@smtp.voorbeeld.be:465`. Speciale tekens in het wachtwoord schrijf je als `%`-code |
| `BACKUP_DIR`                        | Het volledige pad van de map voor back-ups                                                       |
| `ALERT_EMAIL` en `ALERT_SMTP_*`     | Wie een mail krijgt als er iets mis is met de server                                             |
| `WEATHER_CONTACT`                   | Een e-mailadres of website waar MET Norway, de bron van het weer, je kan bereiken, liefst geen persoonlijk adres. Zonder blijft de weer-app leeg |
| `PEXELS_API_KEY`                    | Gratis sleutel van [Pexels](https://www.pexels.com/api/), om foto's te zoeken. Zonder staat het zoeken uit |
| `ANTHROPIC_API_KEY`                 | Sleutel van [Anthropic](https://platform.claude.com), voor hulp van AI bij ontwerpen en teksten. Kost geld per gebruik: stel daar ook een uitgavenlimiet in. Zonder staat die hulp uit |
| `AI_MONTHLY_REQUESTS`               | Hoe vaak een klant zonder abonnement per maand iets aan de AI mag vragen. Standaard 200          |
| `DOCKER_DOCUMENT_CONVERTER_URL`     | Laat dit weg. Zet het op niets om Word, Excel en PowerPoint te weigeren en geheugen te sparen    |
| `MOLLIE_API_KEY`                    | Eerst een sleutel die met `test_` begint, zie hoofdstuk 4                                        |

Bewaar een kopie van `.env` in een wachtwoordkluis. **Zonder dat bestand kun je geen back-up lezen.**

Beperk ook de logs van Docker, anders lopen die vol. Zet in `/etc/docker/daemon.json`:

```json
{ "log-driver": "json-file", "log-opts": { "max-size": "20m", "max-file": "5" } }
```

Herstart daarna Docker. Dat stopt even alle containers op de server, ook die van andere programma's.

## 3. Starten

```bash
docker compose up -d --build
docker compose run --rm migrate node dist/create-admin.js jij@voorbeeld.be "Jouw naam"
```

1. Open het dashboard, kies "Wachtwoord vergeten" en volg de link in de mail.
2. Log in. DSignOS vraagt je om tweestapsverificatie in te stellen met een app op je telefoon. Bewaar de herstelcodes.
3. Maak een klant, koppel een player en laat een afspeellijst spelen.
4. Trek de netwerkkabel van de player uit. De inhoud moet blijven spelen, en na 10 minuten komt er een mail.
5. Maak een back-up en controleer hem, zie hoofdstuk 5.

## 4. Mollie

1. Zet in Mollie bij de instellingen van je organisatie **Mollie Invoicing** aan, met **e-facturatie (Peppol)**.
2. Zet de testsleutel in `MOLLIE_API_KEY` en geef `docker compose up -d`.
3. Maak onder **Facturatie** een abonnement, geef het aan een testklant en verstuur een concept. Bovenaan staat dat Mollie in testmodus is.
4. Kijk in Mollie of alles klopt: bedragen, btw, adres en nummer. Laat dit nakijken door de boekhouder.
5. Verwijder de testfacturen in DSignOS en vervang de sleutel door een die met `live_` begint.
6. Verstuur één echte factuur, betaal ze, en controleer dat ze binnen 15 minuten op "betaald" staat en via Peppol is aangekomen.

DSignOS verstuurt pas uit zichzelf facturen of herinneringen als je dat aanzet onder **Facturatie**, bij **Automatisch versturen**. Een creditnota maak je in Mollie.

### Automatisch betalen en herinneringen

1. Zet in Mollie **SEPA-domiciliëring** en Bancontact aan bij de betaalmethodes. Laat automatische herinneringen in Mollie uit.
2. Log met de testsleutel in als eigenaar van een testklant, ga naar **Facturatie** en stel automatisch betalen in. Kies bij Mollie "betaald". Terug in DSignOS staat dat het aan is.
3. Verstuur een concept voor die klant. De factuur staat op "wordt automatisch geïnd".
4. Doe hetzelfde één keer echt, met je eigen onderneming en een klein bedrag. Een domiciliëring duurt enkele werkdagen.
5. Mail jezelf de drie herinneringen als voorbeeld en laat de teksten nalezen. Zet ze daarna aan.
6. Vraag je boekhouder hoe je de eerste betaling van 2 cent boekt, en of de tekst over wettelijke kosten klopt.

Herinneringen gaan nooit weg voor facturen die met een testsleutel zijn gemaakt.

## 5. Back-ups

```bash
./backup.sh run              # maakt een back-up van de database en alle media
./backup.sh list             # toont de back-ups
./backup.sh check            # zet de laatste terug in een tijdelijke database en leest elk bestand
./backup.sh restore <naam>   # gaat terug naar dat moment
```

Elke nacht om 3 uur, en elke zondag een controle. Zet dit met `crontab -e` in de crontab, met de map waar DSignOS staat:

```text
0 3 * * * /opt/dsignos/deploy/backup.sh run >> /var/log/dsignos-backup.log 2>&1
0 5 * * 0 /opt/dsignos/deploy/backup.sh check >> /var/log/dsignos-backup.log 2>&1
```

Zet in `BACKUP_PING_URL` een adres van een dienst zoals healthchecks.io. Die waarschuwt je als er een nacht geen back-up was. Zonder zo'n dienst merk je dat zelf niet.

Tot een dag aan wijzigingen kan verloren gaan. Verwijderde gegevens blijven 30 dagen in de back-ups.

### Een nieuwe server na een ramp

1. Installeer Docker, haal dezelfde versie van DSignOS op en zet je bewaarde `.env` terug.
2. Zorg dat `BACKUP_DIR` naar de back-ups wijst.
3. `docker compose build`, en dan `./backup.sh restore <naam>`.
4. `docker compose up -d`. De players vinden de server terug op hetzelfde adres en hoeven niet opnieuw gekoppeld te worden.

### Hersteltest

`scripts/backup-drill.sh --wipe-everything` maakt back-ups, gooit alles weg en herstelt. **Gebruik dit nooit op een server met echte gegevens.** CI doet dit bij elke wijziging.

| Datum            | Waar                                         | Resultaat                                                              |
| ---------------- | -------------------------------------------- | ---------------------------------------------------------------------- |
| 29 december 2026 | Testomgeving, kleine database en één bestand | Geslaagd, hersteld in 9 seconden. Beschadiging van een bestand opgemerkt |

De eerste test vond twee fouten in het script, die zijn opgelost. Doe deze test elk kwartaal op een tweede machine met een echte back-up, en noteer het hier.

## 6. Bijwerken

```bash
git rev-parse --short HEAD   # noteer deze versie
./backup.sh run              # noteer deze naam
git pull
node ../scripts/init-env.mjs # nieuwe instellingen
docker compose up -d --build
docker image prune -f        # ruimt de vorige images zonder naam op
```

Bij het bijwerken wordt alleen opnieuw gebouwd wat veranderd is. De eerste keer, en na `docker builder prune -a`, duurt het langer.

Kijk daarna of je kunt inloggen, of de players online zijn en of er een nieuwe afspeellijst op een scherm komt. Schermen blijven tijdens het bijwerken spelen.

## 7. Terugdraaien

Gaat het mis na het bijwerken, ga dan terug naar de vorige versie en de back-up van net ervoor. De database hoort bij de versie, dus doe altijd allebei.

```bash
docker compose stop api worker web
./backup.sh restore <naam>
git checkout <versie>
docker compose up -d --build
```

- Wat er na de back-up is gewijzigd, is weg uit DSignOS. De database van voor het terugzetten blijft staan onder een andere naam; het script zegt welke.
- Facturen die na de back-up zijn verstuurd, bestaan nog wel in Mollie. Vergelijk ze voor je iets opnieuw verstuurt.
- Na afloop: `git checkout main` als de fout is opgelost.
- Eén scherm met verkeerde inhoud is geen reden om alles terug te draaien. Zet dan bij die player een vorige versie terug.

## 8. Als er iets mis is

Prometheus staat op `http://127.0.0.1:9090` van de server, met alle metingen van 30 dagen.

| Melding                     | Eerst doen                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `ServiceDown`               | `docker compose ps` en `docker compose logs --tail 100 api worker`. Schermen blijven spelen                    |
| `ManyErrors`                | `docker compose logs api` en zoek op `"level":"error"`. Het nummer van het verzoek staat ook in het antwoord   |
| `SlowApi`                   | Kijk naar geheugen en processor met `docker stats`                                                            |
| `ManyPlayersOffline`        | Eén klant: vraag naar het internet daar. Meerdere klanten: controleer het adres en het certificaat van de server |
| `UploadsWait`               | `docker compose logs worker`. Staat de virusscanner aan, kijk dan ook naar `clamav`                           |
| `InvoicesNeedAttention`     | Open **Facturatie**. Bij de factuur staat waarom Mollie ze weigerde                                           |
| `DiskAlmostFull`            | `docker system df`. Oude images gaan weg met `docker image prune`                                             |
| `MemoryAlmostFull`          | `docker stats`. De virusscanner is de grootste gebruiker                                                       |

Deze meldingen komen van de server zelf. Is die helemaal uit, dan komt er niets. Laat daarom een dienst van buitenaf elke minuut `https://<domeinnaam>/health` openen.

Bij een mogelijk datalek: noteer wat en wanneer, trek de toegang in, bewaar de logs, en beslis binnen 72 uur over een melding aan de Gegevensbeschermingsautoriteit.

## 9. Sleutels vervangen

Vervang na een vermoeden van misbruik, of als iemand met toegang tot de server vertrekt. Geef na elke wijziging in `.env`: `docker compose up -d`.

| Sleutel                       | Hoe                                                                                                    | Gevolg                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| `MOLLIE_API_KEY`              | Maak een nieuwe in Mollie en zet ze in `.env`                                                          | Geen                                                         |
| `MAIL_SERVER_URL`, `ALERT_*`  | Nieuw wachtwoord bij de mailprovider                                                                   | Geen                                                         |
| `REDIS_PASSWORD`              | Nieuwe waarde, ook in `REDIS_URL`                                                                       | Korte onderbreking                                           |
| `S3_SECRET_KEY`               | Nieuwe waarde                                                                                          | Korte onderbreking. Lopende uploads mislukken                |
| `POSTGRES_PASSWORD`           | Eerst `docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'` en daarin `\password`. Dan dezelfde waarde in `.env`, ook in `DATABASE_URL` | Korte onderbreking |
| `BACKUP_PASSWORD`             | Nieuwe waarde én een nieuwe, lege map in `BACKUP_DIR`                                                  | Oude back-ups lees je alleen met het oude wachtwoord          |
| `MFA_SECRET_KEY`              | Nieuwe waarde. Daarna voor elke gebruiker met tweestapsverificatie: `docker compose run --rm migrate node dist/reset-mfa.js <e-mailadres>` | Iedereen stelt de app opnieuw in |
| `MANIFEST_SIGNING_SECRET`     | Nieuwe waarde                                                                                          | **Elke player moet opnieuw gekoppeld worden.** Tot dan speelt hij verder wat hij heeft |

Is iemand zijn telefoon en herstelcodes kwijt, controleer dan eerst dat het echt die persoon is, en gebruik dan dezelfde opdracht `reset-mfa.js`.

## 10. Klaar voor betalende klanten?

- [ ] Een player speelt 72 uur zonder fout
- [ ] Zeven dagen proef op een echte plaats
- [ ] Back-up teruggezet op een tweede machine
- [ ] Eerste echte factuur verstuurd, betaald en via Peppol ontvangen
- [ ] Boekhouder akkoord met btw, nummering en bewaartermijn
- [ ] Contracten en verwerkersovereenkomst klaar, met Mollie als subverwerker
- [ ] Veiligheidstest volgens [PENTEST.md](PENTEST.md), zonder open ernstige bevinding
- [ ] Belastingstest herhaald op deze server, zie [LOAD_TEST.md](LOAD_TEST.md)
- [ ] Controle van buitenaf en melding bij een gemiste back-up ingesteld
