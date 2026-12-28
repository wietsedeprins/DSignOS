# DSignOS — Advertentieplatform

## Doel
Derden kunnen advertentieruimte boeken op geselecteerde schermen of schermgroepen. Tenant-eigenaar behoudt controle over toegelaten adverteerders, categorieën, content en inkomstenverdeling.

## Datamodel
- Advertiser: bedrijf dat advertentieruimte koopt.
- Campaign: looptijd, budget, doelgroepen/locaties, status en pacing.
- Creative: beeld/video, duration, checksum, approval status.
- Placement: beschikbare advertentieruimte op scherm/layout.
- Booking: gereserveerde inventory per periode/screen group.
- Proof of play: geverifieerde afspeelgebeurtenis.
- Revenue share: afgesproken verdeling tussen platform, tenant en eventueel verhuurder.

## Targeting MVP
- Tenant / locatie / schermgroep.
- Datumrange en dagdelen.
- Schermformaat/orientatie.
- Contentcategorie en taal.
- Eventtype of locatiecategorie indien expliciet door tenant ingesteld.

Geen targeting op gevoelige persoonsgegevens, gezichtsherkenning of individuele bezoekers.

## Ad insertion
Gebruik een deterministische ad-slot in een playlist/layout. Een campaign scheduler bepaalt eligible creatives. Player ontvangt alle benodigde creatives in het manifest zodat offline playback mogelijk is.
Voor MVP: alleen vooraf geboekte campagnes. Geen real-time programmatic bidding.

## Pacing en caps
- Max plays per dag/scherm.
- Max plays per campaign.
- Start/einddatum.
- Frequency cap per scherm.
- Fallback content bij geen geldige creative.
- Campaign status: draft, submitted, approved, scheduled, active, paused, completed, rejected.

## Proof-of-play
Een play telt alleen als de renderer een creative daadwerkelijk startte en de ingestelde minimumduur of afgesproken completion-regel haalde. Log start/end, player, creative, campaign, manifest version, event id en playback result. Rapporteer plays, niet unieke kijkers of impressies zonder meetmethode.

## Moderatie
- Upload allowlist: JPG, PNG, WebP, MP4 (MVP).
- Limieten op bestandsgrootte, resolutie, duur en bitrate.
- Malware scan en transcode.
- Geen executable HTML, JS of onbekende embedded content.
- Tenant/platform approval voor externe adverteerders.
- Audit trail bij goedkeuring, afwijzing en wijziging.

## Commerciële uitbreidingen
- Advertiser self-service portal.
- Tarieven per scherm/periode/play.
- Contracten en e-signature.
- Facturatie, BTW, commissies en payout statements.
- Campaign export en bewijsrapport PDF/CSV.
