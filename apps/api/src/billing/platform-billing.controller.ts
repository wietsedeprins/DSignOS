import {
  type ExtraFeatures,
  extraFeaturesSchema,
  type BillingProfile,
  type BillingProfileInput,
  billingProfileInputSchema,
  billingProfileSchema,
  type BillingSettings,
  billingSettingsSchema,
  type BillingStatus,
  billingStatusSchema,
  type CreateRental,
  createRentalSchema,
  type CustomerBilling,
  customerBillingSchema,
  type EndContract,
  endContractSchema,
  type InvoiceQuery,
  invoiceQuerySchema,
  type PauseReminders,
  pauseRemindersSchema,
  type Plan,
  type PlanInput,
  planInputSchema,
  planSchema,
  type PlatformInvoice,
  platformInvoiceSchema,
  type Rental,
  rentalSchema,
  type SetSubscription,
  setSubscriptionSchema,
  type SetTenantStatus,
  setTenantStatusSchema,
  type Subscription,
  subscriptionSchema,
  type Tenant,
  tenantSchema,
  type UpdatePlan,
  updatePlanSchema,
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
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUserParam, RequirePlatformRole } from '../identity/access.js';
import type { AuthenticatedUser } from '../identity/sessions.service.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { ApiIdempotencyKey, ApiZodBody, IdempotencyKey, idPipe, ZodPipe } from '../validation.js';
import { BillingService } from './billing.service.js';
import { BillingSettingsService } from './billing-settings.service.js';
import { InvoicesService } from './invoices.service.js';
import { MandatesService } from './mandates.service.js';

