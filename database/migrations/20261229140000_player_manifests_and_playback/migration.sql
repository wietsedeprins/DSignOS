-- CreateTable
CREATE TABLE "player_manifests" (
    "tenant_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "digest" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "player_manifests_pkey" PRIMARY KEY ("tenant_id","player_id","version")
);

-- CreateTable
CREATE TABLE "playback_events" (
    "tenant_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "manifest_version" INTEGER NOT NULL,
    "content_type" TEXT NOT NULL,
    "content_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3) NOT NULL,
    "result" TEXT NOT NULL,
    "error_code" TEXT,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "playback_events_pkey" PRIMARY KEY ("tenant_id","player_id","event_id")
);

-- CreateIndex
CREATE INDEX "playback_events_tenant_id_started_at_idx" ON "playback_events"("tenant_id", "started_at");

-- AddForeignKey
ALTER TABLE "player_manifests" ADD CONSTRAINT "player_manifests_tenant_id_player_id_fkey" FOREIGN KEY ("tenant_id", "player_id") REFERENCES "players"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playback_events" ADD CONSTRAINT "playback_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Allowed values. Prisma does not manage CHECK constraints, so change them only in a migration.
ALTER TABLE "player_manifests" ADD CONSTRAINT "player_manifests_version_check" CHECK ("version" > 0);
ALTER TABLE "playback_events" ADD CONSTRAINT "playback_events_content_type_check" CHECK ("content_type" IN ('playlist', 'layout'));
ALTER TABLE "playback_events" ADD CONSTRAINT "playback_events_result_check" CHECK ("result" IN ('completed', 'interrupted', 'error'));
ALTER TABLE "playback_events" ADD CONSTRAINT "playback_events_ended_at_check" CHECK ("ended_at" >= "started_at");
