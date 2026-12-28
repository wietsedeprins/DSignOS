import {
  type CommandResult,
  commandResultSchema,
  type DeviceCredential,
  deviceCredentialSchema,
  type Heartbeat,
  type HeartbeatReply,
  heartbeatReplySchema,
  heartbeatSchema,
  type PairRequest,
  pairRequestSchema,
} from '@dsignos/contracts';
import { Public, toOpenApiSchema } from '@dsignos/server-kit';
import { Body, Controller, HttpCode, HttpStatus, Ip, Param, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { CurrentPlayer, type PlayerContext, RequirePlayer } from '../identity/access.js';
import { ApiZodBody, idPipe, ZodPipe } from '../validation.js';
import { DevicesService } from './devices.service.js';

/** Endpoints for the player software. The dashboard does not use these. */
@ApiTags('player software')
@Controller('players')
@RequirePlayer()
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Post('pair')
  @Public()
  @ApiZodBody(pairRequestSchema)
  @ApiCreatedResponse({
    description:
      'The credential of this device, shown once. It replaces that of an earlier device.',
    schema: toOpenApiSchema(deviceCredentialSchema),
  })
  @ApiBadRequestResponse({ description: 'The code is wrong, used or expired.' })
  @ApiTooManyRequestsResponse({ description: 'Too many attempts.' })
  pair(
    @Body(new ZodPipe(pairRequestSchema)) body: PairRequest,
    @Ip() ip: string,
  ): Promise<DeviceCredential> {
    return this.devices.pair(body, ip);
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

  @Post('credential')
  @ApiCreatedResponse({
    description: 'A new credential. The current one works until the new one is used.',
    schema: toOpenApiSchema(deviceCredentialSchema),
  })
  rotate(@CurrentPlayer() player: PlayerContext): Promise<DeviceCredential> {
    return this.devices.rotate(player);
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
