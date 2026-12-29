-- Texts and shapes in layouts, more sizes, templates, locks, the house style, folders, and media that
-- is converted. What exists keeps its size and its place.
-- AlterTable
ALTER TABLE "layout_zones" ADD COLUMN     "element" JSONB,
ADD COLUMN     "lock" TEXT NOT NULL DEFAULT 'none';

-- AlterTable
ALTER TABLE "layouts" ADD COLUMN     "height" INTEGER,
ADD COLUMN     "is_template" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "width" INTEGER;

-- Until now, a layout was one of two sizes.
UPDATE "layouts" SET
    "width" = CASE "orientation" WHEN 'landscape' THEN 1920 ELSE 1080 END,
    "height" = CASE "orientation" WHEN 'landscape' THEN 1080 ELSE 1920 END;

-- AlterTable
ALTER TABLE "layouts" DROP COLUMN "orientation",
ALTER COLUMN "height" SET NOT NULL,
ALTER COLUMN "width" SET NOT NULL;

-- AlterTable
ALTER TABLE "media_assets" ADD COLUMN     "converted_from" TEXT,
ADD COLUMN     "credit" JSONB,
ADD COLUMN     "folder_id" UUID;

-- CreateTable
CREATE TABLE "media_folders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "parent_id" UUID,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_folders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brands" (
    "tenant_id" UUID NOT NULL,
    "colors" TEXT[],
    "logo_id" UUID,
    "heading_font" TEXT NOT NULL,
    "body_font" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "brands_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateIndex
CREATE INDEX "media_folders_tenant_id_parent_id_idx" ON "media_folders"("tenant_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_folders_tenant_id_id_key" ON "media_folders"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "brands_tenant_id_logo_id_idx" ON "brands"("tenant_id", "logo_id");

-- CreateIndex
CREATE INDEX "media_assets_tenant_id_folder_id_idx" ON "media_assets"("tenant_id", "folder_id");

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_tenant_id_folder_id_fkey" FOREIGN KEY ("tenant_id", "folder_id") REFERENCES "media_folders"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_folders" ADD CONSTRAINT "media_folders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_folders" ADD CONSTRAINT "media_folders_tenant_id_parent_id_fkey" FOREIGN KEY ("tenant_id", "parent_id") REFERENCES "media_folders"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brands" ADD CONSTRAINT "brands_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brands" ADD CONSTRAINT "brands_tenant_id_logo_id_fkey" FOREIGN KEY ("tenant_id", "logo_id") REFERENCES "media_assets"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Two folders next to each other cannot look the same. Prisma does not know this kind of index.
CREATE UNIQUE INDEX "media_folders_name_key" ON "media_folders"("tenant_id", "parent_id", lower("name")) NULLS NOT DISTINCT;

-- Allowed values. Prisma does not manage CHECK constraints, so change them only in a migration.
ALTER TABLE "layouts" ADD CONSTRAINT "layouts_size_check" CHECK ("width" BETWEEN 320 AND 7680 AND "height" BETWEEN 320 AND 7680);
ALTER TABLE "layouts" ADD CONSTRAINT "layouts_template_check" CHECK (NOT "is_template" OR "published_id" IS NULL);
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_lock_check" CHECK ("lock" IN ('none', 'place', 'all'));
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_element_check" CHECK (jsonb_typeof("element") = 'object');
ALTER TABLE "layout_zones" DROP CONSTRAINT "layout_zones_content_check";
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_content_check" CHECK (num_nonnulls("media_id", "playlist_id", "app_id", "element") <= 1);
ALTER TABLE "media_folders" ADD CONSTRAINT "media_folders_not_itself_check" CHECK ("parent_id" <> "id");
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_credit_check" CHECK (jsonb_typeof("credit") = 'object');
-- The type of an upload that still has to be converted can be many things. Screens only get these.
ALTER TABLE "media_assets" DROP CONSTRAINT "media_assets_mime_type_check";
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_ready_type_check" CHECK ("status" <> 'ready' OR "mime_type" IN ('image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'font/woff2', 'font/woff', 'font/ttf', 'font/otf'));
