import {
  type SaveMoment,
  saveMomentSchema,
  type Moment,
  momentSchema,
  momentsSchema,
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
import { MomentsService } from './moments.service.js';

const savePipe = new ZodPipe(saveMomentSchema);
const REFUSED = { description: 'There are too many moments.' };

/** Hours in which televisions sound different or show another device. */
@ApiTags('moments')
@Controller('moments')
export class MomentsController {
  constructor(private readonly moments: MomentsService) {}

  @Get()
  @RequirePermission('schedules:read')
  @ApiOkResponse({ description: 'All of them, by name.', schema: toOpenApiSchema(momentsSchema) })
  list(@CurrentTenant() { tenantId }: TenantContext): Promise<Moment[]> {
    return this.moments.list(tenantId);
  }

  @Post()
  @RequirePermission('schedules:manage')
  @ApiZodBody(saveMomentSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(momentSchema) })
  @ApiConflictResponse(REFUSED)
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(savePipe) body: SaveMoment,
  ): Promise<Moment> {
    return this.moments.create(tenant, body);
  }

  @Put(':id')
  @RequirePermission('schedules:manage')
  @ApiZodBody(saveMomentSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(momentSchema) })
  @ApiConflictResponse(REFUSED)
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(savePipe) body: SaveMoment,
  ): Promise<Moment> {
    return this.moments.update(tenant, id, body);
  }

  @Delete(':id')
  @RequirePermission('schedules:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.moments.remove(tenant, id);
  }
}
