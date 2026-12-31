-- Until now, a plan was only a price and an amount of storage. Plans that exist get everything, so no
-- customer loses anything with this update.
-- AlterTable
ALTER TABLE "plans" ADD COLUMN     "ai_requests" INTEGER NOT NULL DEFAULT 200,
ADD COLUMN     "features" TEXT[] DEFAULT ARRAY['promotions', 'product_import', 'smart_playlists', 'takeovers', 'live', 'ads', 'assistants', 'interactive']::TEXT[];
ALTER TABLE "plans" ALTER COLUMN "ai_requests" DROP DEFAULT,
ALTER COLUMN "features" DROP DEFAULT,
ALTER COLUMN "features" SET NOT NULL;

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "extra_features" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "tenants" ALTER COLUMN "extra_features" SET NOT NULL;

ALTER TABLE "plans" ADD CONSTRAINT "plans_features_check" CHECK (
  "features" <@ ARRAY['promotions', 'product_import', 'smart_playlists', 'takeovers', 'live', 'ads', 'assistants', 'interactive']::TEXT[]),
ADD CONSTRAINT "plans_ai_requests_check" CHECK ("ai_requests" >= 0);
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_extra_features_check" CHECK (
  "extra_features" <@ ARRAY['promotions', 'product_import', 'smart_playlists', 'takeovers', 'live', 'ads', 'assistants', 'interactive']::TEXT[]);

-- What the product owner chose on 2026-12-31. A plan that already has one of these names stays as it is.
INSERT INTO "plans" ("name", "screen_price_cents", "storage_gb", "ai_requests", "features") VALUES
  ('Start', 900, 20, 10, ARRAY[]::TEXT[]),
  ('Zaak', 1500, 100, 50, ARRAY['promotions', 'product_import', 'smart_playlists', 'takeovers', 'live', 'ads', 'assistants']),
  ('Keten', 1200, 500, 200, ARRAY['promotions', 'product_import', 'smart_playlists', 'takeovers', 'live', 'ads', 'assistants'])
ON CONFLICT ("name") DO NOTHING;
