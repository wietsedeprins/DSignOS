import {
  type CommandResult,
  commandResultSchema,
  type DeviceCredential,
  deviceCredentialSchema,
  type Heartbeat,
  type HeartbeatReply,
  heartbeatReplySchema,
  heartbeatSchema,
  type PairingOffer,
  pairingOfferSchema,
  type PlaybackBatch,
  playbackBatchSchema,
  type PlaybackReceipt,
  playbackReceiptSchema,
  type ServerTime,
  serverTimeSchema,
} from '@dsignos/contracts';
import {
  type AppFeedsReply,
  appFeedsReplySchema,
  MAX_MANIFEST_VERSION,
  type ManifestReply,
  manifestReplySchema,
} from '@dsignos/player-protocol';
import { Public, toOpenApiSchema } from '@dsignos/server-kit';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentPlayer, type PlayerContext, RequirePlayer } from '../identity/access.js';
import { ApiIdempotencyKey, ApiZodBody, IdempotencyKey, idPipe, ZodPipe } from '../validation.js';
import { DevicesService } from './devices.service.js';
import { ManifestsService } from './manifests.service.js';
import { PlaybackService } from './playback.service.js';
import { ScreenshotsService } from './screenshots.service.js';

const manifestQuerySchema = z.strictObject({
  have: z.coerce.number().int().min(1).max(MAX_MANIFEST_VERSION).optional(),
});

const feedsQuerySchema = z.strictObject({
  have: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});

/** Endpoints for the player software. The dashboard does not use these. */
@ApiTags('player software')
@Controller('players')
@RequirePlayer()
export class DevicesController {
  constructor(
    private readonly devices: DevicesService,
    private readonly manifests: ManifestsService,
    private readonly playback: PlaybackService,
    private readonly screenshots: ScreenshotsService,
  ) {}

  @Post('pairing-codes')
  @Public()
  @ApiCreatedResponse({
    description:
      'For a device without access: show the code and store the credential. Heartbeats answer 401 until somebody enters the code in the dashboard. After expiresInSeconds, ask for a new one.',
    schema: toOpenApiSchema(pairingOfferSchema),
  })
  @ApiTooManyRequestsResponse({ description: 'Too many codes for this address.' })
  offerPairing(@Ip() ip: string): Promise<PairingOffer> {
    return this.devices.offerPairing(ip);
  }

  @Post('heartbeat')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(heartbeatSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(heartbeatReplySchema) })
  @ApiConflictResponse({
    description:
      'sentAt is not newer than the last heartbeat, or differs more than 5 minutes from the Date header of this answer. Correct the clock and send a new one.',
  })
  heartbeat(
    @CurrentPlayer() player: PlayerContext,
    @Body(new ZodPipe(heartbeatSchema)) body: Heartbeat,
  ): Promise<HeartbeatReply> {
    return this.devices.heartbeat(player, body);
  }

  @Get('manifest')
  @ApiQuery({
    name: 'have',
    required: false,
    description: 'The version that the player shows. Leave it out to get the manifest anyway.',
    schema: { type: 'integer', minimum: 1, maximum: MAX_MANIFEST_VERSION },
  })
  @ApiOkResponse({
    description:
      'What this player shows, now and later. Check the signature, get every file, and only then switch over.',
    schema: toOpenApiSchema(manifestReplySchema),
  })
  manifest(
    @CurrentPlayer() player: PlayerContext,
    @Query(new ZodPipe(manifestQuerySchema)) { have }: z.infer<typeof manifestQuerySchema>,
  ): Promise<ManifestReply> {
    return this.manifests.forPlayer(player, have);
  }

  @Get('app-data')
  @ApiQuery({
    name: 'have',
    required: false,
    description: 'The digest of the data that the player has.',
    schema: { type: 'string' },
  })
  @ApiOkResponse({
    description:
      'What the server fetched for the apps in the manifest, such as the weather. Check the signature before using it.',
    schema: toOpenApiSchema(appFeedsReplySchema),
  })
  appData(
    @CurrentPlayer() player: PlayerContext,
    @Query(new ZodPipe(feedsQuerySchema)) { have }: z.infer<typeof feedsQuerySchema>,
  ): Promise<AppFeedsReply> {
    return this.manifests.feedsForPlayer(player, have);
  }

  @Get('time')
  @ApiOkResponse({
    description:
      'The clock of the server in milliseconds, for screens that play in sync. Ask several times and use the fastest answer.',
    schema: toOpenApiSchema(serverTimeSchema),
  })
  @ApiTooManyRequestsResponse({ description: 'Asked too often.' })
  time(@CurrentPlayer() player: PlayerContext): Promise<ServerTime> {
    return this.devices.time(player);
  }

  @Post('events/playback')
  @HttpCode(HttpStatus.OK)
  @ApiIdempotencyKey()
  @ApiZodBody(playbackBatchSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(playbackReceiptSchema) })
  storePlayback(
    @CurrentPlayer() player: PlayerContext,
    @IdempotencyKey() key: string,
    @Body(new ZodPipe(playbackBatchSchema)) body: PlaybackBatch,
  ): Promise<PlaybackReceipt> {
    return this.playback.store(player, key, body);
  }

  @Post('credential')
  @ApiCreatedResponse({
    description: 'A new credential. The current one works until the new one is used.',
    schema: toOpenApiSchema(deviceCredentialSchema),
  })
  rotate(@CurrentPlayer() player: PlayerContext): Promise<DeviceCredential> {
    return this.devices.rotate(player);
  }

  @Put('commands/:id/screenshot')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiConsumes('image/jpeg')
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  @ApiNoContentResponse({ description: 'Stored. Acknowledge the command after this.' })
  @ApiConflictResponse({ description: 'Nobody is waiting for this screenshot.' })
  async storeScreenshot(
    @CurrentPlayer() player: PlayerContext,
    @Param('id', idPipe) id: string,
    @Req() request: Request,
  ): Promise<void> {
    // Express leaves a picture alone, so the bytes are still to be read, after the access check.
    await this.screenshots.store(player, id, request as AsyncIterable<Buffer>);
  }

  @Post('commands/:id/ack')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(commandResultSchema)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'The command was withdrawn, or had another result.' })
  async acknowledge(
    @CurrentPlayer() player: PlayerContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(commandResultSchema)) body: CommandResult,
  ): Promise<void> {
    await this.devices.acknowledge(player, id, body);
  }
}
