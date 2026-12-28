import {
  type AuditEntry,
  auditEntrySchema,
  type AuditQuery,
  auditQuerySchema,
  type Page,
  pageSchema,
} from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiPageQuery, ZodPipe } from '../validation.js';
import { AuditService } from './audit.service.js';

@ApiTags('audit')
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequirePermission('audit:read')
  @ApiPageQuery()
  @ApiOkResponse({
    description: 'Newest entries first.',
    schema: toOpenApiSchema(pageSchema(auditEntrySchema)),
  })
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodPipe(auditQuerySchema)) query: AuditQuery,
  ): Promise<Page<AuditEntry>> {
    return this.audit.list(tenant.tenantId, query);
  }
}
