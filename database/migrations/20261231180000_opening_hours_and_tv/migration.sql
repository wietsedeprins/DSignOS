-- Opening hours of a place, how a television goes off, and hours with another volume or HDMI input.
-- AlterTable
ALTER TABLE "locations" ADD COLUMN     "download_hours" JSONB,
ADD COLUMN     "opening_hours" JSONB,
ADD COLUMN     "restart_at" TEXT;

-- AlterTable
ALTER TABLE "players" ADD COLUMN     "screen_hours" JSONB NOT NULL DEFAULT '{"mode": "location"}',
ADD COLUMN     "tv_off" TEXT NOT NULL DEFAULT 'cec';

-- CreateTable
CREATE TABLE "moments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "action" JSONB NOT NULL,
    "active_when" JSONB NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "moments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moment_targets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "moment_id" UUID NOT NULL,
    "player_id" UUID,
    "screen_group_id" UUID,

    CONSTRAINT "moment_targets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "moments_tenant_id_id_key" ON "moments"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "moment_targets_tenant_id_player_id_idx" ON "moment_targets"("tenant_id", "player_id");

-- CreateIndex
CREATE INDEX "moment_targets_tenant_id_screen_group_id_idx" ON "moment_targets"("tenant_id", "screen_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "moment_targets_tenant_id_moment_id_player_id_key" ON "moment_targets"("tenant_id", "moment_id", "player_id");

-- CreateIndex
CREATE UNIQUE INDEX "moment_targets_tenant_id_moment_id_screen_group_id_key" ON "moment_targets"("tenant_id", "moment_id", "screen_group_id");

-- AddForeignKey
ALTER TABLE "moments" ADD CONSTRAINT "moments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moment_targets" ADD CONSTRAINT "moment_targets_tenant_id_moment_id_fkey" FOREIGN KEY ("tenant_id", "moment_id") REFERENCES "moments"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moment_targets" ADD CONSTRAINT "moment_targets_tenant_id_player_id_fkey" FOREIGN KEY ("tenant_id", "player_id") REFERENCES "players"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moment_targets" ADD CONSTRAINT "moment_targets_tenant_id_screen_group_id_fkey" FOREIGN KEY ("tenant_id", "screen_group_id") REFERENCES "screen_groups"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Allowed values. Prisma does not manage CHECK constraints, so change them only in a migration.
ALTER TABLE "locations" ADD CONSTRAINT "locations_opening_hours_check" CHECK (jsonb_typeof("opening_hours") = 'object');
ALTER TABLE "locations" ADD CONSTRAINT "locations_download_hours_check" CHECK (jsonb_typeof("download_hours") = 'object');
ALTER TABLE "locations" ADD CONSTRAINT "locations_restart_at_check" CHECK ("restart_at" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE "players" ADD CONSTRAINT "players_screen_hours_check" CHECK ("screen_hours" ->> 'mode' IS NOT NULL AND "screen_hours" ->> 'mode' IN ('location', 'always', 'own'));
ALTER TABLE "players" ADD CONSTRAINT "players_tv_off_check" CHECK ("tv_off" IN ('cec', 'signal', 'black'));
ALTER TABLE "moments" ADD CONSTRAINT "moments_action_check" CHECK ("action" ->> 'type' IS NOT NULL AND "action" ->> 'type' IN ('volume', 'input'));
ALTER TABLE "moments" ADD CONSTRAINT "moments_when_check" CHECK (jsonb_typeof("active_when") = 'object');
ALTER TABLE "moment_targets" ADD CONSTRAINT "moment_targets_one_check" CHECK (num_nonnulls("player_id", "screen_group_id") = 1);
ALTER TABLE "player_commands" DROP CONSTRAINT "player_commands_command_type_check";
ALTER TABLE "player_commands" ADD CONSTRAINT "player_commands_command_type_check" CHECK ("command_type" IN ('refresh', 'reboot', 'screenshot', 'set_volume', 'tv_on', 'tv_off', 'tv_auto'));
