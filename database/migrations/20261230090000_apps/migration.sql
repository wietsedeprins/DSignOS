-- Apps become things of their own that a customer names and sets up. Until now there was only a
-- fixed clock, which a zone named directly.
-- AlterTable
ALTER TABLE "layout_versions" ADD COLUMN     "app_ids" UUID[] DEFAULT ARRAY[]::UUID[];

-- AlterTable
ALTER TABLE "layout_zones" ADD COLUMN     "app_id" UUID;

-- AlterTable
ALTER TABLE "player_holds" ADD COLUMN     "app_ids" UUID[] DEFAULT ARRAY[]::UUID[];

-- AlterTable
ALTER TABLE "playlist_items" ADD COLUMN     "app_id" UUID;

-- AlterTable
ALTER TABLE "playlist_versions" ADD COLUMN     "app_ids" UUID[] DEFAULT ARRAY[]::UUID[];

-- CreateTable
CREATE TABLE "apps" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "source" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "apps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_feeds" (
    "tenant_id" UUID NOT NULL,
    "app_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "data" JSONB,
    "fetched_at" TIMESTAMPTZ(3),
    "next_fetch_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "problem" TEXT,

    CONSTRAINT "app_feeds_pkey" PRIMARY KEY ("tenant_id","app_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "apps_tenant_id_id_key" ON "apps"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "app_feeds_next_fetch_at_idx" ON "app_feeds"("next_fetch_at");

-- CreateIndex
CREATE INDEX "layout_zones_tenant_id_app_id_idx" ON "layout_zones"("tenant_id", "app_id");

-- CreateIndex
CREATE INDEX "playlist_items_tenant_id_app_id_idx" ON "playlist_items"("tenant_id", "app_id");

-- AddForeignKey
ALTER TABLE "apps" ADD CONSTRAINT "apps_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_feeds" ADD CONSTRAINT "app_feeds_tenant_id_app_id_fkey" FOREIGN KEY ("tenant_id", "app_id") REFERENCES "apps"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_tenant_id_app_id_fkey" FOREIGN KEY ("tenant_id", "app_id") REFERENCES "apps"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_tenant_id_app_id_fkey" FOREIGN KEY ("tenant_id", "app_id") REFERENCES "apps"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Allowed values. Prisma does not manage CHECK constraints, so change them only in a migration.
ALTER TABLE "apps" ADD CONSTRAINT "apps_type_check" CHECK ("type" IN ('clock', 'countdown', 'text', 'ticker', 'qr', 'wifi', 'weather', 'agenda'));
ALTER TABLE "apps" ADD CONSTRAINT "apps_source_check" CHECK (("source" IS NOT NULL) = ("type" IN ('weather', 'agenda')));
ALTER TABLE "playlist_items" DROP CONSTRAINT "playlist_items_content_check";
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_content_check" CHECK (num_nonnulls("media_id", "placement_id", "app_id") = 1);

-- Every customer with a clock in a layout gets one clock app that looks the same. Published versions
-- never change, and players still know the clock in those.
INSERT INTO "apps" ("tenant_id", "name", "type", "settings")
  SELECT DISTINCT "tenant_id", 'Klok', 'clock', '{"language": "nl", "color": "#ffffff", "accent": "#ffffff", "background": null, "face": "digital", "show": "time", "seconds": false, "timezone": null, "title": ""}'::jsonb
  FROM "layout_zones" WHERE "app" = 'clock';
UPDATE "layout_zones" z SET "app_id" = a."id" FROM "apps" a
  WHERE z."app" = 'clock' AND a."tenant_id" = z."tenant_id";
-- This also drops the constraints that name the column.
ALTER TABLE "layout_zones" DROP COLUMN "app";
ALTER TABLE "layout_zones" ADD CONSTRAINT "layout_zones_content_check" CHECK (num_nonnulls("media_id", "playlist_id", "app_id") <= 1);
