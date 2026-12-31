import {
  type AddCreative,
  addCreativeSchema,
  type Campaign,
  type CampaignDetail,
  campaignDetailSchema,
  campaignSchema,
  type CampaignStep,
  campaignStepSchema,
  type CreateCampaign,
  createCampaignSchema,
  type JudgeCreative,
  judgeCreativeSchema,
  type Page,
  type PageQuery,
  pageSchema,
  type SaveBooking,
  saveBookingSchema,
  type UpdateCampaign,
  updateCampaignSchema,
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
  ApiForbiddenResponse,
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
import { BookingsService } from './bookings.service.js';
import { CampaignsService } from './campaigns.service.js';
import { CreativesService } from './creatives.service.js';

const DETAIL = { schema: toOpenApiSchema(campaignDetailSchema) };
const PLAYED = { description: 'It has been played already, so it stays for the reports.' };
const APPROVED = {
  description: 'After approval, changing a booking needs the permission `ads:approve`.',
};

/** Every change answers with the whole campaign, because warnings can change with it. */
@ApiTags('advertising')
@Controller('ad-campaigns')
export class CampaignsController {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly creatives: CreativesService,
    private readonly bookings: BookingsService,
  ) {}

  @Get()
  @RequirePermission('ads:read')
  @ApiPageQuery()
  @ApiOkResponse({ schema: toOpenApiSchema(pageSchema(campaignSchema)) })
  list(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(pagePipe) query: PageQuery,
  ): Promise<Page<Campaign>> {
    return this.campaigns.list(tenantId, query);
  }

  @Get(':id')
  @RequirePermission('ads:read')
  @ApiOkResponse(DETAIL)
  get(
    @CurrentTenant() { tenantId }: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<CampaignDetail> {
    return this.campaigns.get(tenantId, id);
  }

  @Post()
  @RequireFeature('ads')
  @RequirePermission('ads:manage')
  @ApiZodBody(createCampaignSchema)
  @ApiCreatedResponse(DETAIL)
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(createCampaignSchema)) body: CreateCampaign,
  ): Promise<CampaignDetail> {
    return this.campaigns.create(tenant, body);
  }

  @Patch(':id')
  @RequireFeature('ads')
  @RequirePermission('ads:manage')
  @ApiZodBody(updateCampaignSchema)
  @ApiOkResponse(DETAIL)
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updateCampaignSchema)) body: UpdateCampaign,
  ): Promise<CampaignDetail> {
    return this.campaigns.update(tenant, id, body);
  }

  @Post(':id/steps')
  @RequirePermission('ads:manage')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(campaignStepSchema)
  @ApiOkResponse(DETAIL)
  @ApiForbiddenResponse({
    description: 'Approving and rejecting need the permission `ads:approve`.',
  })
  @ApiConflictResponse({
    description: 'Not possible in the current status, or without a booking and a creative.',
  })
  take(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(campaignStepSchema)) body: CampaignStep,
  ): Promise<CampaignDetail> {
    return this.campaigns.take(tenant, id, body);
  }

  @Delete(':id')
  @RequirePermission('ads:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'It is approved, or has been played already.' })
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.campaigns.remove(tenant, id);
  }

  @Post(':id/creatives')
  @RequireFeature('ads')
  @RequirePermission('ads:manage')
  @ApiZodBody(addCreativeSchema)
  @ApiCreatedResponse({ ...DETAIL, description: 'Added. It plays only after approval.' })
  @ApiConflictResponse({ description: 'This media is already in the campaign.' })
  async addCreative(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(addCreativeSchema)) body: AddCreative,
  ): Promise<CampaignDetail> {
    await this.creatives.add(tenant, id, body);
    return this.campaigns.get(tenant.tenantId, id);
  }

  @Put(':id/creatives/:creativeId/status')
  @RequirePermission('ads:approve')
  @ApiZodBody(judgeCreativeSchema)
  @ApiOkResponse(DETAIL)
  async judgeCreative(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) campaignId: string,
    @Param('creativeId', idPipe) id: string,
    @Body(new ZodPipe(judgeCreativeSchema)) body: JudgeCreative,
  ): Promise<CampaignDetail> {
    await this.creatives.judge(tenant, { campaignId, id }, body);
    return this.campaigns.get(tenant.tenantId, campaignId);
  }

  @Delete(':id/creatives/:creativeId')
  @RequirePermission('ads:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse(PLAYED)
  async removeCreative(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) campaignId: string,
    @Param('creativeId', idPipe) id: string,
  ): Promise<void> {
    await this.creatives.remove(tenant, { campaignId, id });
  }

  @Post(':id/bookings')
  @RequireFeature('ads')
  @RequirePermission('ads:manage')
  @ApiZodBody(saveBookingSchema)
  @ApiCreatedResponse(DETAIL)
  @ApiForbiddenResponse(APPROVED)
  async addBooking(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(saveBookingSchema)) body: SaveBooking,
  ): Promise<CampaignDetail> {
    await this.bookings.create(tenant, id, body);
    return this.campaigns.get(tenant.tenantId, id);
  }

  @Put(':id/bookings/:bookingId')
  @RequireFeature('ads')
  @RequirePermission('ads:manage')
  @ApiZodBody(saveBookingSchema)
  @ApiOkResponse(DETAIL)
  @ApiForbiddenResponse(APPROVED)
  async replaceBooking(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) campaignId: string,
    @Param('bookingId', idPipe) id: string,
    @Body(new ZodPipe(saveBookingSchema)) body: SaveBooking,
  ): Promise<CampaignDetail> {
    await this.bookings.replace(tenant, { campaignId, id }, body);
    return this.campaigns.get(tenant.tenantId, campaignId);
  }

  @Delete(':id/bookings/:bookingId')
  @RequirePermission('ads:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiForbiddenResponse(APPROVED)
  @ApiConflictResponse(PLAYED)
  async removeBooking(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) campaignId: string,
    @Param('bookingId', idPipe) id: string,
  ): Promise<void> {
    await this.bookings.remove(tenant, { campaignId, id });
  }
}
