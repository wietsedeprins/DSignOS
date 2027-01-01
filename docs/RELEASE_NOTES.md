# Release notes

## 0.23: cijfers van je website

### Nieuw

- Onder **Platform** staat een pagina **Website** met de cijfers van je marketingwebsite. Alleen platformbeheerders zien die.
- Je ziet bezoeken, tijd op de pagina, wie meteen weer weg was, welke delen bekeken werden, kliks, herkomst, campagnes, uur en dag, toestel, browser en taal. Alles naast de periode ervoor.
- **De weg naar een demo** toont waar bezoekers afhaken, en welke website of campagne kliks voor een demo opleverde.
- De website vraagt of cookies mogen. Van wie ja zegt, zie je ook of die terugkomt, uit welk land die komt en welke weg die volgt. Wie nee zegt, telt alleen mee in de aantallen.
- De keuze van de periode bij de metingen van een player staat weer goed.

### Bijwerken

1. Werk bij zoals altijd. Er zijn drie migraties. De players hoeven niet mee.
2. De website zelf staat standaard uit. Zie [WEBSITE.md](WEBSITE.md).

### Bekende beperkingen

- Unieke bezoekers, landen en wegen gaan alleen over wie ja zegt tegen cookies. Het land komt uit de tijdzone van het toestel.
- Wat nieuw geteld wordt, begint bij nul.

## 0.22: duidelijke meldingen

### Nieuw

- Na elke wijziging verschijnt rechtsboven een **kaartje**, op een gsm onderaan. Groen betekent gelukt en verdwijnt na zes seconden. Rood betekent niet gelukt en blijft staan tot je het sluit of naar een andere pagina gaat.
- Je ziet het ook waar vroeger niets kwam, zoals na het verwijderen van een locatie of het opslaan van een product.
- Vergeet je iets in te vullen, dan kleurt dat deel rood. Met **Toon het veld** ga je er meteen naartoe.

### Bijwerken

Werk de server bij zoals altijd. Er is geen migratie, en de players hoeven niet mee.

### Bekende beperkingen

- Er staat één kaartje tegelijk. Een nieuwe melding vervangt de vorige.
- Bestanden uploaden houdt zijn eigen lijst met de voortgang per bestand.

## 0.21: functies per abonnement

### Nieuw

- Een **abonnement** bepaalt nu ook welke functies een klant krijgt en hoe vaak hij per maand iets aan de AI mag vragen. Je kiest dat bij **Facturatie**, onder **Abonnementen**.
- **Start, Zaak en Keten** staan daar klaar, met de prijzen zonder btw: 9, 15 en 12 euro per scherm per maand. Een klant krijgt pas een abonnement als jij het kiest.
- **Extra functies** voor één klant zet je aan bij zijn contract. Dat werkt meteen. Zo geef je bijvoorbeeld interactieve schermen, die in geen van de drie abonnementen zitten.
- Een klant ziet bij **Facturatie** wat zijn abonnement bevat. Bij een functie die er niet in zit, staat dat op de pagina.
- **Een scherm gaat nooit op zwart door een abonnement.** Wat een klant al gemaakt had, blijft spelen. Hij kan het bekijken en verwijderen, maar niet meer wijzigen of erbij maken. Een sleutel van een AI-assistent werkt wel meteen niet meer.

### Bijwerken

1. Werk bij zoals altijd. Er is één migratie. De players hoeven niet mee.
2. Abonnementen die je al had, krijgen alle functies en 200 AI-aanvragen. Niemand verliest dus iets. Had je al een abonnement met de naam Start, Zaak of Keten, dan blijft dat zoals het was.
3. Kijk je abonnementen na bij **Facturatie** en geef elke klant het juiste.

### Bekende beperkingen

- Een klant zonder abonnement kan alles gebruiken. Handig om te proberen, maar een proefperiode stopt niet vanzelf.
- Keten is bedoeld vanaf 10 schermen. DSignOS controleert dat aantal niet.
- De toeslag voor een interactief scherm voeg je zelf toe aan het contract, als verhuur. Eenmalige kosten, zoals de verkoop van een player, kunnen nog niet op een factuur.

## 0.20: opslaan en publiceren

### Nieuw

