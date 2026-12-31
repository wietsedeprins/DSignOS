import {
  type SaveTrigger,
  saveTriggerSchema,
  type Trigger,
  triggerSchema,
  triggersSchema,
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
import {
  CurrentTenant,
  RequirePermission,
  type TenantContext,
  RequireFeature,
} from '../identity/access.js';
import { ApiZodBody, idPipe, ZodPipe } from '../validation.js';
import { TriggersService } from './triggers.service.js';

const savePipe = new ZodPipe(saveTriggerSchema);
const REFUSED = { description: 'This content was never published, or there are too many buttons.' };

/** What a screen shows when somebody presses a button or a sensor notices something. */
@ApiTags('buttons and sensors')
@Controller('triggers')
export class TriggersController {
  constructor(private readonly triggers: TriggersService) {}

  @Get()
  @RequirePermission('schedules:read')
  @ApiOkResponse({ description: 'All of them, by name.', schema: toOpenApiSchema(triggersSchema) })
  list(@CurrentTenant() { tenantId }: TenantContext): Promise<Trigger[]> {
    return this.triggers.list(tenantId);
  }

  @Post()
  @RequireFeature('interactive')
  @RequirePermission('schedules:manage')
  @ApiZodBody(saveTriggerSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(triggerSchema) })
  @ApiConflictResponse(REFUSED)
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(savePipe) body: SaveTrigger,
  ): Promise<Trigger> {
    return this.triggers.create(tenant, body);
  }

  @Put(':id')
  @RequireFeature('interactive')
  @RequirePermission('schedules:manage')
  @ApiZodBody(saveTriggerSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(triggerSchema) })
  @ApiConflictResponse(REFUSED)
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(savePipe) body: SaveTrigger,
  ): Promise<Trigger> {
    return this.triggers.update(tenant, id, body);
  }

  @Delete(':id')
  @RequirePermission('schedules:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.triggers.remove(tenant, id);
  }
}
