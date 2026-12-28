import {
  type DefaultContent,
  defaultContentSchema,
  type SaveDefaultContent,
  saveDefaultContentSchema,
} from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiConflictResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiZodBody, ZodPipe } from '../validation.js';
import { DefaultContentService } from './default-content.service.js';

/** What plays when nothing is planned. */
@ApiTags('schedules')
@Controller('default-content')
export class DefaultContentController {
  constructor(private readonly defaults: DefaultContentService) {}

  @Get()
  @RequirePermission('schedules:read')
  @ApiOkResponse({ schema: toOpenApiSchema(defaultContentSchema) })
  list(@CurrentTenant() { tenantId }: TenantContext): Promise<DefaultContent> {
    return this.defaults.list(tenantId);
  }

  @Put()
  @RequirePermission('schedules:manage')
  @ApiZodBody(saveDefaultContentSchema)
  @ApiOkResponse({
    description: 'Everything as it is now. Safe to repeat.',
    schema: toOpenApiSchema(defaultContentSchema),
  })
  @ApiConflictResponse({ description: 'This content was never published.' })
  save(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(saveDefaultContentSchema)) body: SaveDefaultContent,
  ): Promise<DefaultContent> {
    return this.defaults.save(tenant, body);
  }
}
