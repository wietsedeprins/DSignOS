import {
  type Catalog,
  catalogSchema,
  idSchema,
  importProductsSchema,
  type ImportProducts,
  type ImportResult,
  importResultSchema,
  type Order,
  orderSchema,
  saveCategorySchema,
  type SaveCategory,
  saveProductSchema,
  type SaveProduct,
  savePromotionSchema,
  type SavePromotion,
  type SoldOut,
  soldOutSchema,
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
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import {
  CurrentTenant,
  RequirePermission,
  type TenantContext,
  RequireFeature,
} from '../identity/access.js';
import { ApiZodBody, idPipe, ZodPipe } from '../validation.js';
import { CatalogService } from './catalog.service.js';
import { PromotionsService } from './promotions.service.js';

const createdSchema = z.object({ id: idSchema });
type Created = z.infer<typeof createdSchema>;

/** What a customer sells, for menus and price lists. */
@ApiTags('catalog')
@Controller('catalog')
export class CatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly promotions: PromotionsService,
  ) {}

  @Get()
  @RequirePermission('content:read')
  @ApiOkResponse({ schema: toOpenApiSchema(catalogSchema) })
  get(@CurrentTenant() { tenantId }: TenantContext): Promise<Catalog> {
    return this.catalog.get(tenantId);
  }

  @Post('publish')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'Screens now show all categories, products and promotions as saved. Safe to repeat.',
  })
  async publish(@CurrentTenant() tenant: TenantContext): Promise<void> {
    await this.catalog.publish(tenant);
  }

  @Post('import')
  @RequireFeature('product_import')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(importProductsSchema)
  @ApiOkResponse({
    description: 'All rows were saved. Repeating the same import changes nothing.',
    schema: toOpenApiSchema(importResultSchema),
  })
  @ApiConflictResponse({ description: 'There would be too many products or categories.' })
  import(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(importProductsSchema)) body: ImportProducts,
  ): Promise<ImportResult> {
    return this.catalog.import(tenant, body);
  }

  @Put('order')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(orderSchema)
  @ApiNoContentResponse({ description: 'The categories have this order.' })
  @ApiConflictResponse({ description: 'These are not all the categories.' })
  async orderCategories(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(orderSchema)) { ids }: Order,
  ): Promise<void> {
    await this.catalog.orderCategories(tenant, ids);
  }

  @Post('categories')
  @RequirePermission('content:manage')
  @ApiZodBody(saveCategorySchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(createdSchema) })
  @ApiConflictResponse({ description: 'This name exists, or there are too many categories.' })
  createCategory(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(saveCategorySchema)) body: SaveCategory,
  ): Promise<Created> {
    return this.catalog.createCategory(tenant, body);
  }

  @Put('categories/:id')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(saveCategorySchema)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'This name exists.' })
  async renameCategory(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(saveCategorySchema)) body: SaveCategory,
  ): Promise<void> {
    await this.catalog.renameCategory(tenant, id, body);
  }

  @Put('categories/:id/order')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(orderSchema)
  @ApiNoContentResponse({ description: 'The products in this category have this order.' })
  @ApiConflictResponse({ description: 'These are not all the products.' })
  async orderProducts(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(orderSchema)) { ids }: Order,
  ): Promise<void> {
    await this.catalog.orderProducts(tenant, id, ids);
  }

  @Delete('categories/:id')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'It still has products, or a menu shows it.' })
  async removeCategory(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.catalog.removeCategory(tenant, id);
  }

  @Post('products')
  @RequirePermission('content:manage')
  @ApiZodBody(saveProductSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(createdSchema) })
  @ApiConflictResponse({
    description: 'This name exists in the category, or there are too many products.',
  })
  createProduct(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(saveProductSchema)) body: SaveProduct,
  ): Promise<Created> {
    return this.catalog.createProduct(tenant, body);
  }

  @Put('products/:id')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(saveProductSchema)
  @ApiNoContentResponse({ description: 'Saved. Whether it is sold out stays as it was.' })
  @ApiConflictResponse({ description: 'This name exists in the category.' })
  async updateProduct(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(saveProductSchema)) body: SaveProduct,
  ): Promise<void> {
    await this.catalog.updateProduct(tenant, id, body);
  }

  @Put('products/:id/sold-out')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(soldOutSchema)
  @ApiNoContentResponse({ description: 'Saved, and on its way to the screens without publishing.' })
  async setSoldOut(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(soldOutSchema)) { soldOut }: SoldOut,
  ): Promise<void> {
    await this.catalog.setSoldOut(tenant, id, soldOut);
  }

  @Delete('products/:id')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async removeProduct(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.catalog.removeProduct(tenant, id);
  }

  @Post('promotions')
  @RequireFeature('promotions')
  @RequirePermission('content:manage')
  @ApiZodBody(savePromotionSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(createdSchema) })
  @ApiConflictResponse({ description: 'There are too many promotions.' })
  createPromotion(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(savePromotionSchema)) body: SavePromotion,
  ): Promise<Created> {
    return this.promotions.create(tenant, body);
  }

  @Put('promotions/:id')
  @RequireFeature('promotions')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(savePromotionSchema)
  @ApiNoContentResponse()
  async updatePromotion(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(savePromotionSchema)) body: SavePromotion,
  ): Promise<void> {
    await this.promotions.update(tenant, id, body);
  }

  @Delete('promotions/:id')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async removePromotion(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.promotions.remove(tenant, id);
  }
}
