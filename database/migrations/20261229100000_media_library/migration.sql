-- CreateTable
CREATE TABLE "media_assets" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "uploaded_by" UUID,
    "name" TEXT NOT NULL,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'uploading',
    "mime_type" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "sha256" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "duration_ms" INTEGER,
    "rejection_reason" TEXT,
    "duplicate_of_id" UUID,
    "scan_result" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "sha256" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "media_assets_status_updated_at_idx" ON "media_assets"("status", "updated_at");

-- CreateIndex
CREATE INDEX "media_assets_uploaded_by_idx" ON "media_assets"("uploaded_by");

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_tenant_id_id_key" ON "media_assets"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_tenant_id_sha256_key" ON "media_assets"("tenant_id", "sha256");

-- CreateIndex
CREATE UNIQUE INDEX "media_files_object_key_key" ON "media_files"("object_key");

-- CreateIndex
CREATE UNIQUE INDEX "media_files_tenant_id_asset_id_kind_key" ON "media_files"("tenant_id", "asset_id", "kind");

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_tenant_id_asset_id_fkey" FOREIGN KEY ("tenant_id", "asset_id") REFERENCES "media_assets"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Allowed values. Prisma does not manage CHECK constraints, so change them only in a migration.
-- `deleted` is invisible to users: the worker still has to remove the files, and then the row.
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_status_check" CHECK ("status" IN ('uploading', 'processing', 'ready', 'rejected', 'failed', 'deleted'));
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_mime_type_check" CHECK ("mime_type" IN ('image/jpeg', 'image/png', 'image/webp', 'video/mp4'));
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_size_bytes_check" CHECK ("size_bytes" > 0);
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_scan_result_check" CHECK ("scan_result" IN ('clean', 'not_scanned'));
-- A player relies on these facts, so media without them can never be ready.
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_ready_check" CHECK ("status" <> 'ready' OR ("sha256" IS NOT NULL AND "width" IS NOT NULL AND "height" IS NOT NULL AND ("mime_type" <> 'video/mp4' OR "duration_ms" IS NOT NULL)));
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_rejected_check" CHECK ("status" <> 'rejected' OR "rejection_reason" IS NOT NULL);
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_kind_check" CHECK ("kind" IN ('original', 'thumbnail'));
