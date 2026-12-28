import { HealthModule, InfrastructureModule, MediaQueue, MediaStorage } from '@dsignos/server-kit';
import { type DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuditController } from './audit/audit.controller.js';
import { CoreModule } from './core.module.js';
import type { ApiEnv } from './env.js';
import { AccessGuard } from './identity/access.guard.js';
import { AuthController } from './identity/auth.controller.js';
import { MediaController } from './media/media.controller.js';
import { MediaService } from './media/media.service.js';
import { PlatformController } from './platform/platform.controller.js';
import { PlatformService } from './platform/platform.service.js';
import { DevicesController } from './players/devices.controller.js';
import { DevicesService } from './players/devices.service.js';
import { PlayerCredentials } from './players/player-credentials.js';
import { PlayersController } from './players/players.controller.js';
import { PlayersService } from './players/players.service.js';
import { ScreenGroupsController } from './players/screen-groups.controller.js';
import { ScreenGroupsService } from './players/screen-groups.service.js';
import { LocationsController } from './tenants/locations.controller.js';
import { LocationsService } from './tenants/locations.service.js';
import { MembersController } from './tenants/members.controller.js';
import { MembersService } from './tenants/members.service.js';
import { TenantsController } from './tenants/tenants.controller.js';
import { TenantsService } from './tenants/tenants.service.js';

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
        PlayersController,
        DevicesController,
        MediaController,
        AuditController,
        PlatformController,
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
        MediaStorage,
        MediaQueue,
        MediaService,
        PlatformService,
      ],
    };
  }
}
