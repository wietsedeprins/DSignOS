-- Limits per item, playlists and layouts and tags in a playlist, transitions, takeovers, and repeating
-- every month or year. Everything has a default, so what exists keeps working as it did.
-- AlterTable
ALTER TABLE "media_assets" ADD COLUMN     "shown_when" JSONB;

-- AlterTable
ALTER TABLE "players" ADD COLUMN     "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "playlist_items" ADD COLUMN     "child_playlist_id" UUID,
ADD COLUMN     "layout_id" UUID,
ADD COLUMN     "screen_tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "shown_when" JSONB,
ADD COLUMN     "tag" TEXT;

-- AlterTable
ALTER TABLE "playlist_versions" ADD COLUMN     "layout_ids" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN     "playlist_ids" UUID[] DEFAULT ARRAY[]::UUID[];

-- AlterTable
ALTER TABLE "playlists" ADD COLUMN     "shuffle" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "transition" TEXT NOT NULL DEFAULT 'none';

-- AlterTable
ALTER TABLE "schedules" ADD COLUMN     "repeat_rule" TEXT;

-- CreateIndex
CREATE INDEX "playlist_items_tenant_id_child_playlist_id_idx" ON "playlist_items"("tenant_id", "child_playlist_id");

-- CreateIndex
CREATE INDEX "playlist_items_tenant_id_layout_id_idx" ON "playlist_items"("tenant_id", "layout_id");

-- AddForeignKey
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_tenant_id_child_playlist_id_fkey" FOREIGN KEY ("tenant_id", "child_playlist_id") REFERENCES "playlists"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_tenant_id_layout_id_fkey" FOREIGN KEY ("tenant_id", "layout_id") REFERENCES "layouts"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Allowed values. Prisma does not manage CHECK constraints, so change them only in a migration.
ALTER TABLE "playlists" ADD CONSTRAINT "playlists_transition_check" CHECK ("transition" IN ('none', 'fade', 'slide'));
ALTER TABLE "playlist_items" DROP CONSTRAINT "playlist_items_content_check";
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_content_check" CHECK (num_nonnulls("media_id", "placement_id", "app_id", "child_playlist_id", "layout_id", "tag") = 1);
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_not_itself_check" CHECK ("child_playlist_id" <> "playlist_id");
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_shown_when_check" CHECK (jsonb_typeof("shown_when") = 'object');
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_shown_when_check" CHECK (jsonb_typeof("shown_when") = 'object');
ALTER TABLE "schedules" DROP CONSTRAINT "schedules_level_check";
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_level_check" CHECK ("level" IN ('emergency', 'takeover', 'scheduled'));
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_repeat_rule_check" CHECK ("repeat_rule" IN ('monthly_date', 'monthly_weekday', 'monthly_last_weekday', 'yearly'));
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_one_repeat_check" CHECK ("repeat_rule" IS NULL OR cardinality("weekdays") = 0);
ALTER TABLE "schedules" DROP CONSTRAINT "schedules_recurrence_check";
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_recurrence_check" CHECK (cardinality("weekdays") > 0 OR "repeat_rule" IS NOT NULL OR "repeat_until" IS NULL);
ALTER TABLE "schedules" DROP CONSTRAINT "schedules_recurring_end_check";
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_recurring_end_check" CHECK ((cardinality("weekdays") = 0 AND "repeat_rule" IS NULL) OR "ends_at" IS NOT NULL);
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_takeover_check" CHECK ("level" <> 'takeover' OR (cardinality("weekdays") = 0 AND "repeat_rule" IS NULL));
