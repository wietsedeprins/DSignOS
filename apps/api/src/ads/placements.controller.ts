import {
  type AdPlacement,
  adPlacementSchema,
  type CreateAdPlacement,
  createAdPlacementSchema,
  type Page,
  type PageQuery,
  pageSchema,
  type UpdateAdPlacement,
  updateAdPlacementSchema,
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
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentTenant,
  RequirePermission,
  type TenantContext,
  RequireFeature,
} from '../identity/access.js';
import { ApiPageQuery, ApiZodBody, idPipe, pagePipe, ZodPipe } from '../validation.js';
import { PlacementsService } from './placements.service.js';

@ApiTags('advertising')
@Controller('ad-placements')
export class PlacementsController {
  constructor(private readonly placements: PlacementsService) {}

  @Get()
  @RequirePermission('ads:read')
  @ApiPageQuery()
  @ApiOkResponse({ schema: toOpenApiSchema(pageSchema(adPlacementSchema)) })
  list(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(pagePipe) query: PageQuery,
  ): Promise<Page<AdPlacement>> {
    return this.placements.list(tenantId, query);
  }

  @Post()
  @RequireFeature('ads')
  @RequirePermission('ads:manage')
  @ApiZodBody(createAdPlacementSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(adPlacementSchema) })
  @ApiConflictResponse({ description: 'This name is taken.' })
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(createAdPlacementSchema)) body: CreateAdPlacement,
  ): Promise<AdPlacement> {
    return this.placements.create(tenant, body);
  }

  @Patch(':id')
  @RequireFeature('ads')
  @RequirePermission('ads:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(updateAdPlacementSchema)
  @ApiNoContentResponse({ description: 'Changed, also for playlists that are published.' })
  @ApiConflictResponse({ description: 'This name is taken.' })
  async update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updateAdPlacementSchema)) body: UpdateAdPlacement,
  ): Promise<void> {
    await this.placements.update(tenant, id, body);
  }

  @Delete(':id')
  @RequirePermission('ads:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'A playlist or booking uses it.' })
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.placements.remove(tenant, id);
  }
}
