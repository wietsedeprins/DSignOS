import {
  OTHER_SOURCES,
  type WebsiteEvent,
  type WebsiteStats,
  type WebsiteTotals,
} from '@dsignos/contracts';
import { Prisma, type PrismaClient } from '@dsignos/database';
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE } from '../database.js';
import { type Limit, RateLimiter } from '../identity/rate-limiter.js';

/**
 * For all visitors together: the website does not pass on their addresses. It keeps a flood away from
 * the database, and is far above what the website gets.
 */
const EVENTS: Limit = { name: 'website-events', max: 600, windowMs: 60_000 };
/** Anybody can send a name of a website, so there is an end to how many are kept for one day. */
const MAX_SOURCES = 100;

const ROBOT = /bot|crawl|spider|slurp|preview|headless|lighthouse/i;
const PHONE = /mobi|android|iphone|ipad/i;

type Kind = 'source' | 'device' | 'page' | 'demo';

@Injectable()
export class WebsiteService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly limiter: RateLimiter,
  ) {}

  async count(event: WebsiteEvent, userAgent: string): Promise<void> {
    if (ROBOT.test(userAgent)) return;
    await this.limiter.consume(EVENTS, 'all');
    if (event.type === 'demo') return this.add([['demo', event.way]]);
    if (event.source === null) return this.add([['page', event.page]]);
    await this.add([
      // In the order of the key, so that two visits at once never wait for each other.
      ['device', PHONE.test(userAgent) ? 'phone' : 'computer'],
      ['page', event.page],
      ['source', await this.roomFor(event.source.replace(/^www\./, ''))],
    ]);
  }

  async stats(days: number): Promise<WebsiteStats> {
    const [{ today }] = await this.db.$queryRaw<[{ today: Date }]>`SELECT ${TODAY} AS today`;
    const dayBefore = (count: number) => new Date(today.getTime() - count * 86_400_000);
    const first = dayBefore(days - 1);
    const [perDay, perValue] = await Promise.all([
      this.db.websiteCount.groupBy({
        by: ['day', 'kind'],
        where: { day: { gte: dayBefore(2 * days - 1) } },
        _sum: { count: true },
      }),
      this.db.websiteCount.groupBy({
        by: ['kind', 'value'],
        where: { day: { gte: first } },
        _sum: { count: true },
        orderBy: [{ _sum: { count: 'desc' } }, { value: 'asc' }],
      }),
    ]);

    const sum = (kind: Kind, wanted: (day: Date) => boolean) =>
      perDay
        .filter((row) => row.kind === kind && wanted(row.day))
        .reduce((total, { _sum }) => total + (_sum.count ?? 0), 0);
    const totals = (wanted: (day: Date) => boolean): WebsiteTotals => ({
      visits: sum('source', wanted),
      views: sum('page', wanted),
      demos: sum('demo', wanted),
    });
    const parts = (kind: Kind) =>
      perValue
        .filter((row) => row.kind === kind)
        .map(({ value, _sum }) => ({ value, count: _sum.count ?? 0 }));
    return {
      totals: totals((day) => day >= first),
      previous: totals((day) => day < first),
      days: Array.from({ length: days }, (_, index) => {
        const date = dayBefore(days - 1 - index);
        return {
          date: date.toISOString().slice(0, 10),
          visits: sum('source', (day) => day.getTime() === date.getTime()),
        };
      }),
      sources: parts('source'),
      pages: parts('page'),
      devices: parts('device'),
    };
  }

  private async roomFor(source: string): Promise<string> {
    const [{ full }] = await this.db.$queryRaw<[{ full: boolean }]>`
      SELECT count(*) >= ${MAX_SOURCES} AND NOT coalesce(bool_or(value = ${source}), false) AS full
      FROM website_counts WHERE day = ${TODAY} AND kind = 'source'`;
    return full ? OTHER_SOURCES : source;
  }

  private async add(counts: [Kind, string][]): Promise<void> {
    const rows = counts.map(([kind, value]) => Prisma.sql`(${TODAY}, ${kind}, ${value}, 1)`);
    await this.db.$executeRaw`
      INSERT INTO website_counts AS known (day, kind, value, count) VALUES ${Prisma.join(rows)}
      ON CONFLICT (day, kind, value) DO UPDATE SET count = known.count + 1`;
  }
}

const TODAY = Prisma.sql`(now() AT TIME ZONE 'Europe/Brussels')::date`;
