# Sprint 07 — Third-party advertising & proof-of-play

## Doel
Verkoop en lever vooraf geboekte advertentiecampagnes.

## Taken
- Advertiser, Campaign, Creative, Booking, Placement/slot and Proof-of-Play domain.
- Advertiser onboarding and approval workflow.
- Creative upload validation and moderation.
- Inventory selection by tenant/location/group/player, orientation and daypart.
- Campaign scheduling, play caps, pacing and fallback.
- Player manifest includes eligible approved ads and schedule.
- Renderer logs actual start/end/result; offline queue and deduplication.
- Reporting by campaign, creative, screen, location and period.
- Export CSV initially; PDF later.
- Revenue share model configurable per contract but no automatic payouts in MVP.
- Ensure reporting labels verified plays, not audience impressions.

## Acceptatie
- Unapproved creative never plays.
- Campaign only plays within booking window and eligible inventory.
- Proof-of-play events deduplicate.
- Tenant cannot view another tenant's advertisers/campaigns.
