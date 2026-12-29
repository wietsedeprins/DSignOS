-- Web pages, live pictures, radio and music, and the music behind a playlist or layout.
-- AlterTable
ALTER TABLE "playlists" ADD COLUMN     "music_app_id" UUID;

-- AlterTable
ALTER TABLE "layouts" ADD COLUMN     "music_app_id" UUID;

-- CreateIndex
CREATE INDEX "playlists_tenant_id_music_app_id_idx" ON "playlists"("tenant_id", "music_app_id");

-- CreateIndex
CREATE INDEX "layouts_tenant_id_music_app_id_idx" ON "layouts"("tenant_id", "music_app_id");

-- AddForeignKey
ALTER TABLE "playlists" ADD CONSTRAINT "playlists_tenant_id_music_app_id_fkey" FOREIGN KEY ("tenant_id", "music_app_id") REFERENCES "apps"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layouts" ADD CONSTRAINT "layouts_tenant_id_music_app_id_fkey" FOREIGN KEY ("tenant_id", "music_app_id") REFERENCES "apps"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Allowed values. Prisma does not manage CHECK constraints, so change them only in a migration.
ALTER TABLE "apps" DROP CONSTRAINT "apps_type_check";
ALTER TABLE "apps" ADD CONSTRAINT "apps_type_check" CHECK ("type" IN ('clock', 'countdown', 'text', 'ticker', 'qr', 'wifi', 'weather', 'agenda', 'menu', 'webpage', 'stream', 'camera', 'radio', 'music'));
ALTER TABLE "media_assets" DROP CONSTRAINT "media_assets_ready_type_check";
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_ready_type_check" CHECK ("status" <> 'ready' OR "mime_type" IN ('image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'audio/mp4', 'font/woff2', 'font/woff', 'font/ttf', 'font/otf'));
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_sound_length_check" CHECK ("status" <> 'ready' OR "mime_type" <> 'audio/mp4' OR "duration_ms" IS NOT NULL);
