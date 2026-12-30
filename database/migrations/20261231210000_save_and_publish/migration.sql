-- Apps and products get a draft, like playlists and layouts. Until now, a change was on the screens as
-- soon as it was saved. So what is saved now is what screens show, and it becomes the first
-- published version.
-- AlterTable
ALTER TABLE "apps" ADD COLUMN     "has_changes" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "published_at" TIMESTAMPTZ(3),
ADD COLUMN     "published_settings" JSONB,
ADD COLUMN     "published_source" JSONB,
ADD COLUMN     "published_version" INTEGER;

UPDATE "apps" SET "has_changes" = false, "published_at" = "updated_at", "published_settings" = "settings",
  "published_source" = "source", "published_version" = 1;

ALTER TABLE "apps" ADD CONSTRAINT "apps_published_check" CHECK (
  num_nonnulls("published_at", "published_settings", "published_version") IN (0, 3)
  AND ("published_source" IS NOT NULL) = ("published_at" IS NOT NULL AND "type" IN ('weather', 'agenda'))
  AND ("published_at" IS NOT NULL OR "has_changes"));

-- AlterTable
ALTER TABLE "app_feeds" ADD COLUMN     "stage" TEXT NOT NULL DEFAULT 'published';
ALTER TABLE "app_feeds" ALTER COLUMN "stage" DROP DEFAULT;
ALTER TABLE "app_feeds" DROP CONSTRAINT "app_feeds_pkey";
ALTER TABLE "app_feeds" ADD CONSTRAINT "app_feeds_pkey" PRIMARY KEY ("tenant_id", "app_id", "stage");
ALTER TABLE "app_feeds" ADD CONSTRAINT "app_feeds_stage_check" CHECK ("stage" IN ('draft', 'published'));

-- CreateTable
CREATE TABLE "published_catalogs" (
    "tenant_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "media_ids" UUID[],
    "published_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "published_catalogs_pkey" PRIMARY KEY ("tenant_id")
);

-- AddForeignKey
ALTER TABLE "published_catalogs" ADD CONSTRAINT "published_catalogs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The same shape as `publishedCatalogSchema` in packages/contracts.
INSERT INTO "published_catalogs" ("tenant_id", "version", "content", "media_ids")
SELECT t."id", 1,
  jsonb_build_object(
    'categories', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', c."id", 'name', c."name", 'products', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', p."id", 'name', p."name", 'description', p."description", 'prices', p."prices",
          'allergens', CASE WHEN p."allergens_known" THEN to_jsonb(p."allergens") END,
          'soldOut', p."sold_out",
          'photo', CASE WHEN p."photo_id" IS NOT NULL THEN jsonb_build_object('id', p."photo_id") END
        ) ORDER BY p."position", p."id")
        FROM "products" p WHERE p."tenant_id" = t."id" AND p."category_id" = c."id"
      ), '[]')) ORDER BY c."position", c."id")
      FROM "product_categories" c WHERE c."tenant_id" = t."id"
    ), '[]'),
    'promotions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', o."id", 'name', o."name", 'discount', o."discount", 'weekdays', to_jsonb(o."weekdays"),
        'startTime', o."start_time", 'endTime', o."end_time",
        'firstDate', to_char(o."first_date", 'YYYY-MM-DD'),
        'lastDate', to_char(o."last_date", 'YYYY-MM-DD'), 'enabled', o."enabled",
        'categoryIds', coalesce((
          SELECT jsonb_agg(g."category_id" ORDER BY g."category_id") FROM "promotion_targets" g
          WHERE g."promotion_id" = o."id" AND g."category_id" IS NOT NULL), '[]'),
        'productIds', coalesce((
          SELECT jsonb_agg(g."product_id" ORDER BY g."product_id") FROM "promotion_targets" g
          WHERE g."promotion_id" = o."id" AND g."product_id" IS NOT NULL), '[]')
      ) ORDER BY o."created_at", o."id")
      FROM "promotions" o WHERE o."tenant_id" = t."id"
    ), '[]')),
  coalesce((
    SELECT array_agg(DISTINCT p."photo_id") FROM "products" p
    WHERE p."tenant_id" = t."id" AND p."photo_id" IS NOT NULL), '{}')
FROM "tenants" t
WHERE EXISTS (SELECT 1 FROM "product_categories" c WHERE c."tenant_id" = t."id")
  OR EXISTS (SELECT 1 FROM "promotions" o WHERE o."tenant_id" = t."id");
