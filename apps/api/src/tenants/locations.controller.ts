import {
  type CreateLocation,
  createLocationSchema,
  type Location,
  locationSchema,
  type Page,
  type PageQuery,
  pageSchema,
  type UpdateLocation,
  updateLocationSchema,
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
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiPageQuery, ApiZodBody, idPipe, pagePipe, ZodPipe } from '../validation.js';
import { LocationsService } from './locations.service.js';

@ApiTags('locations')
@Controller('locations')
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get()
  @RequirePermission('locations:read')
  @ApiPageQuery()
  @ApiOkResponse({ schema: toOpenApiSchema(pageSchema(locationSchema)) })
  list(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(pagePipe) query: PageQuery,
  ): Promise<Page<Location>> {
    return this.locations.list(tenantId, query);
  }

  @Get(':id')
  @RequirePermission('locations:read')
  @ApiOkResponse({ schema: toOpenApiSchema(locationSchema) })
  get(
    @CurrentTenant() { tenantId }: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<Location> {
    return this.locations.get(tenantId, id);
  }

  @Post()
  @RequirePermission('locations:manage')
  @ApiZodBody(createLocationSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(locationSchema) })
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(createLocationSchema)) body: CreateLocation,
  ): Promise<Location> {
    return this.locations.create(tenant, body);
  }

  @Patch(':id')
  @RequirePermission('locations:manage')
  @ApiZodBody(updateLocationSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(locationSchema) })
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updateLocationSchema)) body: UpdateLocation,
  ): Promise<Location> {
    return this.locations.update(tenant, id, body);
  }

  @Delete(':id')
  @RequirePermission('locations:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'The location still has players.' })
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.locations.remove(tenant, id);
  }
}
