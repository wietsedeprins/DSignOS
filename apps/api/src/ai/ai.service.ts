import { monthAt, planOf } from '@dsignos/billing';
import { AI_FAILED, AI_OFF, AI_USED_UP, type AiStatus, type AiUsage } from '@dsignos/contracts';
import type { Database, PrismaClient } from '@dsignos/database';
import { CodedException } from '@dsignos/server-kit';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { DATABASE } from '../database.js';
import { API_ENV, type ApiEnv } from '../env.js';
import { type Limit, RateLimiter } from '../identity/rate-limiter.js';
import { MINUTE } from '../identity/tokens.js';
import { AI_PROVIDER, type AiProvider, type AiQuestion } from './ai-provider.js';

/** Stops a script or an impatient finger long before the month is used up. */
const PER_TENANT: Limit = { name: 'ai-tenant', max: 10, windowMs: MINUTE };

/** Asks the provider, within what each customer may use, and keeps count. */
@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(
    @Inject(API_ENV) private readonly env: Pick<ApiEnv, 'AI_MONTHLY_REQUESTS'>,
    @Inject(DATABASE) private readonly db: PrismaClient,
    @Inject(AI_PROVIDER) private readonly provider: AiProvider | null,
    private readonly limiter: RateLimiter,
  ) {}

  async status(tenantId: string): Promise<AiStatus> {
    const monthlyLimit = await this.limitOf(this.db, tenantId);
    return {
      available: this.provider !== null && monthlyLimit > 0,
      usedThisMonth: await this.db.aiRequest.count({ where: usedThisMonth(tenantId) }),
      monthlyLimit,
    };
  }

  /** Of the plan, or of the server for a customer without a subscription. */
  private async limitOf(db: Database, tenantId: string): Promise<number> {
    const plan = await planOf(db, tenantId, monthAt(new Date()));
    return plan?.aiRequests ?? this.env.AI_MONTHLY_REQUESTS;
  }

  async ask<Answer>(
    tenantId: string,
    kind: 'layout' | 'text',
    question: AiQuestion<Answer>,
  ): Promise<Answer> {
    const { provider } = this;
    if (!provider) {
      throw new CodedException(
        AI_OFF,
        'This server has no key for an AI provider.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    await this.limiter.consume(PER_TENANT, tenantId);
    const id = await this.begin(tenantId, kind);
    const key = { where: { id, tenantId } };
    try {
      const { value, ...used } = await provider.ask(question);
      const status = value === null ? 'failed' : 'done';
      await this.db.aiRequest.update({ ...key, data: { ...used, status } });
      if (value !== null) return value;
      this.logger.warn(`No usable answer from ${used.model} for request ${id}`);
    } catch (error) {
      // Without the question, which holds text of a customer.
      this.logger.error(`AI request ${id} failed: ${error instanceof Error ? error.name : '?'}`);
      await this.db.aiRequest.updateMany({
        where: { id, tenantId, status: 'running' },
        data: { status: 'failed' },
      });
    }
    throw failed();
  }

  /** What every customer asked in a month such as 2027-01. */
  async usage(month: string): Promise<AiUsage> {
    const from = new Date(`${month}-01T00:00:00Z`);
    const groups = await this.db.aiRequest.groupBy({
      by: ['tenantId'],
      where: { createdAt: { gte: from, lt: monthAfter(from) } },
      _count: true,
      _sum: { inputTokens: true, outputTokens: true },
    });
    const tenants = await this.db.tenant.findMany({
      where: { id: { in: groups.map(({ tenantId }) => tenantId) } },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return tenants.flatMap((tenant) => {
      const group = groups.find(({ tenantId }) => tenantId === tenant.id);
      if (!group) return [];
      const { inputTokens, outputTokens } = group._sum;
      return {
        ...{ tenant, requests: group._count },
        ...{ inputTokens: inputTokens ?? 0, outputTokens: outputTokens ?? 0 },
      };
    });
  }

  /** Counts it before it is asked, one at a time, so that nobody passes the limit by asking at once. */
  private async begin(tenantId: string, kind: string): Promise<string> {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM tenants WHERE id = ${tenantId}::uuid FOR UPDATE`;
      const used = await tx.aiRequest.count({ where: usedThisMonth(tenantId) });
      if (used >= (await this.limitOf(tx, tenantId))) {
        throw new CodedException(
          AI_USED_UP,
          'This organisation has used all its AI requests for this month.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      return (await tx.aiRequest.create({ data: { tenantId, kind } })).id;
    });
  }
}

export const failed = () =>
  new CodedException(AI_FAILED, 'The AI gave no usable answer.', HttpStatus.BAD_GATEWAY);

const monthAfter = (first: Date) =>
  new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1));

function usedThisMonth(tenantId: string) {
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()));
  // What failed does not count, unless the provider did answer and sends a bill for it.
  const counts = { OR: [{ status: { not: 'failed' } }, { outputTokens: { gt: 0 } }] };
  return { tenantId, createdAt: { gte: from }, ...counts };
}
