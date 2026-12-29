# Release notes

## 0.10: menukaarten en prijslijsten (sprint 10)

### Nieuw

- Producten met een omschrijving, tot vier prijzen (zoals 25 cl en 50 cl) en de 14 allergenen, in categorieën die je zelf ordent.
- De app Menukaart of prijslijst, in één tot vier kolommen, voor liggende en staande schermen en in vier talen. De namen van producten vertaalt DSignOS niet.
- Uitverkocht met één klik. Je kiest per kaart of het product doorstreept wordt of verdwijnt.
- Acties en happy hour met een percentage, een bedrag eraf, een vaste prijs of alleen tekst zoals "1 + 1 gratis".
- Producten inlezen uit Excel (.xlsx of .csv), met controle vooraf, en downloaden om aan te passen.

### Bijwerken van 0.9

1. Werk bij zoals altijd. Er zijn geen nieuwe instellingen.
2. **Werk ook de players bij, naar 0.10.** Oudere players slaan een menukaart over. Hun andere apps blijven werken.

### Bekende beperkingen

- Geen koppeling met een kassa.
- Zonder internet toont een scherm de prijzen van het laatste contact. Acties wisselen wel op tijd.
- Prijzen zijn in euro, btw inbegrepen.
- DSignOS controleert de wettelijke regels voor aangekondigde prijsverlagingen niet.
- Hoogstens 500 producten, 50 categorieën en 50 acties per klant.
- Leesbaarheid op een echte televisie en een echte Raspberry Pi is nog niet getest.

## 0.9: apps (sprint 9)

### Nieuw

- Acht apps in je eigen kleuren: klok en datum, aftellen, tekst, lichtkrant, QR-code, wifi delen, weer en agenda.
- Een app staat in een afspeellijst of in een zone van een schermindeling. Het voorbeeld in het dashboard is dezelfde tekening als op het scherm.
- Pas je een app aan, dan verandert elk scherm dat ze toont, zonder opnieuw te publiceren.
- De agenda leest een Google- of Outlook-agenda via een ICS-link. Schermen krijgen dat adres nooit te zien.
- Weer en agenda blijven werken als het scherm even geen internet heeft.

### Bijwerken van 0.8

1. Werk bij zoals altijd. `init-env.mjs` voegt de nieuwe instelling toe.
2. Vul `WEATHER_CONTACT` in `.env` in voor de weer-app: een e-mailadres of website waar de bron je kan bereiken. De andere apps werken zonder.
3. **Werk ook de players bij, naar 0.9.** Oudere players slaan apps over en laten hun zone leeg. Een klok die al in een gepubliceerde schermindeling stond, blijft werken tot je die opnieuw publiceert.

### Bekende beperkingen

- Een agenda moet via https op het internet staan. Een agenda in het eigen netwerk werkt niet.
- Apps staan niet in de afspeelgegevens.
- Het verwerken van het weer en van een Google-agenda is getest met echte antwoorden van die diensten. Het ophalen vanaf een eigen server en een Outlook-agenda nog niet.

## 0.8: facturatie, veiligheid en beheer (sprint 8)

### Nieuw

- Abonnementen per scherm en verhuur van hardware, met een contract per klant.
- Elke maand een concept per klant. Een platformbeheerder verstuurt; Mollie maakt de factuur, bezorgt ze via Peppol en int het geld.
- Klanten zien hun contract, opslag en facturen, en kunnen online betalen.
- Tweestapsverificatie met een app. Verplicht voor medewerkers van het platform.
- Een klant opschorten, afsluiten of weer openen.
- Opslaglimiet per klant, uit het abonnement. Zonder abonnement 20 GB.
- Versleutelde back-ups van database en media, met controle en herstel.
- Optioneel: virusscanner, metingen en meldingen over de server zelf.

### Bijwerken van 0.7

1. Werk bij zoals altijd. `init-env.mjs` voegt de nieuwe instellingen toe.
2. **Elke platformbeheerder moet bij de eerste keer openen van Klanten of Facturatie tweestapsverificatie instellen.** Houd een app zoals Google Authenticator, Microsoft Authenticator of 1Password klaar.
3. Vul `BACKUP_DIR` in en maak een eerste back-up. Dit is niet verplicht, maar zonder is er geen back-up.
4. Mollie, mailserver, virusscanner en meldingen zijn optioneel. Zie [PILOT.md](PILOT.md).

Players hoeven niet bijgewerkt te worden.

### Bekende beperkingen

- De koppeling met Mollie is getest met een nagebootste Mollie, en nog niet met een echte account.
- Alleen Belgische ondernemingen en 21% btw. Geen automatische incasso, geen herinneringen bij late betaling.
- Een klant die al meer dan 20 GB media heeft en geen abonnement, kan niets toevoegen tot hij een abonnement krijgt.
- Er is nog geen externe veiligheidstest gedaan. De lijst staat klaar in [PENTEST.md](PENTEST.md).
- Playersoftware is nog niet op een echte Raspberry Pi getest.