- **Apps**, zoals een tekst, het weer of een menukaart, hebben nu twee knoppen. **Opslaan** bewaart je werk, maar verandert niets op je schermen. **Publiceren** zet het op de schermen.
- **Producten, prijzen en acties** werken ook zo. Je bereidt alles rustig voor en publiceert het in één keer, bovenaan bij **Producten** of **Acties en happy hour**.
- **Uitverkocht** werkt nog altijd meteen, zonder te publiceren.
- Bij afspeellijsten en schermindelingen bestond dit al. De knop **Concept opslaan** heet daar nu ook **Opslaan**.
- Je ziet overal of er opgeslagen wijzigingen zijn die nog niet op je schermen staan.

### Bijwerken

1. Werk bij zoals altijd. Er is één migratie. De players hoeven niet mee.
2. Wat nu op je schermen staat, blijft staan: alles wat al opgeslagen was, telt als gepubliceerd.
3. Een AI-assistent die prijzen wijzigt, moet ze daarna publiceren. Hij krijgt daar zelf een opdracht voor.

### Bekende beperkingen

- Producten en acties publiceer je altijd samen, dus ook wat een collega intussen opgeslagen heeft.
- Een nieuwe app moet je eerst zelf publiceren, voor je de afspeellijst of schermindeling ermee publiceert. Bij een menukaart met een nieuwe categorie komen de producten nog daarvoor.
- Planningen, overnames en noodmeldingen gelden zodra je ze opslaat. Ook tags en de dagen en uren van een bestand gelden meteen.

## 0.19: openingsuren en televisie (sprint 12)

### Nieuw

- **Openingsuren** per locatie: de televisies gaan vanzelf aan en uit. Meerdere periodes per dag, uren na middernacht, de Belgische feestdagen en uitzonderingen zoals een vakantie. Dit werkt ook zonder internet. Een scherm kan ook eigen uren hebben, of altijd aan blijven.
- **Tv aan, Tv uit en Uren volgen** bij een player en bij een hele schermgroep. Dat geldt tot de zaak opent of sluit. Je ziet ook wat de tv zelf antwoordt.
- **Volume en tv-ingang** bij Planning: op vaste uren harder of zachter, of de tv laten overschakelen naar een ander toestel, zoals de decoder tijdens een match.
- **'s Nachts downloaden**: nieuwe foto's en video's komen alleen binnen op de uren die je kiest. En de players kunnen elke dag op een vast uur herstarten.
- **Wifi instellen met een telefoon**: heeft een player geen internet, dan toont het scherm twee QR-codes. Je kiest je wifi op je telefoon, zonder toetsenbord.
- Als een scherm uit staat, speelt er niets en telt er niets, ook geen reclame. De reclame wordt verdeeld over de uren dat het scherm aan is.

### Bijwerken van een oudere versie

1. Werk de server bij zoals altijd. Er is één migratie. Er zijn geen nieuwe instellingen, en zonder openingsuren verandert er niets.
2. Werk daarna de players bij met `install.sh` uit een nieuw pakket. Die zet drie kleine programma's erbij, voor de tv en de wifi. Oudere players spelen gewoon verder, maar blijven altijd aan.
3. Zet bij elke tv HDMI-CEC aan in het menu. Elk merk noemt dat anders, zoals Anynet+, Simplink of Bravia Sync.

### Bekende beperkingen

- **Nog niet getest met een echte Raspberry Pi 5 en een echte televisie.** Wel getest: alle regels, de opdrachten aan een nagebootste tv, het zwarte scherm in een echte browser en het beeld uitzetten zonder echt scherm. Probeer het eerst op één tv.
- Niet elke tv luistert goed naar HDMI-CEC, en vooral het overschakelen naar een andere ingang verschilt per merk. Gebruik voor een gewone monitor "Geen beeld meer sturen".
- Alleen de tien Belgische wettelijke feestdagen zijn bekend. Andere dagen geef je op als uitzondering.
- De kalender en "Komende 24 uur" tonen wat er gepland is, ook op uren dat de zaak dicht is.
- Een wifi waar je je op een webpagina moet aanmelden of een gebruikersnaam nodig hebt, werkt niet.
- Een eigen opstartlogo zit er nog niet in.

