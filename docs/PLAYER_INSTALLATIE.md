# Een player installeren

Deze handleiding maakt van een Raspberry Pi een scherm van DSignOS.

> De software is nog niet op een echte Raspberry Pi getest. Reken bij de eerste installatie op bijsturen, en gebruik ze nog niet bij een klant.

## Nodig

- Raspberry Pi 5 met 4 GB, een actieve koeler en de officiële voeding van 27 W.
- Een microSD-kaart van minstens 32 GB, liefst "high endurance".
- Een scherm met HDMI, en liefst een netwerkkabel.
- Een DSignOS-server op minstens deze versie, bereikbaar met `https://`.

## 1. Het pakket maken

Doe dit op de server of op een andere computer met Docker, in de map van DSignOS:

```bash
docker build -f apps/player-agent/Dockerfile --output release .
```

Je krijgt `release/dsignos-player.tar.gz`. Met Node.js en pnpm kan het ook met `pnpm player:package`.

## 2. Het certificaat van de server

Sla dit over als je server een gewoon publiek certificaat heeft.

Ondertekent Caddy het certificaat zelf, zoals op een eigen netwerk, dan moet de player dat vertrouwen. Haal het op in de map `deploy` van de server:

```bash
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ../release/dsignos-ca.crt
```

Dit bestand is niet geheim. Kopieer nooit `root.key`, die ernaast staat.

## 3. De kaart klaarmaken

1. Open Raspberry Pi Imager en kies **Raspberry Pi OS Lite (64-bit)**.
2. Stel een computernaam, een gebruiker en de tijdzone in, en de wifi van de plaats waar je installeert als er geen kabel is. Bij de klant kies je later een andere wifi met je telefoon.
3. Zet SSH aan met een sleutel, niet met een wachtwoord.
4. Schrijf de kaart, steek ze in de Pi en start hem op.

## 4. Installeren

Kopieer de bestanden naar de Pi en log in. Vervang de naam en het adres door die van jou:

```bash
scp release/dsignos-player.tar.gz release/dsignos-ca.crt gebruiker@scherm-1.local:
ssh gebruiker@scherm-1.local
```

En op de Pi:

```bash
tar xzf dsignos-player.tar.gz
sudo ./dsignos-player/install.sh --server https://192.168.1.10:8444 --ca dsignos-ca.crt
```

- Laat `--ca` weg bij een publiek certificaat.
- Hangt het scherm verticaal, voeg dan `--rotate 90` of `--rotate 270` toe. Aanraken draait mee.

## 5. Koppelen

Op het scherm staat een code. Maak in het dashboard bij **Players** een player, en geef daar de code in. Binnen een minuut speelt de inhoud die voor dat scherm gepland is. Staat er "Er is nog niets gepland", kies dan standaardinhoud of maak een planning.

## 6. Nakijken

1. Trek de netwerkkabel uit. De inhoud moet blijven spelen.
2. Trek de stroom uit en steek ze terug in, zonder netwerk. De inhoud moet vanzelf terugkomen.
3. Steek het netwerk terug in. In het dashboard staat de player weer online.