/** The commercial side of DSignOS, for platform admins only. */
@ApiTags('platform billing')
@Controller('platform')
@RequirePlatformRole('platform_admin')
export class PlatformBillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly invoices: InvoicesService,
    private readonly tenants: TenantsService,
    private readonly mandates: MandatesService,
    private readonly settings: BillingSettingsService,
  ) {}

  @Get('billing')
  @ApiOkResponse({ schema: toOpenApiSchema(billingStatusSchema) })
  status(): BillingStatus {
    return this.invoices.status();
  }

  @Get('billing/settings')
  @ApiOkResponse({ schema: toOpenApiSchema(billingSettingsSchema) })
  readSettings(): Promise<BillingSettings> {
    return this.settings.read();
  }

  @Put('billing/settings')
  @ApiZodBody(billingSettingsSchema)
  @ApiOkResponse({
    description: 'What DSignOS sends by itself.',
    schema: toOpenApiSchema(billingSettingsSchema),
  })
  saveSettings(
    @CurrentUserParam() user: AuthenticatedUser,
    @Body(new ZodPipe(billingSettingsSchema)) body: BillingSettings,
  ): Promise<BillingSettings> {
    return this.settings.save(user.id, body);
  }

  @Post('billing/settings/examples')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'The reminders were mailed to who asks, as an example.' })
  async mailExamples(@CurrentUserParam() user: AuthenticatedUser): Promise<void> {
    await this.settings.mailExamples(user.id);
  }

  @Get('plans')
  @ApiOkResponse({ schema: { type: 'array', items: toOpenApiSchema(planSchema) } })
  listPlans(): Promise<Plan[]> {
    return this.billing.listPlans();
  }

  @Post('plans')
  @ApiIdempotencyKey()
  @ApiZodBody(planInputSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(planSchema) })
  createPlan(
    @CurrentUserParam() user: AuthenticatedUser,
    @IdempotencyKey() key: string,
    @Body(new ZodPipe(planInputSchema)) body: PlanInput,
  ): Promise<Plan> {
    return this.billing.createPlan(user.id, key, body);
  }

  @Patch('plans/:id')
  @ApiZodBody(updatePlanSchema)
  @ApiOkResponse({
    description: 'Changed. Customers keep the price that was agreed with them.',
    schema: toOpenApiSchema(planSchema),
  })
  updatePlan(
    @CurrentUserParam() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updatePlanSchema)) body: UpdatePlan,
  ): Promise<Plan> {
    return this.billing.updatePlan(user.id, id, body);
  }

  @Get('tenants/:id/billing')
  @ApiOkResponse({ schema: toOpenApiSchema(customerBillingSchema) })
  customer(@Param('id', idPipe) id: string): Promise<CustomerBilling> {
    return this.billing.customer(id);
  }

  @Put('tenants/:id/status')
  @ApiZodBody(setTenantStatusSchema)
  @ApiOkResponse({
    description:
      'Suspended and closed customers cannot log in. Their screens keep playing what they have.',
    schema: toOpenApiSchema(tenantSchema),
  })
  setStatus(
    @CurrentUserParam() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(setTenantStatusSchema)) body: SetTenantStatus,
  ): Promise<Tenant> {
    return this.tenants.setStatus({ userId: user.id, tenantId: id }, body);
  }

  @Put('tenants/:id/billing-profile')
  @ApiZodBody(billingProfileInputSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(billingProfileSchema) })
  saveProfile(
    @CurrentUserParam() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(billingProfileInputSchema)) body: BillingProfileInput,
  ): Promise<BillingProfile> {
    return this.billing.saveProfile({ userId: user.id, tenantId: id }, body);
  }

  @Delete('tenants/:id/mandate')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'The next invoices have to be paid by hand.' })
  async endMandate(
    @CurrentUserParam() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.mandates.end({ userId: user.id, tenantId: id });
  }

  @Put('tenants/:id/extra-features')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(extraFeaturesSchema)
  @ApiNoContentResponse({ description: 'This customer can use these, whatever its plan says.' })
  async setExtraFeatures(
    @CurrentUserParam() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(extraFeaturesSchema)) body: ExtraFeatures,
  ): Promise<void> {
    await this.billing.setExtraFeatures({ userId: user.id, tenantId: id }, body);
  }

  @Put('tenants/:id/reminders')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(pauseRemindersSchema)
  @ApiNoContentResponse({ description: 'For one customer, for example during a payment plan.' })
  async pauseReminders(
    @CurrentUserParam() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(pauseRemindersSchema)) { paused }: PauseReminders,
  ): Promise<void> {
    await this.billing.pauseReminders({ userId: user.id, tenantId: id }, paused);
  }

  @Put('tenants/:id/subscription')
  @ApiZodBody(setSubscriptionSchema)
  @ApiOkResponse({
    description: 'Replaces what was agreed from that month on.',
    schema: toOpenApiSchema(subscriptionSchema),
  })
  setSubscription(
    @CurrentUserParam() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(setSubscriptionSchema)) body: SetSubscription,
  ): Promise<Subscription> {
    return this.billing.setSubscription({ userId: user.id, tenantId: id }, body);
  }

  @Put('tenants/:id/subscription/end')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(endContractSchema)
  @ApiNoContentResponse()
  async endSubscription(
    @CurrentUserParam() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(endContractSchema)) { lastMonth }: EndContract,
  ): Promise<void> {
    await this.billing.endSubscription({ userId: user.id, tenantId: id }, lastMonth);
  }

  @Post('tenants/:id/rentals')
  @ApiIdempotencyKey()
  @ApiZodBody(createRentalSchema)
  @ApiCreatedResponse({ schema: toOpenApiSchema(rentalSchema) })
  createRental(
    @CurrentUserParam() user: AuthenticatedUser,
    @IdempotencyKey() key: string,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(createRentalSchema)) body: CreateRental,
  ): Promise<Rental> {
    return this.billing.createRental({ userId: user.id, tenantId: id }, key, body);
  }

  @Put('tenants/:id/rentals/:rentalId/end')
  @ApiZodBody(endContractSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(rentalSchema) })
  endRental(
    @CurrentUserParam() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
    @Param('rentalId', idPipe) rentalId: string,
    @Body(new ZodPipe(endContractSchema)) { lastMonth }: EndContract,
  ): Promise<Rental> {
    return this.billing.endRental({ userId: user.id, tenantId: id }, rentalId, lastMonth);
  }

  @Get('invoices')
  @ApiQuery({ name: 'month', required: true, schema: { type: 'string', example: '2027-01' } })
  @ApiOkResponse({ schema: { type: 'array', items: toOpenApiSchema(platformInvoiceSchema) } })
  listInvoices(
    @Query(new ZodPipe(invoiceQuerySchema)) { month }: InvoiceQuery,
  ): Promise<PlatformInvoice[]> {
    return this.invoices.ofMonth(month);
  }

  @Get('invoices/unpaid')
  @ApiOkResponse({
    description: 'Sent and not paid, of every month.',
    schema: { type: 'array', items: toOpenApiSchema(platformInvoiceSchema) },
  })
  listUnpaid(): Promise<PlatformInvoice[]> {
    return this.invoices.unpaid();
  }

  @Post('invoices/prepare')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(invoiceQuerySchema)
  @ApiOkResponse({
    description: 'Makes the drafts that are missing. Nothing is sent.',
    schema: { type: 'array', items: toOpenApiSchema(platformInvoiceSchema) },
  })
  prepare(
    @Body(new ZodPipe(invoiceQuerySchema)) { month }: InvoiceQuery,
  ): Promise<PlatformInvoice[]> {
    return this.invoices.prepare(month);
  }

  @Post('invoices/:id/renew')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Counted again.' })
  async renew(
    @CurrentUserParam() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.invoices.renew(user.id, id);
  }

  @Post('invoices/:id/send')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'Handed to the payment provider, unless the answer is a draft: then `error` says why. An invoice is sent once, however often this is called.',
    schema: toOpenApiSchema(platformInvoiceSchema),
  })
  send(
    @CurrentUserParam() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
  ): Promise<PlatformInvoice> {
    return this.invoices.send(user.id, id);
  }

  @Post('invoices/:id/sync')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: 'Asks the payment provider how it is doing. The worker does this regularly.',
    schema: toOpenApiSchema(platformInvoiceSchema),
  })
  sync(@Param('id', idPipe) id: string): Promise<PlatformInvoice> {
    return this.invoices.sync(id);
  }

  @Delete('invoices/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Only for an invoice that was made in test mode.' })
  async deleteTest(
    @CurrentUserParam() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.invoices.deleteTest(user.id, id);
  }
}
