import {
  INVOICE_PROVIDER,
  type InvoiceProvider,
  monthAt,
  prepareDraft,
  prepareMonth,
  providerKey,
  type SendProblem,
  sendInvoice,
  syncInvoice,
  toDate,
  toMonth,
} from '@dsignos/billing';
import {
  type BillingStatus,
  type Invoice,
  type InvoiceLine,
  type InvoiceLinks,
  type InvoiceStatus,
  type Page,
  type PageQuery,
  type PeppolStatus,
  type PlatformInvoice,
  UNPAID_STATUSES,
} from '@dsignos/contracts';
import type { Prisma, PrismaClient } from '@dsignos/database';
import {
  BadGatewayException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';

const WITH_LINES = {
  lines: { orderBy: { position: 'asc' } },
  reminders: { orderBy: { stage: 'asc' }, where: { sentAt: { not: null } } },
} satisfies Prisma.InvoiceInclude;
const FOR_STAFF = {
  ...WITH_LINES,
  tenant: { select: { id: true, name: true, billingProfile: { select: { tenantId: true } } } },
} satisfies Prisma.InvoiceInclude;

/** A customer sees an invoice once it exists for the law. */
const SENT = {
  status: { notIn: ['draft', 'sending', 'failed'] },
} satisfies Prisma.InvoiceWhereInput;

const PROBLEMS: Record<SendProblem, string> = {
  not_a_draft: 'This invoice was sent already.',
  no_profile: 'The billing details of this customer are missing.',
  nothing_to_pay: 'There is nothing to pay on this invoice.',
};

@Injectable()
export class InvoicesService {
  private readonly logger = new Logger(InvoicesService.name);

  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    @Inject(INVOICE_PROVIDER) private readonly provider: InvoiceProvider | null,
    private readonly audit: AuditService,
  ) {}

  status(): BillingStatus {
    return {
      provider: this.provider && { name: this.provider.name, mode: this.provider.mode },
      currentMonth: monthAt(new Date()),
    };
  }

  /** Newest first. */
  async forCustomer(tenantId: string, { cursor, limit }: PageQuery): Promise<Page<Invoice>> {
    // The cursor is an id, and the order is by month: ids are random.
    const rows = await this.db.invoice.findMany({
      where: { tenantId, ...SENT },
      include: WITH_LINES,
      orderBy: [{ month: 'desc' }, { id: 'asc' }],
      take: limit + 1,
      ...(cursor && { cursor: { tenantId_id: { tenantId, id: cursor } }, skip: 1 }),
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map(toInvoice),
      nextCursor: rows.length > limit && last ? last.id : null,
    };
  }

  /** Where the customer pays, and where the PDF is. */
  async links(tenantId: string, id: string): Promise<InvoiceLinks> {
    const row = await this.db.invoice.findFirst({ where: { tenantId, id, ...SENT } });
    if (!row) throw notFound();
    const { provider, providerId } = this.ofProvider(row);
    const { payUrl, pdfUrl, status } = await this.ask(() => provider.get(providerId));
    const payable = ['open', 'overdue', 'reversed'].includes(status);
    return { payUrl: payable ? payUrl : null, pdfUrl };
  }

  async ofMonth(month: string): Promise<PlatformInvoice[]> {
    const rows = await this.db.invoice.findMany({
      where: { month: toDate(month) },
      include: FOR_STAFF,
      orderBy: [{ tenant: { name: 'asc' } }, { createdAt: 'asc' }],
    });
    return rows.map(toPlatformInvoice);
  }

  /** Of every month, and the oldest first. */
  async unpaid(): Promise<PlatformInvoice[]> {
    const rows = await this.db.invoice.findMany({
      where: { status: { in: [...UNPAID_STATUSES] } },
      include: FOR_STAFF,
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    return rows.map(toPlatformInvoice);
  }

  /** Every customer with a contract that has no invoice yet gets a draft. */
  async prepare(month: string): Promise<PlatformInvoice[]> {
    if (month > monthAt(new Date())) {
      throw new ConflictException('Invoices are made from the first day of the month on.');
    }
    await prepareMonth(this.db, month, (error) =>
      this.logger.error(`Draft: ${error instanceof Error ? error.message : 'unknown'}`),
    );
    return this.ofMonth(month);
  }

  /** Counts again. The draft disappears when no contract is left. */
  async renew(userId: string, id: string): Promise<void> {
    const { tenantId, month } = await this.find(id);
    if (!(await prepareDraft(this.db, tenantId, toMonth(month), { renew: true }))) {
      throw new ConflictException(PROBLEMS.not_a_draft);
    }
    await this.audit.record(
      this.db,
      { userId, tenantId },
      { action: 'invoice.renewed', resourceType: 'invoice', resourceId: id },
    );
  }

  async send(userId: string, id: string): Promise<PlatformInvoice> {
    const { tenantId } = await this.find(id);
    if (!this.provider) throw new ConflictException('No payment provider is set up.');
    const { provider } = this;
    const result = await this.ask(() => sendInvoice(this.db, provider, { tenantId, id }));
    if (result in PROBLEMS) throw new ConflictException(PROBLEMS[result as SendProblem]);
    await this.audit.record(
      this.db,
      { userId, tenantId },
      {
        action: 'invoice.sent',
        resourceType: 'invoice',
        resourceId: id,
        metadata: { result },
      },
    );
    return this.forStaff(id);
  }

  async sync(id: string): Promise<PlatformInvoice> {
    const row = await this.find(id);
    const { provider, providerId } = this.ofProvider(row);
    await this.ask(() =>
      syncInvoice(this.db, provider, { tenantId: row.tenantId, id, providerId }),
    );
    return this.forStaff(id);
  }

  /** Trying things out must not stand in the way of the real invoice for the same month. */
  async deleteTest(userId: string, id: string): Promise<void> {
    const { tenantId, provider } = await this.find(id);
    if (!provider?.endsWith('-test')) {
      throw new ConflictException('Only invoices from test mode can be deleted.');
    }
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.invoice.deleteMany({
        where: { tenantId, id, provider, status: { not: 'sending' } },
      });
      if (count === 0) throw new ConflictException('This invoice is being sent.');
      await this.audit.record(
        tx,
        { userId, tenantId },
        { action: 'invoice.test_deleted', resourceType: 'invoice', resourceId: id },
      );
    });
  }

  private async find(id: string) {
    const row = await this.db.invoice.findFirst({ where: { id } });
    if (!row) throw notFound();
    return row;
  }

  private async forStaff(id: string): Promise<PlatformInvoice> {
    return toPlatformInvoice(
      await this.db.invoice.findFirstOrThrow({ where: { id }, include: FOR_STAFF }),
    );
  }

  /** An invoice from test mode does not exist in live mode, and the other way round. */
  private ofProvider(row: { provider: string | null; providerId: string | null }) {
    if (!this.provider || row.provider !== providerKey(this.provider) || !row.providerId) {
      throw new ConflictException('This invoice is not at the payment provider that is set up.');
    }
    return { provider: this.provider, providerId: row.providerId };
  }

  private async ask<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      this.logger.error(`Provider: ${error instanceof Error ? error.message : 'unknown'}`);
      throw new BadGatewayException('The payment provider gives no usable answer.');
    }
  }
}

