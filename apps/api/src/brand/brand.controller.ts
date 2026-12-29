import { type Brand, brandSchema, type SaveBrand, saveBrandSchema } from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiZodBody, ZodPipe } from '../validation.js';
import { BrandService } from './brand.service.js';

@ApiTags('brand')
@Controller('brand')
export class BrandController {
  constructor(private readonly brand: BrandService) {}

  /** The house style, with every uploaded font. Without a saved one, these are the defaults. */
  @Get()
  @RequirePermission('content:read')
  @ApiOkResponse({ schema: toOpenApiSchema(brandSchema) })
  get(@CurrentTenant() { tenantId }: TenantContext): Promise<Brand> {
    return this.brand.get(tenantId);
  }

  @Put()
  @RequirePermission('design:manage')
  @ApiZodBody(saveBrandSchema)
  @ApiOkResponse({
    description: 'Saved for new layouts. Those that exist stay as they are.',
    schema: toOpenApiSchema(brandSchema),
  })
  save(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(saveBrandSchema)) body: SaveBrand,
  ): Promise<Brand> {
    return this.brand.save(tenant, body);
  }
}
