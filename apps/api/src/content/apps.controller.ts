import {
  type App,
  type AppDetail,
  appDetailSchema,
  appSchema,
  type Page,
  type PageQuery,
  pageSchema,
  type SaveApp,
  saveAppSchema,
} from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiPageQuery, ApiZodBody, idPipe, pagePipe, ZodPipe } from '../validation.js';
import { AppsService } from './apps.service.js';

@ApiTags('content')
@Controller('apps')
export class AppsController {
  constructor(private readonly apps: AppsService) {}

  @Get()
  @RequirePermission('content:read')
  @ApiPageQuery()
  @ApiOkResponse({ schema: toOpenApiSchema(pageSchema(appSchema)) })
  list(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(pagePipe) query: PageQuery,
  ): Promise<Page<App>> {
    return this.apps.list(tenantId, query);
  }

  @Post()
  @RequirePermission('content:manage')
  @ApiZodBody(saveAppSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(appDetailSchema) })
  @ApiConflictResponse({ description: 'There are too many apps.' })
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(saveAppSchema)) body: SaveApp,
  ): Promise<AppDetail> {
    return this.apps.create(tenant, body);
  }

  @Get(':id')
  @RequirePermission('content:read')
  @ApiOkResponse({ schema: toOpenApiSchema(appDetailSchema) })
  get(@CurrentTenant() tenant: TenantContext, @Param('id', idPipe) id: string): Promise<AppDetail> {
    return this.apps.get(tenant, id);
  }

  @Put(':id')
  @RequirePermission('content:manage')
  @ApiZodBody(saveAppSchema)
  @ApiOkResponse({
    description: 'The draft was changed. Screens show it after publishing.',
    schema: toOpenApiSchema(appDetailSchema),
  })
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(saveAppSchema)) body: SaveApp,
  ): Promise<AppDetail> {
    return this.apps.update(tenant, id, body);
  }

  @Post(':id/publish')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: 'The draft is now on its way to every screen that shows this app. Safe to repeat.',
    schema: toOpenApiSchema(appDetailSchema),
  })
  @ApiConflictResponse({ description: 'A category in it is not in the published products.' })
  publish(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<AppDetail> {
    return this.apps.publish(tenant, id);
  }

  @Delete(':id')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'A playlist, a layout or a held screen still shows it.' })
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.apps.remove(tenant, id);
  }
}
