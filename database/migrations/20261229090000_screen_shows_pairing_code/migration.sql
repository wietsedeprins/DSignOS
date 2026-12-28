-- Pairing codes live for 15 minutes, so dropping this table loses no lasting data.
-- DropForeignKey
ALTER TABLE "pairing_codes" DROP CONSTRAINT "pairing_codes_tenant_id_player_id_fkey";

-- DropTable
DROP TABLE "pairing_codes";

-- CreateTable
CREATE TABLE "pairing_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code_hash" TEXT NOT NULL,
    "credential_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pairing_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pairing_requests_code_hash_key" ON "pairing_requests"("code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "pairing_requests_credential_hash_key" ON "pairing_requests"("credential_hash");

-- CreateIndex
CREATE INDEX "pairing_requests_expires_at_idx" ON "pairing_requests"("expires_at");

