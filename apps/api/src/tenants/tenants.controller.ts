import {
  type CurrentTenant as CurrentTenantBody,
  currentTenantSchema,
  type Tenant,
  tenantSchema,
  type UpdateTenant,
  updateTenantSchema,
} from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiZodBody, ZodPipe } from '../validation.js';
import { TenantsService } from './tenants.service.js';

@ApiTags('tenants')
@Controller('tenants/current')
export class TenantsController {
  constructor(private readonly tenants: TenantsService) {}

  @Get()
  @RequirePermission('tenant:read')
  @ApiOkResponse({ schema: toOpenApiSchema(currentTenantSchema) })
  get(@CurrentTenant() { tenantId }: TenantContext): Promise<CurrentTenantBody> {
    return this.tenants.get(tenantId);
  }

  @Patch()
  @RequirePermission('tenant:update')
  @ApiZodBody(updateTenantSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(tenantSchema) })
  update(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(updateTenantSchema)) body: UpdateTenant,
  ): Promise<Tenant> {
    return this.tenants.update(tenant, body);
  }
}
