-- CreateTable
CREATE TABLE "playlists" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "published_id" UUID,
    "has_changes" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "playlists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "playlist_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "playlist_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "duration_ms" INTEGER,

    CONSTRAINT "playlist_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "playlist_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "playlist_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "media_ids" UUID[],
    "published_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "playlist_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "layouts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "orientation" TEXT NOT NULL,
    "background" TEXT NOT NULL DEFAULT '#000000',
    "published_id" UUID,
    "has_changes" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "layouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "layout_zones" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "layout_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "x" INTEGER NOT NULL,
    "y" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "fit" TEXT NOT NULL,
    "media_id" UUID,
    "playlist_id" UUID,
    "app" TEXT,

    CONSTRAINT "layout_zones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "layout_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "layout_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "media_ids" UUID[],
    "playlist_ids" UUID[],
    "published_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "layout_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "level" TEXT NOT NULL DEFAULT 'scheduled',
    "priority" INTEGER NOT NULL DEFAULT 2,
    "playlist_id" UUID,
    "layout_id" UUID,
    "timezone" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3),
    "weekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "repeat_until" DATE,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_targets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "player_id" UUID,
    "screen_group_id" UUID,

    CONSTRAINT "schedule_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "default_contents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "player_id" UUID,
    "screen_group_id" UUID,
    "playlist_id" UUID,
    "layout_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "default_contents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "playlists_tenant_id_published_id_idx" ON "playlists"("tenant_id", "published_id");

-- CreateIndex
CREATE UNIQUE INDEX "playlists_tenant_id_id_key" ON "playlists"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "playlist_items_tenant_id_media_id_idx" ON "playlist_items"("tenant_id", "media_id");

