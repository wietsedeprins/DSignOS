import {
  type Advertiser,
  advertiserSchema,
  type CreateAdvertiser,
  createAdvertiserSchema,
  type JudgeAdvertiser,
  judgeAdvertiserSchema,
  type Page,
  type PageQuery,
  pageSchema,
  type UpdateAdvertiser,
  updateAdvertiserSchema,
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
import {
  CurrentTenant,
  RequirePermission,
  type TenantContext,
  RequireFeature,
} from '../identity/access.js';
import { ApiPageQuery, ApiZodBody, idPipe, pagePipe, ZodPipe } from '../validation.js';
import { AdvertisersService } from './advertisers.service.js';

@ApiTags('advertising')
@Controller('advertisers')
export class AdvertisersController {
  constructor(private readonly advertisers: AdvertisersService) {}

  @Get()
  @RequirePermission('ads:read')
  @ApiPageQuery()
  @ApiOkResponse({ schema: toOpenApiSchema(pageSchema(advertiserSchema)) })
  list(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(pagePipe) query: PageQuery,
  ): Promise<Page<Advertiser>> {
    return this.advertisers.list(tenantId, query);
  }

  @Post()
  @RequireFeature('ads')
  @RequirePermission('ads:manage')
  @ApiZodBody(createAdvertiserSchema)
  @ApiCreatedResponse({
    description: 'Approved at once when the user has the permission `ads:approve`.',
    schema: toOpenApiSchema(advertiserSchema),
  })
  @ApiConflictResponse({ description: 'This name is taken.' })
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(createAdvertiserSchema)) body: CreateAdvertiser,
  ): Promise<Advertiser> {
    return this.advertisers.create(tenant, body);
  }

  @Patch(':id')
  @RequireFeature('ads')
  @RequirePermission('ads:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(updateAdvertiserSchema)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'This name is taken.' })
  async update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updateAdvertiserSchema)) body: UpdateAdvertiser,
  ): Promise<void> {
    await this.advertisers.update(tenant, id, body);
  }

  @Put(':id/status')
  @RequirePermission('ads:approve')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(judgeAdvertiserSchema)
  @ApiNoContentResponse({ description: 'Nothing of a blocked advertiser plays.' })
  async judge(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(judgeAdvertiserSchema)) body: JudgeAdvertiser,
  ): Promise<void> {
    await this.advertisers.judge(tenant, id, body);
  }

  @Delete(':id')
  @RequirePermission('ads:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'It still has campaigns.' })
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.advertisers.remove(tenant, id);
  }
}
