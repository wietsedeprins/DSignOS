-- Touch: what a part of a layout does, photos for a catalogue, buttons and sensors. And screens of a
-- group that play in sync, also as a wall.
-- AlterTable
ALTER TABLE "screen_groups" ADD COLUMN     "sync_mode" TEXT NOT NULL DEFAULT 'off',
ADD COLUMN     "wall_columns" INTEGER,
ADD COLUMN     "wall_gap_mm" INTEGER,
ADD COLUMN     "wall_picture_mm" INTEGER,
ADD COLUMN     "wall_rows" INTEGER;

-- AlterTable
ALTER TABLE "players" ADD COLUMN     "wall_column" INTEGER,
ADD COLUMN     "wall_row" INTEGER;

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "photo_id" UUID;

-- AlterTable
ALTER TABLE "layouts" ADD COLUMN     "idle_seconds" INTEGER NOT NULL DEFAULT 60;

-- AlterTable
ALTER TABLE "layout_zones" ADD COLUMN     "action" TEXT,
ADD COLUMN     "action_layout_id" UUID,
ADD COLUMN     "action_playlist_id" UUID;

-- AlterTable
ALTER TABLE "layout_versions" ADD COLUMN     "linked_ids" UUID[] DEFAULT ARRAY[]::UUID[];

-- CreateTable
CREATE TABLE "triggers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "playlist_id" UUID,
    "layout_id" UUID,
    "seconds" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "triggers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trigger_targets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "trigger_id" UUID NOT NULL,
    "player_id" UUID,
    "screen_group_id" UUID,

    CONSTRAINT "trigger_targets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "triggers_tenant_id_playlist_id_idx" ON "triggers"("tenant_id", "playlist_id");

-- CreateIndex
CREATE INDEX "triggers_tenant_id_layout_id_idx" ON "triggers"("tenant_id", "layout_id");

-- CreateIndex
CREATE UNIQUE INDEX "triggers_tenant_id_id_key" ON "triggers"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "trigger_targets_tenant_id_player_id_idx" ON "trigger_targets"("tenant_id", "player_id");

-- CreateIndex
CREATE INDEX "trigger_targets_tenant_id_screen_group_id_idx" ON "trigger_targets"("tenant_id", "screen_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "trigger_targets_tenant_id_trigger_id_player_id_key" ON "trigger_targets"("tenant_id", "trigger_id", "player_id");

-- CreateIndex
CREATE UNIQUE INDEX "trigger_targets_tenant_id_trigger_id_screen_group_id_key" ON "trigger_targets"("tenant_id", "trigger_id", "screen_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "players_tenant_id_screen_group_id_wall_column_wall_row_key" ON "players"("tenant_id", "screen_group_id", "wall_column", "wall_row");

-- CreateIndex
CREATE INDEX "products_tenant_id_photo_id_idx" ON "products"("tenant_id", "photo_id");

-- CreateIndex
CREATE INDEX "layout_zones_tenant_id_action_playlist_id_idx" ON "layout_zones"("tenant_id", "action_playlist_id");

-- CreateIndex
CREATE INDEX "layout_zones_tenant_id_action_layout_id_idx" ON "layout_zones"("tenant_id", "action_layout_id");

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_id_photo_id_fkey" FOREIGN KEY ("tenant_id", "photo_id") REFERENCES "media_assets"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_tenant_id_action_playlist_id_fkey" FOREIGN KEY ("tenant_id", "action_playlist_id") REFERENCES "playlists"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_tenant_id_action_layout_id_fkey" FOREIGN KEY ("tenant_id", "action_layout_id") REFERENCES "layouts"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "triggers" ADD CONSTRAINT "triggers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "triggers" ADD CONSTRAINT "triggers_tenant_id_playlist_id_fkey" FOREIGN KEY ("tenant_id", "playlist_id") REFERENCES "playlists"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "triggers" ADD CONSTRAINT "triggers_tenant_id_layout_id_fkey" FOREIGN KEY ("tenant_id", "layout_id") REFERENCES "layouts"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trigger_targets" ADD CONSTRAINT "trigger_targets_tenant_id_trigger_id_fkey" FOREIGN KEY ("tenant_id", "trigger_id") REFERENCES "triggers"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trigger_targets" ADD CONSTRAINT "trigger_targets_tenant_id_player_id_fkey" FOREIGN KEY ("tenant_id", "player_id") REFERENCES "players"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trigger_targets" ADD CONSTRAINT "trigger_targets_tenant_id_screen_group_id_fkey" FOREIGN KEY ("tenant_id", "screen_group_id") REFERENCES "screen_groups"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Allowed values. Prisma does not manage CHECK constraints, so change them only in a migration.
ALTER TABLE "apps" DROP CONSTRAINT "apps_type_check";
ALTER TABLE "apps" ADD CONSTRAINT "apps_type_check" CHECK ("type" IN ('clock', 'countdown', 'text', 'ticker', 'qr', 'wifi', 'weather', 'agenda', 'menu', 'catalog', 'album', 'webpage', 'stream', 'camera', 'radio', 'music'));
ALTER TABLE "layouts" ADD CONSTRAINT "layouts_idle_check" CHECK ("idle_seconds" BETWEEN 5 AND 3600);
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_action_check" CHECK ("action" IN ('show', 'back', 'home'));
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_action_content_check" CHECK (num_nonnulls("action_playlist_id", "action_layout_id") = CASE WHEN "action" IS NOT DISTINCT FROM 'show' THEN 1 ELSE 0 END);
ALTER TABLE "triggers" ADD CONSTRAINT "triggers_input_check" CHECK (jsonb_typeof("input") = 'object');
ALTER TABLE "triggers" ADD CONSTRAINT "triggers_content_check" CHECK (num_nonnulls("playlist_id", "layout_id") = 1);
ALTER TABLE "triggers" ADD CONSTRAINT "triggers_seconds_check" CHECK ("seconds" BETWEEN 5 AND 3600);
ALTER TABLE "trigger_targets" ADD CONSTRAINT "trigger_targets_one_check" CHECK (num_nonnulls("player_id", "screen_group_id") = 1);
ALTER TABLE "screen_groups" ADD CONSTRAINT "screen_groups_sync_check" CHECK ("sync_mode" IN ('off', 'together', 'wall'));
ALTER TABLE "screen_groups" ADD CONSTRAINT "screen_groups_wall_check" CHECK (num_nonnulls("wall_columns", "wall_rows", "wall_picture_mm", "wall_gap_mm") = CASE WHEN "sync_mode" = 'wall' THEN 4 ELSE 0 END);
ALTER TABLE "players" ADD CONSTRAINT "players_wall_check" CHECK (num_nonnulls("wall_column", "wall_row") <> 1 AND ("wall_column" IS NULL OR "screen_group_id" IS NOT NULL));