## 0.18: begeleide start voor nieuwe klanten

### Nieuw

- **Je eerste scherm**: een nieuwe eigenaar of beheerder wordt in vier stappen begeleid, van zijn zaak tot een scherm dat speelt. Stoppen mag; later gaat het verder waar het was.
- Een ontwerp kiezen, eigen tekst en een foto of video invullen, en meteen zien hoe het wordt. Langere tekst wordt vanzelf kleiner.
- Hulp bij het aansluiten van de player, en bij een scherm dat zwart blijft of geen code toont.
- De mail voor een nieuwe klant leidt na het inloggen meteen naar de eigen organisatie.

### Bijwerken van 0.17

Werk bij zoals altijd. Er is geen migratie en er zijn geen nieuwe instellingen. De players hoeven niet mee.

### Bekende beperkingen

- Een klant kan zich niet zelf inschrijven. Een platformbeheerder voegt hem toe.
- De player moet al geïnstalleerd zijn, met het adres van de server. Een staand scherm stelt de installateur in.
- Een ontwerp met een menukaart, agenda of meerdere foto's maak je onder **Schermindelingen**.

## 0.17: automatisch betalen en herinneringen

### Nieuw

- **Automatisch betalen**: een klant geeft bij Facturatie toestemming om facturen te innen. Die betaalt één keer 2 cent om de rekening te bevestigen, en daarna int Mollie elke nieuwe factuur. De klant en jij kunnen dit altijd stopzetten.
- **Facturen automatisch versturen**, vanaf een dag van de maand die jij kiest. Je zet dit zelf aan bij Facturatie, onder **Automatisch versturen**.
- **Drie herinneringen** voor wie te laat is, standaard 3, 10 en 20 dagen na de vervaldag, met een link om te betalen. Ook dit zet je zelf aan. Je kunt jezelf eerst een voorbeeld mailen.
- **Openstaand** toont alle onbetaalde facturen van alle maanden samen.
- Herinneringen pauzeren voor één klant, bijvoorbeeld tijdens een afbetaling.
- Wijzig je een contract, dan wordt het concept van deze maand meteen opnieuw geteld.

### Bijwerken van 0.16

1. Werk bij zoals altijd. Er is één migratie. Er zijn geen nieuwe instellingen in `.env`, en de players hoeven niet mee.
2. Er gaat na het bijwerken niets vanzelf weg. Facturen en herinneringen zet je apart aan.
3. Zet in Mollie **SEPA-domiciliëring** aan bij de betaalmethodes, en ook Bancontact of een andere methode voor de eerste betaling. Laat de herinneringen van Mollie zelf uit, anders krijgt een klant er twee.

### Bekende beperkingen

- Nog niet getest met een echte Mollie-account. Probeer het eerst met een testsleutel, zie [PILOT.md](PILOT.md), hoofdstuk 4.
- DSignOS rekent geen interest of kosten aan, en schort niemand vanzelf op.
- Lukt innen niet, dan betaalt de klant die factuur zelf. De volgende worden pas weer geïnd als die betaald is.
- Er wordt geen rekening gehouden met feestdagen.

## 0.16: nieuwe indeling van het dashboard

### Nieuw

- **Vast menu links**, met alle onderdelen in groepen: Schermen, Inhoud en Beheer. Schermgroepen en Meldingen staan er nu ook in. Op een gsm open je het met de knop Menu.
- **Overzicht** is de eerste pagina van een klant: hoeveel schermen online zijn, wat elk scherm toont, wat aandacht vraagt en wat vandaag gepland is.
- **Zoeken** bovenaan: vind een scherm, bestand of product op naam.
- **Planning** toont de dag van 7 tot 23 uur, en meer als er vroeger of later iets speelt. Kleuren houden de planningen uit elkaar, en een lijn toont hoe laat het is.
- Heb je meerdere organisaties, dan wissel je bovenaan in het menu.
- Alle pagina's hebben dezelfde nieuwe stijl, licht en donker.

### Bijwerken van 0.15

1. Werk bij zoals altijd. Er is geen migratie en er zijn geen nieuwe instellingen. De players hoeven niet mee.
2. De gegevens van je organisatie staan nu onder **Gegevens**, onderaan in het menu. Medewerkers starten daar ook supportmodus.

