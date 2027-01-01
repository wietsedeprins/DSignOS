import { createInvoiceProvider, INVOICE_PROVIDER } from '@dsignos/billing';
import { HealthModule, InfrastructureModule, MediaQueue, MediaStorage } from '@dsignos/server-kit';
import { type DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AdvertisersController } from './ads/advertisers.controller.js';
import { AdvertisersService } from './ads/advertisers.service.js';
import { BookingsService } from './ads/bookings.service.js';
import { CampaignsController } from './ads/campaigns.controller.js';
import { CampaignsService } from './ads/campaigns.service.js';
import { CreativesService } from './ads/creatives.service.js';
import { PlacementsController } from './ads/placements.controller.js';
import { PlacementsService } from './ads/placements.service.js';
import { ReportsController } from './ads/reports.controller.js';
import { ReportsService } from './ads/reports.service.js';
import { ScreenAdsService } from './ads/screen-ads.service.js';
import { AiController } from './ai/ai.controller.js';
import { AI_PROVIDER } from './ai/ai-provider.js';
import { AiService } from './ai/ai.service.js';
import { ClaudeProvider } from './ai/claude.js';
import { LayoutWriter } from './ai/layout-writer.service.js';
import { PlatformAiController } from './ai/platform-ai.controller.js';
import { TextWriter } from './ai/text-writer.service.js';
import { ApiKeyAccessService } from './api-keys/api-key-access.service.js';
import { ApiKeysController } from './api-keys/api-keys.controller.js';
import { ApiKeysService } from './api-keys/api-keys.service.js';
import { AuditController } from './audit/audit.controller.js';
import { BillingController } from './billing/billing.controller.js';
import { BillingService } from './billing/billing.service.js';
import { BillingSettingsService } from './billing/billing-settings.service.js';
import { MandatesService } from './billing/mandates.service.js';
import { InvoicesService } from './billing/invoices.service.js';
import { PlatformBillingController } from './billing/platform-billing.controller.js';
import { BrandController } from './brand/brand.controller.js';
import { BrandService } from './brand/brand.service.js';
import { CatalogController } from './catalog/catalog.controller.js';
import { CatalogService } from './catalog/catalog.service.js';
import { PromotionsService } from './catalog/promotions.service.js';
import { AppsController } from './content/apps.controller.js';
import { AppsService } from './content/apps.service.js';
import { LayoutsController } from './content/layouts.controller.js';
import { LayoutsService } from './content/layouts.service.js';
import { PlaylistsController } from './content/playlists.controller.js';
import { PlaylistsService } from './content/playlists.service.js';
import { CoreModule } from './core.module.js';
import type { ApiEnv } from './env.js';
import { AccessGuard } from './identity/access.guard.js';
import { AuthController } from './identity/auth.controller.js';
import { FoldersController } from './media/folders.controller.js';
import { FoldersService } from './media/folders.service.js';
import { McpController } from './mcp/mcp.controller.js';
import { ToolsService } from './mcp/tools.service.js';
import { MediaController } from './media/media.controller.js';
import { MediaService } from './media/media.service.js';
import { PhotosController } from './media/photos.controller.js';
import { PhotosService } from './media/photos.service.js';
import { OutagesController } from './outages/outages.controller.js';
import { OutagesService } from './outages/outages.service.js';
import { PlatformController } from './platform/platform.controller.js';
import { PlatformService } from './platform/platform.service.js';
import { CommandsService } from './players/commands.service.js';
import { DevicesController } from './players/devices.controller.js';
import { DevicesService } from './players/devices.service.js';
import { ManifestsService } from './players/manifests.service.js';
import { MeasurementsService } from './players/measurements.service.js';
import { PlaybackService } from './players/playback.service.js';
import { PlayerCredentials } from './players/player-credentials.js';
import { PlayersController } from './players/players.controller.js';
import { PlayersService } from './players/players.service.js';
import { ScreenGroupsController } from './players/screen-groups.controller.js';
import { ScreenGroupsService } from './players/screen-groups.service.js';
import { ScreenshotsService } from './players/screenshots.service.js';
import { VersionsService } from './players/versions.service.js';
import { DefaultContentController } from './schedules/default-content.controller.js';
import { DefaultContentService } from './schedules/default-content.service.js';
import { ProgramController } from './schedules/program.controller.js';
import { ProgramService } from './schedules/program.service.js';
import { SchedulesController } from './schedules/schedules.controller.js';
import { SchedulesService } from './schedules/schedules.service.js';
import { MomentsController } from './schedules/moments.controller.js';
import { MomentsService } from './schedules/moments.service.js';
import { TriggersController } from './schedules/triggers.controller.js';
import { TriggersService } from './schedules/triggers.service.js';
import { LocationsController } from './tenants/locations.controller.js';
import { LocationsService } from './tenants/locations.service.js';
import { MembersController } from './tenants/members.controller.js';
import { MembersService } from './tenants/members.service.js';
import { TenantsController } from './tenants/tenants.controller.js';
import { TenantsService } from './tenants/tenants.service.js';
import { Uptime } from './uptime.js';
import {
  PlatformWebsiteController,
  WebsiteEventsController,
} from './website/website.controller.js';
import { VisitorsService } from './website/visitors.service.js';
import { WebsiteService } from './website/website.service.js';

