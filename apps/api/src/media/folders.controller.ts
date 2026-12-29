import {
  type MediaFolder,
  mediaFolderSchema,
  mediaFoldersSchema,
  type SaveMediaFolder,
  saveMediaFolderSchema,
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
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiZodBody, idPipe, ZodPipe } from '../validation.js';
import { FoldersService } from './folders.service.js';

@ApiTags('media')
@Controller('media-folders')
export class FoldersController {
  constructor(private readonly folders: FoldersService) {}

  /** All of them, at every level. */
  @Get()
  @RequirePermission('media:read')
  @ApiOkResponse({ schema: toOpenApiSchema(mediaFoldersSchema) })
  list(@CurrentTenant() { tenantId }: TenantContext): Promise<MediaFolder[]> {
    return this.folders.list(tenantId);
  }

  @Post()
  @RequirePermission('media:manage')
  @ApiZodBody(saveMediaFolderSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(mediaFolderSchema) })
  @ApiConflictResponse({ description: 'There is a folder with this name here already.' })
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(saveMediaFolderSchema)) body: SaveMediaFolder,
  ): Promise<MediaFolder> {
    return this.folders.create(tenant, body);
  }

  /** Another name, or another folder around it. */
  @Put(':id')
  @RequirePermission('media:manage')
  @ApiZodBody(saveMediaFolderSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(mediaFolderSchema) })
  @ApiConflictResponse({ description: 'There is a folder with this name there already.' })
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(saveMediaFolderSchema)) body: SaveMediaFolder,
  ): Promise<MediaFolder> {
    return this.folders.update(tenant, id, body);
  }

  @Delete(':id')
  @RequirePermission('media:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'It is not empty. Archived media counts too.' })
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.folders.remove(tenant, id);
  }
}
