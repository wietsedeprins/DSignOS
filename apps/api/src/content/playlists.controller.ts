import {
  type CreatePlaylist,
  createPlaylistSchema,
  type Page,
  type PageQuery,
  pageSchema,
  type Playlist,
  type PlaylistDetail,
  playlistDetailSchema,
  playlistSchema,
  type UpdatePlaylist,
  updatePlaylistSchema,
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
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiPageQuery, ApiZodBody, idPipe, pagePipe, ZodPipe } from '../validation.js';
import { PlaylistsService } from './playlists.service.js';

@ApiTags('playlists')
@Controller('playlists')
export class PlaylistsController {
  constructor(private readonly playlists: PlaylistsService) {}

  @Get()
  @RequirePermission('content:read')
  @ApiPageQuery()
  @ApiOkResponse({ schema: toOpenApiSchema(pageSchema(playlistSchema)) })
  list(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(pagePipe) query: PageQuery,
  ): Promise<Page<Playlist>> {
    return this.playlists.list(tenantId, query);
  }

  @Get(':id')
  @RequirePermission('content:read')
  @ApiOkResponse({ schema: toOpenApiSchema(playlistDetailSchema) })
  get(
    @CurrentTenant() { tenantId }: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<PlaylistDetail> {
    return this.playlists.get(tenantId, id);
  }

  @Post()
  @RequirePermission('content:manage')
  @ApiZodBody(createPlaylistSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(playlistSchema) })
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(createPlaylistSchema)) body: CreatePlaylist,
  ): Promise<Playlist> {
    return this.playlists.create(tenant, body);
  }

  @Patch(':id')
  @RequirePermission('content:manage')
  @ApiZodBody(updatePlaylistSchema)
  @ApiOkResponse({
    description: 'The draft was changed. Screens show it after publishing.',
    schema: toOpenApiSchema(playlistDetailSchema),
  })
  @ApiConflictResponse({
    description: 'The playlist would end up in itself, or a layout in a layout.',
  })
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updatePlaylistSchema)) body: UpdatePlaylist,
  ): Promise<PlaylistDetail> {
    return this.playlists.update(tenant, id, body);
  }

  @Post(':id/publish')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: 'The draft is now what screens show. Safe to repeat.',
    schema: toOpenApiSchema(playlistDetailSchema),
  })
  @ApiConflictResponse({
    description:
      'The playlist holds nothing, or a playlist, layout or app in it was never published.',
  })
  publish(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<PlaylistDetail> {
    return this.playlists.publish(tenant, id);
  }

  @Delete(':id')
  @RequirePermission('content:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiConflictResponse({
    description: 'A layout, another playlist, a schedule or a default uses it.',
  })
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.playlists.remove(tenant, id);
  }
}
