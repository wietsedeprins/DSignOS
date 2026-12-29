import {
  type ImportPhoto,
  importPhotoSchema,
  type Media,
  mediaSchema,
  type PhotoPage,
  photoPageSchema,
  type PhotoQuery,
  photoQuerySchema,
} from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiOkResponse,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiZodBody, ZodPipe } from '../validation.js';
import { PhotosService } from './photos.service.js';

@ApiTags('photos')
@Controller('photos')
export class PhotosController {
  constructor(private readonly photos: PhotosService) {}

  /** Free photos of Pexels. Only for whoever can also add them. */
  @Get()
  @RequirePermission('media:manage')
  @ApiQuery({ name: 'search', schema: { type: 'string', minLength: 2, maxLength: 100 } })
  @ApiQuery({
    name: 'orientation',
    required: false,
    enum: photoQuerySchema.shape.orientation.unwrap().options,
  })
  @ApiQuery({ name: 'page', required: false, schema: { type: 'integer', minimum: 1, default: 1 } })
  @ApiOkResponse({ schema: toOpenApiSchema(photoPageSchema) })
  @ApiTooManyRequestsResponse()
  @ApiServiceUnavailableResponse({ description: 'No key is set, or Pexels does not answer.' })
  search(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(new ZodPipe(photoQuerySchema)) query: PhotoQuery,
  ): Promise<PhotoPage> {
    return this.photos.search(tenantId, query);
  }

  @Post('import')
  @RequirePermission('media:manage')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiZodBody(importPhotoSchema)
  @ApiAcceptedResponse({
    description: 'A copy is in the media library and will be checked.',
    schema: toOpenApiSchema(mediaSchema),
  })
  @ApiServiceUnavailableResponse()
  import(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(importPhotoSchema)) body: ImportPhoto,
  ): Promise<Media> {
    return this.photos.import(tenant, body);
  }
}
