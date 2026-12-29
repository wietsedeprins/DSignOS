# Release notes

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
