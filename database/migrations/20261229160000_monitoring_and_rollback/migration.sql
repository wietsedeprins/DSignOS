-- AlterTable
ALTER TABLE "player_commands" ADD COLUMN     "volume" INTEGER;

-- AlterTable
ALTER TABLE "player_manifests" ADD COLUMN     "activated_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "players" ADD COLUMN     "online_since" TIMESTAMPTZ(3),
ADD COLUMN     "outage_alerts" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "screenshot_at" TIMESTAMPTZ(3),
ADD COLUMN     "screenshot_key" TEXT;

-- AlterTable
ALTER TABLE "tenant_memberships" ADD COLUMN     "outage_mail" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "offline_after_minutes" INTEGER NOT NULL DEFAULT 10,
ADD COLUMN     "outage_mailed_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "player_holds" (
    "tenant_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "from_version" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "media_ids" UUID[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "player_holds_pkey" PRIMARY KEY ("tenant_id","player_id")
);

-- CreateTable
CREATE TABLE "player_measurements" (
    "tenant_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "temperature_c" REAL,
    "signal_percent" REAL,
    "disk_free_bytes" BIGINT NOT NULL,

    CONSTRAINT "player_measurements_pkey" PRIMARY KEY ("tenant_id","player_id","at")
);

-- CreateTable
CREATE TABLE "player_outages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),
    "mailed_at" TIMESTAMPTZ(3),
    "end_mailed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "player_outages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_uptime" (
    "service" TEXT NOT NULL,
    "since" TIMESTAMPTZ(3) NOT NULL,
    "seen_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "service_uptime_pkey" PRIMARY KEY ("service")
);

-- CreateIndex
CREATE INDEX "player_measurements_at_idx" ON "player_measurements"("at");

-- CreateIndex
CREATE UNIQUE INDEX "player_outages_tenant_id_player_id_ended_at_key" ON "player_outages"("tenant_id", "player_id", "ended_at") NULLS NOT DISTINCT;

-- CreateIndex
CREATE INDEX "playback_events_tenant_id_player_id_result_started_at_idx" ON "playback_events"("tenant_id", "player_id", "result", "started_at");

-- AddForeignKey
ALTER TABLE "player_holds" ADD CONSTRAINT "player_holds_tenant_id_player_id_fkey" FOREIGN KEY ("tenant_id", "player_id") REFERENCES "players"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_measurements" ADD CONSTRAINT "player_measurements_tenant_id_player_id_fkey" FOREIGN KEY ("tenant_id", "player_id") REFERENCES "players"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_outages" ADD CONSTRAINT "player_outages_tenant_id_player_id_fkey" FOREIGN KEY ("tenant_id", "player_id") REFERENCES "players"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Allowed values. Prisma does not manage CHECK constraints, so change them only in a migration.
ALTER TABLE "player_commands" DROP CONSTRAINT "player_commands_command_type_check";
ALTER TABLE "player_commands" ADD CONSTRAINT "player_commands_command_type_check" CHECK ("command_type" IN ('refresh', 'reboot', 'screenshot', 'set_volume'));
ALTER TABLE "player_commands" ADD CONSTRAINT "player_commands_volume_check" CHECK (("command_type" = 'set_volume') = ("volume" IS NOT NULL) AND "volume" BETWEEN 0 AND 100);
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_offline_after_minutes_check" CHECK ("offline_after_minutes" BETWEEN 2 AND 1440);
ALTER TABLE "player_outages" ADD CONSTRAINT "player_outages_ended_at_check" CHECK ("ended_at" >= "started_at");
ALTER TABLE "service_uptime" ADD CONSTRAINT "service_uptime_service_check" CHECK ("service" IN ('api'));

-- Until somebody chooses otherwise, owners hear about outages.
UPDATE "tenant_memberships" SET "outage_mail" = true WHERE "role" = 'owner';