De uitgebreide tests, zoals 72 uur spelen, staan in [PLAYER.md](PLAYER.md#hardware-tests).

Zet SSH daarna uit met `sudo systemctl disable --now ssh`, of laat het alleen toe op je eigen netwerk. Maak een player nooit rechtstreeks bereikbaar vanaf het internet. De player zelf maakt alleen uitgaande verbindingen.

## Wifi kiezen met je telefoon

Heeft een nieuwe player geen kabel en geen bekende wifi, dan staan er na een minuut twee QR-codes op het scherm:

1. Scan de eerste code. Je telefoon verbindt met het netwerk van de player. Zegt je telefoon dat er geen internet is, blijf dan toch verbonden.
2. Scan de tweede code, kies je wifi en geef het wachtwoord in.

Lukt het niet, dan zegt het scherm dat en kun je opnieuw proberen. Een player die al gekoppeld is, toont de codes na drie minuten zonder netwerk, en alleen in het eerste halfuur na het opstarten. Haal dus even de stroom eraf als je een andere wifi wilt kiezen. Een wifi met een aanmeldpagina of een gebruikersnaam werkt niet.

De installatie zet het land voor wifi op België, als er nog geen gekozen is. Verander dat elders met `sudo raspi-config nonint do_wifi_country NL`.

## Televisie aan en uit

1. Zet HDMI-CEC aan in het menu van de tv. Samsung noemt dat Anynet+, LG Simplink, Sony Bravia Sync en Philips EasyLink.
2. Geef de openingsuren in bij **Locaties**.
3. Probeer **Tv uit** en **Tv aan** op de pagina van de player. Luistert de tv niet, kies daar dan een andere manier van uitzetten.

Hangt er ook een decoder aan de tv, probeer dan vooraf bij **Planning** → **Volume en tv-ingang** of de tv overschakelt en terugkomt.

## Aanraakscherm

Sluit het scherm aan met HDMI voor het beeld en USB voor het aanraken. Er valt niets in te stellen. Geef in het dashboard bij een schermindeling aan wat er gebeurt **Bij aanraken**.

## Knoppen en sensoren

Een knop die via USB of bluetooth werkt als een toetsenbord, steek je gewoon in. Kies in het dashboard bij **Planning** → **Knoppen en sensoren** welke toets ze stuurt.

Een losse knop of sensor kan ook aan de pinnen van de Raspberry Pi:

1. Zet de Pi uit en haal de stroom eraf.
2. Sluit een knop aan tussen een pin en een GND-pin. Een sensor krijgt stroom van de Pi en geeft zijn signaal aan een pin. **Dat signaal mag hoogstens 3,3 V zijn.** Een signaal van 5 V maakt de Pi stuk.
3. Zet de Pi aan en geef de pinnen op, met hun GPIO-nummer:

```bash
sudo ./dsignos-player/install.sh --button 17 --sensor 23
sudo reboot
```

Kies uit GPIO 5, 6, 12, 13, 16, 17, 19, 20, 22, 23, 24 en 25. Deze opties vervangen altijd de vorige lijst: noem dus alle knoppen en sensoren. Met `--no-pins` zijn ze weer weg. Bij een gewone update hoef je niets op te geven.

## Schermen die gelijk lopen

Geef elk scherm een eigen player en zet ze in dezelfde schermgroep. Gebruik kabels in plaats van wifi. Kies in het dashboard bij **Players** → **Schermgroepen** hoe ze samen spelen. Meet voor een videomuur de breedte van het beeld zelf, zonder rand, en de afstand tussen twee beelden.

Loopt één scherm steeds voor of achter, kijk dan of de televisie het beeld nog bewerkt. Zet elke televisie op dezelfde stand, liefst "Game" of "PC".

## Bijwerken

Maak een nieuw pakket, kopieer het naar de Pi, pak het uit en voer `sudo ./dsignos-player/install.sh` uit. Adres, koppeling en inhoud blijven bewaard. Werk altijd eerst de server bij en dan de players. Een player van vóór versie 0.6 blijft werken, maar kent geen schermafdruk en volume, en meldt niet wat er speelt.

## Als het niet werkt

```bash
systemctl status dsignos-agent dsignos-renderer
journalctl -t dsignos-agent -t dsignos-renderer -n 100
```

| Wat je ziet | Wat je kunt doen |
| --- | --- |
| `Server: ... certificate` in de log | Voer het installatiescript opnieuw uit met `--ca` en het certificaat uit stap 2. |
| Geen code op het scherm | Kijk of de Pi het adres van de server bereikt: `curl -I <adres>`. |
| Zwart scherm | Kijk op de pagina van de player of de tv uit hoort te zijn volgens de openingsuren. Kijk anders in de log van `dsignos-renderer`. Steek HDMI in de poort naast de voeding en start opnieuw op. |
| Een code in de hoek terwijl de inhoud speelt | De toegang is ingetrokken. Geef de code in bij de player om opnieuw te koppelen. |

Helemaal opnieuw beginnen: `sudo systemctl stop dsignos-agent`, `sudo rm -r /var/lib/dsignos/state /var/lib/dsignos/cache` en `sudo systemctl start dsignos-agent`.