const notFound = () => new NotFoundException('This invoice does not exist.');

type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof WITH_LINES }>;

function toInvoice(row: InvoiceRow): Invoice {
  const { id, number, subtotalCents, vatCents, totalCents } = row;
  return {
    ...{ id, number, subtotalCents, vatCents, totalCents },
    month: toMonth(row.month),
    status: row.status as InvoiceStatus,
    lines: row.lines.map((line) => ({
      kind: line.kind as InvoiceLine['kind'],
      description: line.description,
      quantity: line.quantity,
      unitPriceCents: line.unitPriceCents,
      vatRate: line.vatRate,
    })),
    issuedAt: row.issuedAt?.toISOString() ?? null,
    dueAt: row.dueAt?.toISOString() ?? null,
    paidAt: row.paidAt?.toISOString() ?? null,
    automatic: row.automatic,
    paymentFailedAt: row.paymentFailedAt?.toISOString() ?? null,
    remindedAt: row.reminders.flatMap(({ sentAt }) => sentAt?.toISOString() ?? []),
  };
}

function toPlatformInvoice(
  row: Prisma.InvoiceGetPayload<{ include: typeof FOR_STAFF }>,
): PlatformInvoice {
  return {
    ...toInvoice(row),
    tenant: { id: row.tenant.id, name: row.tenant.name },
    peppolStatus: row.peppolStatus as PeppolStatus | null,
    error: row.error,
    hasProfile: row.tenant.billingProfile !== null,
    test: row.provider?.endsWith('-test') ?? false,
  };
}
