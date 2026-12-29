import {
  type Report,
  type ReportExportQuery,
  reportExportQuerySchema,
  reportGroupSchema,
  type ReportQuery,
  reportQuerySchema,
  reportSchema,
} from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import { applyDecorators, Controller, Get, Header, Query } from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ZodPipe } from '../validation.js';
import { ReportsService } from './reports.service.js';

const ApiPeriod = () =>
  applyDecorators(
    ApiQuery({ name: 'from', schema: { type: 'string', format: 'date' } }),
    ApiQuery({ name: 'to', schema: { type: 'string', format: 'date' } }),
    ApiQuery({ name: 'campaignId', required: false, schema: { type: 'string', format: 'uuid' } }),
  );

@ApiTags('advertising')
@Controller('reports/proof-of-play')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @RequirePermission('ads:read')
  @ApiPeriod()
  @ApiQuery({
    name: 'groupBy',
    required: false,
    schema: { enum: reportGroupSchema.options, default: 'campaign' },
  })
  @ApiOkResponse({
    description: 'Verified plays of advertisements. Not the number of people who saw them.',
    schema: toOpenApiSchema(reportSchema),
  })
  proofOfPlay(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(new ZodPipe(reportQuerySchema)) query: ReportQuery,
  ): Promise<Report> {
    return this.reports.proofOfPlay(tenantId, query);
  }

  @Get('export')
  @RequirePermission('ads:read')
  @ApiPeriod()
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'The same per day and screen.', schema: { type: 'string' } })
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="weergaven.csv"')
  export(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(new ZodPipe(reportExportQuerySchema)) query: ReportExportQuery,
  ): Promise<string> {
    return this.reports.export(tenantId, query);
  }
}
