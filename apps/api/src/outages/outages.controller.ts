import {
  type OutageSettings,
  outageSettingsSchema,
  type SaveOutageSettings,
  saveOutageSettingsSchema,
} from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiZodBody, ZodPipe } from '../validation.js';
import { OutagesService } from './outages.service.js';

@ApiTags('outages')
@Controller('outage-settings')
@RequirePermission('players:manage')
export class OutagesController {
  constructor(private readonly outages: OutagesService) {}

  @Get()
  @ApiOkResponse({ schema: toOpenApiSchema(outageSettingsSchema) })
  get(@CurrentTenant() { tenantId }: TenantContext): Promise<OutageSettings> {
    return this.outages.settings(tenantId);
  }

  @Put()
  @ApiZodBody(saveOutageSettingsSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(outageSettingsSchema) })
  save(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(saveOutageSettingsSchema)) body: SaveOutageSettings,
  ): Promise<OutageSettings> {
    return this.outages.save(tenant, body);
  }
}
