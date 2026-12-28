import {
  programSchema,
  type ProgramSegment,
  type RangeQuery,
  rangeQuerySchema,
} from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { idPipe, ZodPipe } from '../validation.js';
import { ProgramService } from './program.service.js';

@ApiTags('schedules')
@Controller('players/:id/program')
export class ProgramController {
  constructor(private readonly program: ProgramService) {}

  /** Without gaps from `from` to `to`, at most 32 days. */
  @Get()
  @RequirePermission('schedules:read')
  @ApiQuery({ name: 'from', schema: { type: 'string', format: 'date-time' } })
  @ApiQuery({ name: 'to', schema: { type: 'string', format: 'date-time' } })
  @ApiOkResponse({
    description: 'What this screen plays, after deciding which of everything planned wins.',
    schema: toOpenApiSchema(programSchema),
  })
  get(
    @CurrentTenant() { tenantId }: TenantContext,
    @Param('id', idPipe) id: string,
    @Query(new ZodPipe(rangeQuerySchema)) query: RangeQuery,
  ): Promise<ProgramSegment[]> {
    return this.program.forPlayer(tenantId, id, query);
  }
}
