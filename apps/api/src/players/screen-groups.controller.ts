import {
  type Page,
  type PageQuery,
  pageSchema,
  type SaveScreenGroup,
  saveScreenGroupSchema,
  type ScreenGroup,
  screenGroupSchema,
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
import { ScreenGroupsService } from './screen-groups.service.js';

const groupPipe = new ZodPipe(saveScreenGroupSchema);

@ApiTags('screen groups')
@Controller('screen-groups')
export class ScreenGroupsController {
  constructor(private readonly groups: ScreenGroupsService) {}

  @Get()
  @RequirePermission('players:read')
  @ApiPageQuery()
  @ApiOkResponse({ schema: toOpenApiSchema(pageSchema(screenGroupSchema)) })
  list(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(pagePipe) query: PageQuery,
  ): Promise<Page<ScreenGroup>> {
    return this.groups.list(tenantId, query);
  }

  @Post()
  @RequirePermission('players:manage')
  @ApiZodBody(saveScreenGroupSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(screenGroupSchema) })
  @ApiConflictResponse({ description: 'The name is taken.' })
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(groupPipe) body: SaveScreenGroup,
  ): Promise<ScreenGroup> {
    return this.groups.create(tenant, body);
  }

  @Patch(':id')
  @RequirePermission('players:manage')
  @ApiZodBody(saveScreenGroupSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(screenGroupSchema) })
  @ApiConflictResponse({ description: 'The name is taken.' })
  rename(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(groupPipe) body: SaveScreenGroup,
  ): Promise<ScreenGroup> {
    return this.groups.rename(tenant, id, body);
  }

  @Delete(':id')
  @RequirePermission('players:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Deleted. Its players stay, without a group.' })
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.groups.remove(tenant, id);
  }
}
