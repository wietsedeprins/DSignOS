-- AlterTable
ALTER TABLE "playback_events" ADD COLUMN     "booking_id" UUID,
ADD COLUMN     "campaign_id" UUID,
ADD COLUMN     "creative_id" UUID,
ADD COLUMN     "location_id" UUID;

-- AlterTable
ALTER TABLE "playlist_items" ADD COLUMN     "placement_id" UUID,
ALTER COLUMN "media_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "playlist_versions" ADD COLUMN     "placement_ids" UUID[] DEFAULT ARRAY[]::UUID[];

-- CreateTable
CREATE TABLE "ad_placements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "orientation" TEXT NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_placements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "advertisers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "vat_number" TEXT,
    "contact_email" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "advertisers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_campaigns" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "advertiser_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "reference" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_creatives" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_creatives_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_bookings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "placement_id" UUID NOT NULL,
    "timezone" TEXT NOT NULL,
    "first_date" DATE NOT NULL,
    "last_date" DATE NOT NULL,
    "weekdays" INTEGER[],
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "max_plays" INTEGER,
    "max_plays_per_day" INTEGER,
    "shared_plays" INTEGER,
    "shared_screens" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_booking_targets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "player_id" UUID,
    "screen_group_id" UUID,

    CONSTRAINT "ad_booking_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_booking_screens" (
    "tenant_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "plays" INTEGER,
    "played" INTEGER NOT NULL DEFAULT 0,
    "since" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_booking_screens_pkey" PRIMARY KEY ("tenant_id","booking_id","player_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ad_placements_tenant_id_id_key" ON "ad_placements"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ad_placements_tenant_id_name_key" ON "ad_placements"("tenant_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "advertisers_tenant_id_id_key" ON "advertisers"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "advertisers_tenant_id_name_key" ON "advertisers"("tenant_id", "name");

-- CreateIndex
CREATE INDEX "ad_campaigns_tenant_id_advertiser_id_idx" ON "ad_campaigns"("tenant_id", "advertiser_id");

-- CreateIndex
CREATE UNIQUE INDEX "ad_campaigns_tenant_id_id_key" ON "ad_campaigns"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "ad_creatives_tenant_id_media_id_idx" ON "ad_creatives"("tenant_id", "media_id");

-- CreateIndex
CREATE UNIQUE INDEX "ad_creatives_tenant_id_id_key" ON "ad_creatives"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ad_creatives_tenant_id_campaign_id_media_id_key" ON "ad_creatives"("tenant_id", "campaign_id", "media_id");

-- CreateIndex
CREATE INDEX "ad_bookings_tenant_id_campaign_id_idx" ON "ad_bookings"("tenant_id", "campaign_id");

-- CreateIndex
CREATE INDEX "ad_bookings_tenant_id_placement_id_idx" ON "ad_bookings"("tenant_id", "placement_id");

-- CreateIndex
CREATE UNIQUE INDEX "ad_bookings_tenant_id_id_key" ON "ad_bookings"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "ad_booking_targets_tenant_id_player_id_idx" ON "ad_booking_targets"("tenant_id", "player_id");

-- CreateIndex
CREATE INDEX "ad_booking_targets_tenant_id_screen_group_id_idx" ON "ad_booking_targets"("tenant_id", "screen_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "ad_booking_targets_tenant_id_booking_id_player_id_key" ON "ad_booking_targets"("tenant_id", "booking_id", "player_id");

-- CreateIndex
CREATE UNIQUE INDEX "ad_booking_targets_tenant_id_booking_id_screen_group_id_key" ON "ad_booking_targets"("tenant_id", "booking_id", "screen_group_id");

-- CreateIndex
CREATE INDEX "ad_booking_screens_tenant_id_player_id_idx" ON "ad_booking_screens"("tenant_id", "player_id");

-- CreateIndex
CREATE INDEX "playback_events_tenant_id_booking_id_result_player_id_idx" ON "playback_events"("tenant_id", "booking_id", "result", "player_id");

-- CreateIndex
CREATE INDEX "playback_events_tenant_id_campaign_id_started_at_idx" ON "playback_events"("tenant_id", "campaign_id", "started_at");

-- CreateIndex
CREATE INDEX "playlist_items_tenant_id_placement_id_idx" ON "playlist_items"("tenant_id", "placement_id");

-- AddForeignKey
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_tenant_id_placement_id_fkey" FOREIGN KEY ("tenant_id", "placement_id") REFERENCES "ad_placements"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_creatives" ADD CONSTRAINT "ad_creatives_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_bookings" ADD CONSTRAINT "ad_bookings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_placements" ADD CONSTRAINT "ad_placements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advertisers" ADD CONSTRAINT "advertisers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_campaigns" ADD CONSTRAINT "ad_campaigns_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_campaigns" ADD CONSTRAINT "ad_campaigns_tenant_id_advertiser_id_fkey" FOREIGN KEY ("tenant_id", "advertiser_id") REFERENCES "advertisers"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_creatives" ADD CONSTRAINT "ad_creatives_tenant_id_campaign_id_fkey" FOREIGN KEY ("tenant_id", "campaign_id") REFERENCES "ad_campaigns"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_creatives" ADD CONSTRAINT "ad_creatives_tenant_id_media_id_fkey" FOREIGN KEY ("tenant_id", "media_id") REFERENCES "media_assets"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_bookings" ADD CONSTRAINT "ad_bookings_tenant_id_campaign_id_fkey" FOREIGN KEY ("tenant_id", "campaign_id") REFERENCES "ad_campaigns"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_bookings" ADD CONSTRAINT "ad_bookings_tenant_id_placement_id_fkey" FOREIGN KEY ("tenant_id", "placement_id") REFERENCES "ad_placements"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_booking_targets" ADD CONSTRAINT "ad_booking_targets_tenant_id_booking_id_fkey" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "ad_bookings"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_booking_targets" ADD CONSTRAINT "ad_booking_targets_tenant_id_player_id_fkey" FOREIGN KEY ("tenant_id", "player_id") REFERENCES "players"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_booking_targets" ADD CONSTRAINT "ad_booking_targets_tenant_id_screen_group_id_fkey" FOREIGN KEY ("tenant_id", "screen_group_id") REFERENCES "screen_groups"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_booking_screens" ADD CONSTRAINT "ad_booking_screens_tenant_id_booking_id_fkey" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "ad_bookings"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_booking_screens" ADD CONSTRAINT "ad_booking_screens_tenant_id_player_id_fkey" FOREIGN KEY ("tenant_id", "player_id") REFERENCES "players"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Allowed values. Prisma does not manage CHECK constraints, so change them only in a migration.
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_content_check" CHECK (num_nonnulls("media_id", "placement_id") = 1);
ALTER TABLE "ad_placements" ADD CONSTRAINT "ad_placements_orientation_check" CHECK ("orientation" IN ('landscape', 'portrait'));
ALTER TABLE "ad_placements" ADD CONSTRAINT "ad_placements_duration_ms_check" CHECK ("duration_ms" > 0);
ALTER TABLE "advertisers" ADD CONSTRAINT "advertisers_status_check" CHECK ("status" IN ('pending', 'approved', 'blocked'));
ALTER TABLE "ad_campaigns" ADD CONSTRAINT "ad_campaigns_status_check" CHECK ("status" IN ('draft', 'submitted', 'approved', 'rejected', 'paused'));
ALTER TABLE "ad_creatives" ADD CONSTRAINT "ad_creatives_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected'));
ALTER TABLE "ad_bookings" ADD CONSTRAINT "ad_bookings_dates_check" CHECK ("last_date" >= "first_date");
ALTER TABLE "ad_bookings" ADD CONSTRAINT "ad_bookings_weekdays_check" CHECK (cardinality("weekdays") > 0 AND "weekdays" <@ ARRAY[1, 2, 3, 4, 5, 6, 7]);
ALTER TABLE "ad_bookings" ADD CONSTRAINT "ad_bookings_times_check" CHECK ("start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "end_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE "ad_bookings" ADD CONSTRAINT "ad_bookings_plays_check" CHECK ("max_plays" > 0 AND "max_plays_per_day" > 0);
ALTER TABLE "ad_booking_targets" ADD CONSTRAINT "ad_booking_targets_one_check" CHECK (num_nonnulls("player_id", "screen_group_id") = 1);
ALTER TABLE "ad_booking_screens" ADD CONSTRAINT "ad_booking_screens_plays_check" CHECK ("played" >= 0 AND "plays" >= "played");
ALTER TABLE "playback_events" ADD CONSTRAINT "playback_events_ad_check" CHECK (num_nonnulls("booking_id", "campaign_id", "creative_id") IN (0, 3));
