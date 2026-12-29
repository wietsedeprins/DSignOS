import {
  type CopyLayout,
  copyLayoutSchema,
  type CreateLayout,
  createLayoutSchema,
  type Page,
  type PageQuery,
  pageSchema,
  type Layout,
  type LayoutDetail,
  layoutDetailSchema,
  layoutSchema,
  type UpdateLayout,
  updateLayoutSchema,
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
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiPageQuery, ApiZodBody, idPipe, pagePipe, ZodPipe } from '../validation.js';
import { LayoutsService } from './layouts.service.js';

@ApiTags('layouts')
@Controller('layouts')
export class LayoutsController {
  constructor(private readonly layouts: LayoutsService) {}

  @Get()
  @RequirePermission('content:read')
  @ApiPageQuery()
  @ApiOkResponse({ schema: toOpenApiSchema(pageSchema(layoutSchema)) })
  list(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(pagePipe) query: PageQuery,
  ): Promise<Page<Layout>> {
    return this.layouts.list(tenantId, query);
  }

  @Get(':id')
  @RequirePermission('content:read')
  @ApiOkResponse({ schema: toOpenApiSchema(layoutDetailSchema) })
  get(
    @CurrentTenant() { tenantId }: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<LayoutDetail> {
    return this.layouts.get(tenantId, id);
  }

  @Post()
  @RequirePermission('content:manage')
  @ApiZodBody(createLayoutSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(layoutSchema) })
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(createLayoutSchema)) body: CreateLayout,
  ): Promise<Layout> {
    return this.layouts.create(tenant, body);
  }

  @Post(':id/copy')
  @RequirePermission('content:manage')
  @ApiZodBody(copyLayoutSchema)
  @ApiCreatedResponse({
    description: 'A new layout or template with the same draft and the same locks.',
    schema: toOpenApiSchema(layoutSchema),
  })
  @ApiForbiddenResponse({ description: 'Making a template needs the permission design:manage.' })
  copy(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(copyLayoutSchema)) body: CopyLayout,
  ): Promise<Layout> {
    return this.layouts.copy(tenant, id, body);
  }

  @Patch(':id')
  @RequirePermission('content:manage')
  @ApiForbiddenResponse({ description: 'It changes a template, or a part that is locked.' })
  @ApiZodBody(updateLayoutSchema)
  @ApiOkResponse({
    description: 'The draft was changed. Screens show it after publishing.',
    schema: toOpenApiSchema(layoutDetailSchema),
  })
  @ApiConflictResponse({ description: 'A playlist in a zone holds a layout itself.' })
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updateLayoutSchema)) body: UpdateLayout,
  ): Promise<LayoutDetail> {
    return this.layouts.update(tenant, id, body);
  }

  @Post(':id/publish')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: 'The draft is now what screens show. Safe to repeat.',
    schema: toOpenApiSchema(layoutDetailSchema),
  })
  @ApiConflictResponse({
    description: 'A zone has no content, or holds a playlist without a published version.',
  })
  publish(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<LayoutDetail> {
    return this.layouts.publish(tenant, id);
  }

  @Delete(':id')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'A playlist, schedule or default uses it.' })
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.layouts.remove(tenant, id);
  }
}