### Bekende beperkingen

- Het beeld naast een scherm toont de inhoud zoals ze nu in het dashboard staat, ook als je die nog niet gepubliceerd hebt. Het is geen foto van het scherm. Die vraag je op de pagina van de player.
- Zoeken toont hoogstens 50 bestanden.

## 0.15: hulp van AI (sprint 18)

### Nieuw

- **Beschrijf je scherm** bij een nieuwe schermindeling: de AI maakt een voorstel in je huisstijl. Je bekijkt het eerst, en bewaart het alleen als het goed is.
- **Hulp bij teksten**: verbeteren, inkorten of vertalen naar het Nederlands, Frans, Duits, Engels, Spaans of Italiaans. Je kunt ook alle teksten van een schermindeling in één keer vertalen. Staan er na afloop andere cijfers in, dan waarschuwt het dashboard.
- **Schermen bedienen via je eigen AI-assistent**: maak bij Koppelingen een sleutel, en vraag je assistent om iets te tonen, iets in te plannen of een product op uitverkocht te zetten. Je kiest per sleutel of de assistent alleen mag kijken of ook bedienen.
- **AI-verbruik** bij Facturatie, voor de platformbeheerder: hoeveel elke klant vroeg.

### Bijwerken van 0.14

1. Werk bij zoals altijd. Er is één migratie. De players hoeven niet mee.
2. Wil je de hulp bij ontwerpen en teksten, maak dan een sleutel aan op [platform.claude.com](https://platform.claude.com) en zet die als `ANTHROPIC_API_KEY` in `.env`. Dit kost geld per gebruik, dus stel daar ook een uitgavenlimiet in. Zonder sleutel zie je er niets van, en werkt al de rest. Een assistent koppelen kan ook zonder deze sleutel.
3. Elke klant kan 200 keer per maand iets vragen. Pas dat aan met `AI_MONTHLY_REQUESTS`.
4. Neem Anthropic op in je verwerkersovereenkomst en privacyverklaring voor je dit aan klanten geeft. Het bewaart aanvragen 30 dagen.

### Bekende beperkingen

- Nog niet getest met een echte sleutel van Anthropic, en niet met een echte assistent zoals Claude. Wel getest: alles eromheen, met nagebootste antwoorden en met de officiële testsoftware voor assistenten.
- De AI kan zich vergissen. Kijk prijzen, uren en vertalingen altijd na. Ze kiest geen foto's en schrijft geen allergenen.
- Een assistent moet een vaste sleutel in een header kunnen sturen. Assistenten die alleen met een aanmeldscherm (OAuth) werken, kunnen nog niet koppelen.
- Een assistent op internet bereikt je server alleen op een openbaar https-adres, en dus niet op een adres in je eigen netwerk.
- Een assistent kan geen noodbericht tonen, geen inhoud maken of verwijderen, en niet bij leden, reclame of facturen.

## 0.14: aanraken en samenspelen (sprint 17)

### Nieuw

- **Aanraken**: laat elk deel van een schermindeling iets openen, een stap teruggaan of naar het begin gaan. Zo maak je een kiosk voor een toonzaal of beurs. Raakt niemand het scherm nog aan, dan volgt het vanzelf weer de planning.
- **Catalogus om aan te raken** als app: bezoekers bladeren door je producten, met foto's en prijzen. Elk product kan nu een foto hebben.
- **Fotoalbum of brochure** als app: afbeeldingen of de bladzijden van een pdf om door te bladeren.
- **Knoppen en sensoren** bij Planning: toon iets als iemand op een knop drukt of een sensor iets merkt.
- **Samen spelen** bij Schermgroepen: laat schermen gelijk lopen, of maak er een videomuur van tot 8 bij 8 schermen.

### Bijwerken van 0.13

1. Werk bij zoals altijd. Er is één migratie. Er zijn geen nieuwe instellingen.
2. **Werk ook de players bij, naar 0.14.** Oudere players tonen alles, maar reageren niet op aanraken, knoppen of sensoren, lopen niet gelijk en slaan de twee nieuwe apps over.
3. Hangt er een knop of sensor aan de pinnen van de Raspberry Pi, geef die dan op bij het installatiescript. Zie [PLAYER_INSTALLATIE.md](PLAYER_INSTALLATIE.md#knoppen-en-sensoren).

### Bekende beperkingen

- Nog niet op een echte Raspberry Pi getest: het aanraakscherm, de pinnen, en hoe precies schermen gelijk lopen. In de test liepen twee players op één computer binnen enkele milliseconden gelijk. Test een videomuur eerst in je eigen zaak voor je er een verkoopt.
- Schermen die gelijk lopen, tonen geen reclame en spelen niet in een willekeurige volgorde. Webpagina's, livestreams en camerabeelden lopen niet precies gelijk.
- Zonder internet lopen schermen langzaam uit elkaar. Komt de verbinding terug, dan herstelt dat vanzelf.
- Een videomuur vergroot het beeld en reageert niet op aanraken of knoppen. Alle schermen hebben dezelfde grootte en stand.
- Een webpagina kun je niet aanraken. Bestellen of betalen op het scherm kan niet.
- DSignOS telt niet hoeveel mensen een scherm aanraken.

## 0.13: webpagina's, livebeeld en muziek (sprint 15)

### Nieuw

- **Webpagina** als app: je eigen website, een online presentatie of een kaart. Met zoom, een stuk bovenaan overslaan en vanzelf opnieuw laden. De code om iets in te sluiten mag je ook plakken.
- **Livestream** via een HLS-adres (`.m3u8`).
- **Camera of decoder** in een USB-poort van de player.
- **Radio** en **eigen muziek** op de achtergrond van een afspeellijst of schermindeling. Eigen muziek speelt ook zonder internet.
- Muziek uploaden bij Media: mp3, m4a, aac, wav, flac en ogg, tot 200 MB en vier uur. Alle nummers klinken even luid.
- Het dashboard zegt het als een webpagina, stream of radio niet op een scherm kan werken.
- Hersteld: het grote voorbeeld bij een app was sinds 0.12 niet te zien.

### Bijwerken van 0.12

1. Werk bij zoals altijd. Er is één migratie. Er zijn geen nieuwe instellingen.
2. **Werk ook de players bij, naar 0.13.** Oudere players slaan de nieuwe apps over en spelen geen achtergrondmuziek. Het installatiescript zet er ook regels bij voor de browser van de player.

### Bekende beperkingen

- Adressen beginnen met `https` en staan op het openbare internet. Een RTSP-camera of een pagina in je eigen netwerk werkt niet.
- Sommige websites en streams laten niet toe dat ze ergens anders getoond worden. Een scherm kan niet aanmelden op een website. YouTube wordt geweigerd: de voorwaarden verbieden vertonen in het openbaar.
- Webpagina's, streams en radio vragen internet. Zonder verbinding slaat een afspeellijst ze over, en blijft een zone leeg.
- Het geluid van een webpagina zelf kan DSignOS niet uitzetten.
- Beeld met kopieerbeveiliging, zoals van veel tv-decoders, blijft zwart.
- Webpagina's en camerabeeld staan niet in een schermafdruk. Er staat een vak met een naam in de plaats.
- Voor muziek en televisie in je zaak heb je in België meestal een licentie van Unisono nodig.
- Nog niet op een echte Raspberry Pi getest: camera's, decoders, geluid via HDMI, en een webpagina of stream die dagen blijft staan.

## 0.12: zelf ontwerpen (sprint 13)

### Nieuw

- Tekst en vormen in een schermindeling, en andere formaten: vierkant, stroken, twee schermen naast elkaar of een eigen maat.
- Twaalf sjablonen voor horeca, winkels en evenementen, in je eigen kleuren. Een schermindeling kun je zelf als sjabloon bewaren.
- **Huisstijl**: logo, tot acht kleuren en twee lettertypes. Kies uit acht lettertypes of voeg je eigen lettertypes toe.
- Delen van een ontwerp vastzetten. Collega's passen dan enkel de tekst of het beeld aan, of niets.
- Gratis foto's zoeken bij Pexels.
- PDF, Word, Excel en PowerPoint op het scherm. Elke pagina wordt een afbeelding, samen in een map.
- Mappen voor media, naast tags.
- Video's en afbeeldingen die een scherm niet kan tonen, worden vanzelf omgezet. Denk aan MOV, 4K, HEVC, GIF en SVG.
- Zes kant-en-klare noodmeldingen, zoals ontruiming en noodweer.

### Bijwerken van 0.11

1. Werk bij zoals altijd. Er komt een container bij, `documents`, die Word, Excel en PowerPoint leest. Reken op extra schijfruimte voor de image en tot 1 GB geheugen terwijl ze werkt. Wil je dat niet, zet dan `DOCKER_DOCUMENT_CONVERTER_URL=` in `.env`; PDF blijft werken.
2. Vraag voor het zoeken naar foto's een gratis sleutel aan op [pexels.com/api](https://www.pexels.com/api/) en zet die als `PEXELS_API_KEY` in `.env`. Zonder sleutel werkt al de rest.
3. **Werk ook de players bij, naar 0.12.** Oudere players laten tekst en vormen weg en tonen de rest van een schermindeling.

### Bekende beperkingen

- HEIC-foto's van een iPhone kan DSignOS niet lezen. Bewaar ze als JPEG.
- Een document telt hoogstens 50 pagina's en 50 MB. Zonder het juiste lettertype kan een pagina er iets anders uitzien dan in Office. Een document met een wachtwoord werkt niet.
- Een lange video omzetten kan langer duren dan de video zelf. Er wordt één bestand tegelijk omgezet. HDR-video's kunnen wat flets worden, en het originele bestand wordt niet bewaard.
- Het formaat van een schermindeling ligt vast zodra je ze maakt.
- Een andere huisstijl verandert bestaande ontwerpen niet. Apps gebruiken je eigen lettertypes niet.
- Wie een vastgezet deel niet mag wijzigen, kan er wel nog iets overheen zetten.
- De noodmeldingen zijn voorbeelden. Ze vervangen geen brandalarm of noodplan.
- Alle klanten op een server delen 200 zoekopdrachten naar foto's per uur. Pexels is nog niet met een echte sleutel getest.
- Ontwerpen met veel delen en eigen lettertypes zijn nog niet op een echte Raspberry Pi getest.

## 0.11: slimmer afspelen (sprint 11)

### Nieuw

- Dagen, uren, een eerste en een laatste dag voor elk item in een afspeellijst, en voor een bestand zelf. Een bestand dat voorbij is, verdwijnt vanzelf van elk scherm.
- Afspeellijsten en schermindelingen als item in een afspeellijst. Publiceer je de binnenste opnieuw, dan verandert ze overal.
- Vullen op tag: elk bestand met die tag speelt mee, ook als je het later toevoegt.
- Tags voor schermen. Zo speelt een item alleen op bijvoorbeeld de schermen aan het raam.
- Een andere volgorde bij elke ronde, en overgangen: vervagen of schuiven.
- **Schermen overnemen**: toon meteen iets anders, voor een kwartier tot een dag of tot iemand het stopt.
- Planningen die elke maand (de 15e, de tweede dinsdag, de laatste vrijdag) of elk jaar terugkomen.

### Bijwerken van 0.10

1. Werk bij zoals altijd. Er zijn geen nieuwe instellingen.
2. **Werk ook de players bij, naar 0.11.** Oudere players slaan de nieuwe soorten items over, en ook alles met voorwaarden. Overnemen en de nieuwe herhalingen werken wel al.

### Bekende beperkingen

- Een afspeellijst in een afspeellijst speelt altijd helemaal. "Telkens twee items" kan niet.
- Past er op een moment niets in een afspeellijst, dan is het scherm zwart. Het dashboard waarschuwt als elk item voorwaarden heeft.
- Een schermindeling kan niet in een afspeellijst die zelf in een zone staat.
- Hoogstens 10 tags per afspeellijst en 200 bestanden per tag.
- Een scherm zonder internet kent maandelijkse en jaarlijkse planningen ongeveer 14 maanden vooruit.
- Geboekte reclame volgt de uren van de boeking, niet die van het bestand.
- Overgangen en schermindelingen met meer dan één video zijn nog niet op een echte Raspberry Pi getest.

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
