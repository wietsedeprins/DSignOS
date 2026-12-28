import {
  type CalendarEntry,
  type CalendarQuery,
  calendarQuerySchema,
  calendarSchema,
  type CheckSchedule,
  checkScheduleSchema,
  type Page,
  type PageQuery,
  pageSchema,
  type SaveSchedule,
  saveScheduleSchema,
  type Schedule,
  type ScheduleCheck,
  scheduleCheckSchema,
  type ScheduleDetail,
  scheduleDetailSchema,
  scheduleSchema,
  type UpdateSchedule,
  updateScheduleSchema,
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
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiPageQuery, ApiZodBody, idPipe, pagePipe, ZodPipe } from '../validation.js';
import { SchedulesService } from './schedules.service.js';

const EMERGENCY = { description: 'An emergency needs the permission `emergency:manage`.' };
const UNPUBLISHED = { description: 'This content was never published.' };

@ApiTags('schedules')
@Controller('schedules')
export class SchedulesController {
  constructor(private readonly schedules: SchedulesService) {}

  @Get()
  @RequirePermission('schedules:read')
  @ApiPageQuery()
  @ApiOkResponse({ schema: toOpenApiSchema(pageSchema(scheduleSchema)) })
  list(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(pagePipe) query: PageQuery,
  ): Promise<Page<Schedule>> {
    return this.schedules.list(tenantId, query);
  }

  /** Every time that something is planned, at most 32 days at once. */
  @Get('calendar')
  @RequirePermission('schedules:read')
  @ApiQuery({ name: 'from', schema: { type: 'string', format: 'date-time' } })
  @ApiQuery({ name: 'to', schema: { type: 'string', format: 'date-time' } })
  @ApiQuery({ name: 'playerId', required: false, schema: { type: 'string', format: 'uuid' } })
  @ApiOkResponse({ schema: toOpenApiSchema(calendarSchema) })
  calendar(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(new ZodPipe(calendarQuerySchema)) query: CalendarQuery,
  ): Promise<CalendarEntry[]> {
    return this.schedules.calendar(tenantId, query);
  }

  @Get(':id')
  @RequirePermission('schedules:read')
  @ApiOkResponse({ schema: toOpenApiSchema(scheduleDetailSchema) })
  get(
    @CurrentTenant() { tenantId }: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<ScheduleDetail> {
    return this.schedules.get(tenantId, id);
  }

  @Post('check')
  @RequirePermission('schedules:manage')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(checkScheduleSchema)
  @ApiOkResponse({
    description: 'Warnings about a schedule before it is saved. Nothing changes.',
    schema: toOpenApiSchema(scheduleCheckSchema),
  })
  async check(
    @CurrentTenant() { tenantId }: TenantContext,
    @Body(new ZodPipe(checkScheduleSchema)) body: CheckSchedule,
  ): Promise<ScheduleCheck> {
    return { warnings: await this.schedules.check(tenantId, body) };
  }

  @Post()
  @RequirePermission('schedules:manage')
  @ApiZodBody(saveScheduleSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(scheduleDetailSchema) })
  @ApiForbiddenResponse(EMERGENCY)
  @ApiConflictResponse(UNPUBLISHED)
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(saveScheduleSchema)) body: SaveSchedule,
  ): Promise<ScheduleDetail> {
    return this.schedules.create(tenant, body);
  }

  @Patch(':id')
  @RequirePermission('schedules:manage')
  @ApiZodBody(updateScheduleSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(scheduleDetailSchema) })
  @ApiForbiddenResponse(EMERGENCY)
  @ApiConflictResponse(UNPUBLISHED)
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updateScheduleSchema)) body: UpdateSchedule,
  ): Promise<ScheduleDetail> {
    return this.schedules.update(tenant, id, body);
  }

  @Delete(':id')
  @RequirePermission('schedules:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiForbiddenResponse(EMERGENCY)
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.schedules.remove(tenant, id);
  }
}