-- CreateIndex
CREATE UNIQUE INDEX "playlist_items_tenant_id_playlist_id_position_key" ON "playlist_items"("tenant_id", "playlist_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "playlist_versions_tenant_id_id_key" ON "playlist_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "playlist_versions_tenant_id_playlist_id_version_key" ON "playlist_versions"("tenant_id", "playlist_id", "version");

-- CreateIndex
CREATE INDEX "layouts_tenant_id_published_id_idx" ON "layouts"("tenant_id", "published_id");

-- CreateIndex
CREATE UNIQUE INDEX "layouts_tenant_id_id_key" ON "layouts"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "layout_zones_tenant_id_media_id_idx" ON "layout_zones"("tenant_id", "media_id");

-- CreateIndex
CREATE INDEX "layout_zones_tenant_id_playlist_id_idx" ON "layout_zones"("tenant_id", "playlist_id");

-- CreateIndex
CREATE UNIQUE INDEX "layout_zones_tenant_id_layout_id_position_key" ON "layout_zones"("tenant_id", "layout_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "layout_versions_tenant_id_id_key" ON "layout_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "layout_versions_tenant_id_layout_id_version_key" ON "layout_versions"("tenant_id", "layout_id", "version");

-- CreateIndex
CREATE INDEX "schedules_tenant_id_playlist_id_idx" ON "schedules"("tenant_id", "playlist_id");

-- CreateIndex
CREATE INDEX "schedules_tenant_id_layout_id_idx" ON "schedules"("tenant_id", "layout_id");

-- CreateIndex
CREATE UNIQUE INDEX "schedules_tenant_id_id_key" ON "schedules"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "schedule_targets_tenant_id_player_id_idx" ON "schedule_targets"("tenant_id", "player_id");

-- CreateIndex
CREATE INDEX "schedule_targets_tenant_id_screen_group_id_idx" ON "schedule_targets"("tenant_id", "screen_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "schedule_targets_tenant_id_schedule_id_player_id_key" ON "schedule_targets"("tenant_id", "schedule_id", "player_id");

-- CreateIndex
CREATE UNIQUE INDEX "schedule_targets_tenant_id_schedule_id_screen_group_id_key" ON "schedule_targets"("tenant_id", "schedule_id", "screen_group_id");

-- CreateIndex
CREATE INDEX "default_contents_tenant_id_screen_group_id_idx" ON "default_contents"("tenant_id", "screen_group_id");

-- CreateIndex
CREATE INDEX "default_contents_tenant_id_playlist_id_idx" ON "default_contents"("tenant_id", "playlist_id");

-- CreateIndex
CREATE INDEX "default_contents_tenant_id_layout_id_idx" ON "default_contents"("tenant_id", "layout_id");

-- CreateIndex
CREATE UNIQUE INDEX "default_contents_tenant_id_player_id_screen_group_id_key" ON "default_contents"("tenant_id", "player_id", "screen_group_id") NULLS NOT DISTINCT;

-- AddForeignKey
ALTER TABLE "playlists" ADD CONSTRAINT "playlists_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playlists" ADD CONSTRAINT "playlists_tenant_id_published_id_fkey" FOREIGN KEY ("tenant_id", "published_id") REFERENCES "playlist_versions"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_tenant_id_playlist_id_fkey" FOREIGN KEY ("tenant_id", "playlist_id") REFERENCES "playlists"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_tenant_id_media_id_fkey" FOREIGN KEY ("tenant_id", "media_id") REFERENCES "media_assets"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playlist_versions" ADD CONSTRAINT "playlist_versions_tenant_id_playlist_id_fkey" FOREIGN KEY ("tenant_id", "playlist_id") REFERENCES "playlists"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layouts" ADD CONSTRAINT "layouts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layouts" ADD CONSTRAINT "layouts_tenant_id_published_id_fkey" FOREIGN KEY ("tenant_id", "published_id") REFERENCES "layout_versions"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_tenant_id_layout_id_fkey" FOREIGN KEY ("tenant_id", "layout_id") REFERENCES "layouts"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_tenant_id_media_id_fkey" FOREIGN KEY ("tenant_id", "media_id") REFERENCES "media_assets"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_tenant_id_playlist_id_fkey" FOREIGN KEY ("tenant_id", "playlist_id") REFERENCES "playlists"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layout_versions" ADD CONSTRAINT "layout_versions_tenant_id_layout_id_fkey" FOREIGN KEY ("tenant_id", "layout_id") REFERENCES "layouts"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_tenant_id_playlist_id_fkey" FOREIGN KEY ("tenant_id", "playlist_id") REFERENCES "playlists"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_tenant_id_layout_id_fkey" FOREIGN KEY ("tenant_id", "layout_id") REFERENCES "layouts"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_targets" ADD CONSTRAINT "schedule_targets_tenant_id_schedule_id_fkey" FOREIGN KEY ("tenant_id", "schedule_id") REFERENCES "schedules"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_targets" ADD CONSTRAINT "schedule_targets_tenant_id_player_id_fkey" FOREIGN KEY ("tenant_id", "player_id") REFERENCES "players"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_targets" ADD CONSTRAINT "schedule_targets_tenant_id_screen_group_id_fkey" FOREIGN KEY ("tenant_id", "screen_group_id") REFERENCES "screen_groups"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "default_contents" ADD CONSTRAINT "default_contents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "default_contents" ADD CONSTRAINT "default_contents_tenant_id_player_id_fkey" FOREIGN KEY ("tenant_id", "player_id") REFERENCES "players"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "default_contents" ADD CONSTRAINT "default_contents_tenant_id_screen_group_id_fkey" FOREIGN KEY ("tenant_id", "screen_group_id") REFERENCES "screen_groups"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "default_contents" ADD CONSTRAINT "default_contents_tenant_id_playlist_id_fkey" FOREIGN KEY ("tenant_id", "playlist_id") REFERENCES "playlists"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "default_contents" ADD CONSTRAINT "default_contents_tenant_id_layout_id_fkey" FOREIGN KEY ("tenant_id", "layout_id") REFERENCES "layouts"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- Allowed values. Prisma does not manage CHECK constraints, so change them only in a migration.
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_duration_ms_check" CHECK ("duration_ms" > 0);
ALTER TABLE "layouts" ADD CONSTRAINT "layouts_orientation_check" CHECK ("orientation" IN ('landscape', 'portrait'));
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_place_check" CHECK ("x" >= 0 AND "y" >= 0 AND "width" > 0 AND "height" > 0);
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_fit_check" CHECK ("fit" IN ('contain', 'cover'));
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_app_check" CHECK ("app" IN ('clock'));
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_content_check" CHECK (num_nonnulls("media_id", "playlist_id", "app") <= 1);
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_level_check" CHECK ("level" IN ('emergency', 'scheduled'));
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_priority_check" CHECK ("priority" BETWEEN 1 AND 3);
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_content_check" CHECK (num_nonnulls("playlist_id", "layout_id") = 1);
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_ends_at_check" CHECK ("ends_at" > "starts_at");
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_weekdays_check" CHECK ("weekdays" <@ ARRAY[1, 2, 3, 4, 5, 6, 7]);
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_recurrence_check" CHECK (cardinality("weekdays") > 0 OR "repeat_until" IS NULL);
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_recurring_end_check" CHECK (cardinality("weekdays") = 0 OR "ends_at" IS NOT NULL);
ALTER TABLE "schedule_targets" ADD CONSTRAINT "schedule_targets_one_check" CHECK (num_nonnulls("player_id", "screen_group_id") = 1);
ALTER TABLE "default_contents" ADD CONSTRAINT "default_contents_scope_check" CHECK (num_nonnulls("player_id", "screen_group_id") <= 1);
ALTER TABLE "default_contents" ADD CONSTRAINT "default_contents_content_check" CHECK (num_nonnulls("playlist_id", "layout_id") = 1);

-- A published version never changes. It can only disappear together with its playlist or layout.
CREATE FUNCTION "refuse_published_version_change"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent_exists BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- When the parent is deleted, it is already gone by the time that its versions follow.
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE id = $1)', TG_ARGV[0])
      INTO parent_exists USING (to_jsonb(OLD) ->> TG_ARGV[1])::uuid;
    IF NOT parent_exists THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION '% is immutable', TG_TABLE_NAME;
END;
$$;
CREATE TRIGGER "playlist_versions_immutable" BEFORE UPDATE OR DELETE ON "playlist_versions"
  FOR EACH ROW EXECUTE FUNCTION "refuse_published_version_change"('playlists', 'playlist_id');
CREATE TRIGGER "layout_versions_immutable" BEFORE UPDATE OR DELETE ON "layout_versions"
  FOR EACH ROW EXECUTE FUNCTION "refuse_published_version_change"('layouts', 'layout_id');
CREATE TRIGGER "playlist_versions_no_truncate" BEFORE TRUNCATE ON "playlist_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "refuse_published_version_change"();
CREATE TRIGGER "layout_versions_no_truncate" BEFORE TRUNCATE ON "layout_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "refuse_published_version_change"();
