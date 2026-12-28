-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN "actor_player_id" UUID;

-- CreateTable
CREATE TABLE "screen_groups" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "screen_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "players" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "location_id" UUID,
    "screen_group_id" UUID,
    "name" TEXT NOT NULL,
    "paired_at" TIMESTAMPTZ(3),
    "last_seen_at" TIMESTAMPTZ(3),
    "last_heartbeat_at" TIMESTAMPTZ(3),
    "telemetry" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "players_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "player_credentials" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "credential_hash" TEXT NOT NULL,
    "confirmed_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "player_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pairing_codes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pairing_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "player_commands" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "command_type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "error" TEXT,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "player_commands_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "screen_groups_tenant_id_id_key" ON "screen_groups"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "screen_groups_tenant_id_name_key" ON "screen_groups"("tenant_id", "name");

-- CreateIndex
CREATE INDEX "players_tenant_id_location_id_idx" ON "players"("tenant_id", "location_id");

-- CreateIndex
CREATE INDEX "players_tenant_id_screen_group_id_idx" ON "players"("tenant_id", "screen_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "players_tenant_id_id_key" ON "players"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "player_credentials_credential_hash_key" ON "player_credentials"("credential_hash");

-- CreateIndex
CREATE INDEX "player_credentials_tenant_id_player_id_idx" ON "player_credentials"("tenant_id", "player_id");

-- CreateIndex
CREATE UNIQUE INDEX "pairing_codes_code_hash_key" ON "pairing_codes"("code_hash");

-- CreateIndex
CREATE INDEX "pairing_codes_tenant_id_player_id_idx" ON "pairing_codes"("tenant_id", "player_id");

-- CreateIndex
CREATE INDEX "player_commands_tenant_id_player_id_created_at_idx" ON "player_commands"("tenant_id", "player_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "screen_groups" ADD CONSTRAINT "screen_groups_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "players" ADD CONSTRAINT "players_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "players" ADD CONSTRAINT "players_tenant_id_location_id_fkey" FOREIGN KEY ("tenant_id", "location_id") REFERENCES "locations"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "players" ADD CONSTRAINT "players_tenant_id_screen_group_id_fkey" FOREIGN KEY ("tenant_id", "screen_group_id") REFERENCES "screen_groups"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_credentials" ADD CONSTRAINT "player_credentials_tenant_id_player_id_fkey" FOREIGN KEY ("tenant_id", "player_id") REFERENCES "players"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pairing_codes" ADD CONSTRAINT "pairing_codes_tenant_id_player_id_fkey" FOREIGN KEY ("tenant_id", "player_id") REFERENCES "players"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_commands" ADD CONSTRAINT "player_commands_tenant_id_player_id_fkey" FOREIGN KEY ("tenant_id", "player_id") REFERENCES "players"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Allowed values. Prisma does not manage CHECK constraints, so change them only in a migration.
ALTER TABLE "player_commands" ADD CONSTRAINT "player_commands_command_type_check" CHECK ("command_type" IN ('refresh', 'reboot', 'screenshot'));
ALTER TABLE "player_commands" ADD CONSTRAINT "player_commands_status_check" CHECK ("status" IN ('queued', 'sent', 'done', 'failed', 'expired'));
