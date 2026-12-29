import {
  type CreateMedia,
  createMediaSchema,
  type Media,
  type MediaDetail,
  mediaDetailSchema,
  mediaKindSchema,
  type MediaQuery,
  mediaQuerySchema,
  mediaSchema,
  mediaTagsSchema,
  type MediaUpload,
  type MoveMedia,
  moveMediaSchema,
  mediaUploadSchema,
  type Page,
  pageSchema,
  type UpdateMedia,
  updateMediaSchema,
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
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiPageQuery, ApiZodBody, idPipe, ZodPipe } from '../validation.js';
import { MediaService } from './media.service.js';

@ApiTags('media')
@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  /** Newest first. Uploads that have not arrived yet are left out. */
  @Get()
  @RequirePermission('media:read')
  @ApiPageQuery()
  @ApiQuery({ name: 'search', required: false, schema: { type: 'string', maxLength: 120 } })
  @ApiQuery({ name: 'tag', required: false, schema: { type: 'string', maxLength: 40 } })
  @ApiQuery({ name: 'kind', required: false, enum: mediaKindSchema.options })
  @ApiQuery({
    name: 'folder',
    required: false,
    description: 'The id of a folder, or `none` for what is in no folder.',
    schema: { type: 'string' },
  })
  @ApiQuery({ name: 'archived', required: false, schema: { type: 'boolean', default: false } })
  @ApiOkResponse({ schema: toOpenApiSchema(pageSchema(mediaSchema)) })
  list(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(new ZodPipe(mediaQuerySchema)) query: MediaQuery,
  ): Promise<Page<Media>> {
    return this.media.list(tenantId, query);
  }

  @Get('tags')
  @RequirePermission('media:read')
  @ApiOkResponse({ schema: toOpenApiSchema(mediaTagsSchema) })
  tags(@CurrentTenant() { tenantId }: TenantContext): Promise<string[]> {
    return this.media.tags(tenantId);
  }

  @Get(':id')
  @RequirePermission('media:read')
  @ApiOkResponse({ schema: toOpenApiSchema(mediaDetailSchema) })
  get(
    @CurrentTenant() { tenantId }: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<MediaDetail> {
    return this.media.get(tenantId, id);
  }

  @Post()
  @RequirePermission('media:manage')
  @ApiZodBody(createMediaSchema)
  @ApiCreatedResponse({
    description: 'Send the file to the signed address, and then call `complete`.',
    schema: toOpenApiSchema(mediaUploadSchema),
  })
  @ApiTooManyRequestsResponse()
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(createMediaSchema)) body: CreateMedia,
  ): Promise<MediaUpload> {
    return this.media.create(tenant, body);
  }

  @Post('move')
  @RequirePermission('media:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(moveMediaSchema)
  @ApiNoContentResponse()
  async move(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(moveMediaSchema)) body: MoveMedia,
  ): Promise<void> {
    await this.media.move(tenant, body);
  }

  @Post(':id/complete')
  @RequirePermission('media:manage')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiAcceptedResponse({
    description: 'The file has arrived and will be checked. Also the answer when repeated.',
    schema: toOpenApiSchema(mediaSchema),
  })
  @ApiConflictResponse({ description: 'The file has not arrived completely.' })
  complete(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<Media> {
    return this.media.completeUpload(tenant, id);
  }

  @Post(':id/retry')
  @RequirePermission('media:manage')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiAcceptedResponse({ schema: toOpenApiSchema(mediaSchema) })
  @ApiConflictResponse({ description: 'Checking this media did not fail.' })
  retry(@CurrentTenant() tenant: TenantContext, @Param('id', idPipe) id: string): Promise<Media> {
    return this.media.retry(tenant, id);
  }

  @Patch(':id')
  @RequirePermission('media:manage')
  @ApiZodBody(updateMediaSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(mediaSchema) })
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updateMediaSchema)) body: UpdateMedia,
  ): Promise<Media> {
    return this.media.update(tenant, id, body);
  }

  @Delete(':id')
  @RequirePermission('media:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({
    description: 'It is used in content or the house style, or screens still show it.',
  })
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.media.remove(tenant, id);
  }
}
