import {
  type BillingOverview,
  billingOverviewSchema,
  type BillingProfile,
  type BillingProfileInput,
  billingProfileInputSchema,
  billingProfileSchema,
  type Invoice,
  type InvoiceLinks,
  invoiceLinksSchema,
  invoiceSchema,
  type Page,
  type PageQuery,
  pageSchema,
} from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiPageQuery, ApiZodBody, idPipe, pagePipe, ZodPipe } from '../validation.js';
import { BillingService } from './billing.service.js';
import { InvoicesService } from './invoices.service.js';

/** What a customer sees of its own agreement and invoices. */
@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly invoices: InvoicesService,
  ) {}

  @Get()
  @RequirePermission('billing:read')
  @ApiOkResponse({ schema: toOpenApiSchema(billingOverviewSchema) })
  overview(@CurrentTenant() { tenantId }: TenantContext): Promise<BillingOverview> {
    return this.billing.overview(tenantId);
  }

  @Put('profile')
  @RequirePermission('billing:manage')
  @ApiZodBody(billingProfileInputSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(billingProfileSchema) })
  saveProfile(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(billingProfileInputSchema)) body: BillingProfileInput,
  ): Promise<BillingProfile> {
    return this.billing.saveProfile(tenant, body);
  }

  @Get('invoices')
  @RequirePermission('billing:read')
  @ApiPageQuery()
  @ApiOkResponse({ schema: toOpenApiSchema(pageSchema(invoiceSchema)) })
  list(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(pagePipe) query: PageQuery,
  ): Promise<Page<Invoice>> {
    return this.invoices.forCustomer(tenantId, query);
  }

  @Get('invoices/:id/links')
  @RequirePermission('billing:read')
  @ApiOkResponse({
    description: 'Where to pay and to download the PDF. These addresses can expire.',
    schema: toOpenApiSchema(invoiceLinksSchema),
  })
  links(
    @CurrentTenant() { tenantId }: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<InvoiceLinks> {
    return this.invoices.links(tenantId, id);
  }
}
