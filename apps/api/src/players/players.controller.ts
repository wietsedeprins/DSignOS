import {
  type CreatePlayer,
  createPlayerSchema,
  type MeasurementQuery,
  measurementQuerySchema,
  type Measurements,
  measurementsSchema,
  type Page,
  type PageQuery,
  pageSchema,
  type PairRequest,
  pairRequestSchema,
  type Player,
  type PlayerCommand,
  playerCommandSchema,
  type PlayerDetail,
  playerDetailSchema,
  playerSchema,
  type PlayerVersion,
  playerVersionsSchema,
  type RequestCommand,
  requestCommandSchema,
  type Rollback,
  rollbackSchema,
  type UpdatePlayer,
  updatePlayerSchema,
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
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiPageQuery, ApiZodBody, idPipe, pagePipe, ZodPipe } from '../validation.js';
import { CommandsService } from './commands.service.js';
import { MeasurementsService } from './measurements.service.js';
import { PlayersService } from './players.service.js';
import { VersionsService } from './versions.service.js';

@ApiTags('players')
@Controller('players')
export class PlayersController {
  constructor(
    private readonly players: PlayersService,
    private readonly commands: CommandsService,
    private readonly versions: VersionsService,
    private readonly measurements: MeasurementsService,
  ) {}

  @Get()
  @RequirePermission('players:read')
  @ApiPageQuery()
  @ApiOkResponse({ schema: toOpenApiSchema(pageSchema(playerSchema)) })
  list(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(pagePipe) query: PageQuery,
  ): Promise<Page<Player>> {
    return this.players.list(tenantId, query);
  }

  @Get(':id')
  @RequirePermission('players:read')
  @ApiOkResponse({ schema: toOpenApiSchema(playerDetailSchema) })
  get(
    @CurrentTenant() { tenantId }: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<PlayerDetail> {
    return this.players.get(tenantId, id);
  }

  @Get(':id/measurements')
  @RequirePermission('players:read')
  @ApiQuery({
    name: 'hours',
    required: false,
    schema: { type: 'string', enum: ['24', '168', '720'], default: '24' },
  })
  @ApiOkResponse({ schema: toOpenApiSchema(measurementsSchema) })
  listMeasurements(
    @CurrentTenant() { tenantId }: TenantContext,
    @Param('id', idPipe) id: string,
    @Query(new ZodPipe(measurementQuerySchema)) query: MeasurementQuery,
  ): Promise<Measurements> {
    return this.measurements.list(tenantId, id, query);
  }

  @Get(':id/versions')
  @RequirePermission('players:read')
  @ApiOkResponse({
    description: 'What the player got before, newest first. The last 20 are kept.',
    schema: toOpenApiSchema(playerVersionsSchema),
  })
  listVersions(
    @CurrentTenant() { tenantId }: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<PlayerVersion[]> {
    return this.versions.list(tenantId, id);
  }

  @Post(':id/rollback')
  @RequirePermission('players:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(rollbackSchema)
  @ApiNoContentResponse({
    description:
      'The player shows the contents of this version until the rollback ends. Only an emergency or a takeover still gets through.',
  })
  @ApiBadRequestResponse({ description: 'Some of its media was deleted.' })
  @ApiConflictResponse({ description: 'This version holds nothing to show.' })
  async rollBack(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(rollbackSchema)) { version }: Rollback,
  ): Promise<void> {
    await this.versions.rollBack(tenant, id, version);
  }

  @Delete(':id/rollback')
  @RequirePermission('players:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'The player follows what is planned again.' })
  async endRollback(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.versions.release(tenant, id);
  }

  @Post()
  @RequirePermission('players:manage')
  @ApiZodBody(createPlayerSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(playerSchema) })
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(createPlayerSchema)) body: CreatePlayer,
  ): Promise<Player> {
    return this.players.create(tenant, body);
  }

  @Patch(':id')
  @RequirePermission('players:manage')
  @ApiZodBody(updatePlayerSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(playerSchema) })
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updatePlayerSchema)) body: UpdatePlayer,
  ): Promise<Player> {
    return this.players.update(tenant, id, body);
  }

  @Delete(':id')
  @RequirePermission('players:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Deleted. Its device loses access.' })
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.players.remove(tenant, id);
  }

  @Post(':id/pair')
  @RequirePermission('players:manage')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(pairRequestSchema)
  @ApiOkResponse({
    description: 'The device that shows this code now has access, instead of an earlier device.',
    schema: toOpenApiSchema(playerSchema),
  })
  @ApiBadRequestResponse({ description: 'The code is wrong, used or expired.' })
  @ApiTooManyRequestsResponse({ description: 'Too many attempts in this hour.' })
  pair(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(pairRequestSchema)) body: PairRequest,
  ): Promise<Player> {
    return this.players.pair(tenant, id, body);
  }

  @Delete(':id/credential')
  @RequirePermission('players:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description: 'The device loses access at once.',
  })
  async revokeAccess(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.players.revokeAccess(tenant, id);
  }

  @Post(':id/commands')
  @RequirePermission('players:manage')
  @ApiZodBody(requestCommandSchema)
  @ApiCreatedResponse({
    description: 'Queued. The player gets it with its next heartbeat, within 15 minutes.',
    schema: toOpenApiSchema(playerCommandSchema),
  })
  @ApiConflictResponse({ description: 'The player is not paired, or this is already waiting.' })
  @ApiTooManyRequestsResponse({ description: 'Too many commands in this hour.' })
  requestCommand(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(requestCommandSchema)) body: RequestCommand,
  ): Promise<PlayerCommand> {
    return this.commands.forPlayer(tenant, id, body);
  }
}