@Module({})
export class AppModule {
  static forRoot(env: ApiEnv): DynamicModule {
    return {
      module: AppModule,
      imports: [
        InfrastructureModule.forRoot(env),
        CoreModule.forRoot(env),
        HealthModule.forService('api'),
      ],
      controllers: [
        AuthController,
        TenantsController,
        MembersController,
        LocationsController,
        ScreenGroupsController,
        // Before PlayersController, which would take players/manifest for the id of a player.
        DevicesController,
        PlayersController,
        OutagesController,
        FoldersController,
        PhotosController,
        MediaController,
        BrandController,
        AppsController,
        CatalogController,
        PlaylistsController,
        LayoutsController,
        SchedulesController,
        ProgramController,
        MomentsController,
        TriggersController,
        DefaultContentController,
        PlacementsController,
        AdvertisersController,
        CampaignsController,
        ReportsController,
        AiController,
        ApiKeysController,
        McpController,
        AuditController,
        PlatformController,
        BillingController,
        PlatformBillingController,
        PlatformAiController,
        WebsiteEventsController,
        PlatformWebsiteController,
      ],
      providers: [
        { provide: APP_GUARD, useClass: AccessGuard },
        TenantsService,
        MembersService,
        LocationsService,
        ScreenGroupsService,
        PlayersService,
        PlayerCredentials,
        DevicesService,
        ManifestsService,
        PlaybackService,
        CommandsService,
        VersionsService,
        MeasurementsService,
        ScreenshotsService,
        OutagesService,
        Uptime,
        MediaStorage,
        MediaQueue,
        MediaService,
        FoldersService,
        PhotosService,
        BrandService,
        AppsService,
        CatalogService,
        PromotionsService,
        PlaylistsService,
        LayoutsService,
        SchedulesService,
        ProgramService,
        MomentsService,
        TriggersService,
        DefaultContentService,
        PlacementsService,
        AdvertisersService,
        CampaignsService,
        CreativesService,
        BookingsService,
        ScreenAdsService,
        ReportsService,
        PlatformService,
        BillingService,
        BillingSettingsService,
        MandatesService,
        InvoicesService,
        { provide: INVOICE_PROVIDER, useFactory: () => createInvoiceProvider(env) },
        AiService,
        LayoutWriter,
        TextWriter,
        {
          provide: AI_PROVIDER,
          useFactory: () =>
            env.ANTHROPIC_API_KEY ? new ClaudeProvider(env.ANTHROPIC_API_KEY) : null,
        },
        ApiKeysService,
        ApiKeyAccessService,
        ToolsService,
        VisitorsService,
        WebsiteService,
      ],
    };
  }
}
