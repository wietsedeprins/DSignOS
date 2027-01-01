import {
  DURATION_STEPS,
  OTHER_VALUES,
  type WebsiteEvent,
  type WebsiteOrigins,
  type WebsiteParts,
  type WebsiteStats,
  type WebsiteTotals,
} from '@dsignos/contracts';
import { Prisma, type PrismaClient } from '@dsignos/database';
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE } from '../database.js';
import { type Limit, RateLimiter } from '../identity/rate-limiter.js';
import { isRobot, readBrowser, readLanguage } from './browser.js';
import { TODAY, VisitorsService } from './visitors.service.js';

/**
 * For all visitors together: the website does not pass on their addresses. It keeps a flood away from
 * the database, and is far above what the website gets.
 */
const EVENTS: Limit = { name: 'website-events', max: 1200, windowMs: 60_000 };
/** Anybody can send a name of a website, so there is an end to how many are kept for one day. */
const MAX_VALUES = 100;

type Kind =
  // One for each visit. The hour is that in which it began.
  | ('source' | 'campaign' | 'device' | 'browser' | 'system' | 'language' | 'hour')
  // One for each page that is opened.
  | 'page'
  // One for each click. The last three are for a demo: the way, and where that visit came from.
  | ('click' | 'demo' | 'demo_source' | 'demo_campaign')
  // One for each visit of which the end is known.
  | ('measured' | 'bounce' | 'duration' | 'section')
  // For each page that was left: one, and the seconds that it was visible.
  | ('left' | 'seconds')
  // One for each answer about cookies.
  | 'consent';
type Count = [kind: Kind, value: string, count?: number];

export interface Headers {
  userAgent: string;
  acceptLanguage: string;
}

@Injectable()
export class WebsiteService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly limiter: RateLimiter,
    private readonly visitors: VisitorsService,
  ) {}

  async count(event: WebsiteEvent, headers: Headers): Promise<void> {
    if (isRobot(headers.userAgent)) return;
    await this.limiter.consume(EVENTS, 'all');
    await this.add(await this.countsOf(event, headers));
    await this.visitors.record(event, headers);
  }

  private async countsOf(
    event: WebsiteEvent,
    { userAgent, acceptLanguage }: Headers,
  ): Promise<Count[]> {
    switch (event.type) {
      case 'view': {
        const counts: Count[] = [['page', event.page]];
        if (event.source !== null) {
          const { device, browser, system } = readBrowser(userAgent);
          counts.push(
            ...(await this.origin(event.source, event.campaign, ['source', 'campaign'])),
            ...([
              ['device', device],
              ['browser', browser],
              ['system', system],
              ['language', readLanguage(acceptLanguage)],
              ['hour', HOUR.format(new Date())],
            ] satisfies Count[]),
          );
        }
        return counts;
      }
      case 'demo':
        return [
          ['demo', event.way],
          ...(event.source === null
            ? []
            : await this.origin(event.source, event.campaign, ['demo_source', 'demo_campaign'])),
        ];
      case 'click':
        return [['click', event.on]];
      case 'leave': {
        const { page, seconds, visit } = event;
        const counts: Count[] = [
          ['left', page],
          ['seconds', page, seconds],
        ];
        if (visit) {
          const step = DURATION_STEPS.findLast((from) => seconds >= from) ?? 0;
          counts.push(['measured', ''], ['duration', String(step)]);
          if (visit.bounced) counts.push(['bounce', '']);
          for (const section of visit.sections) counts.push(['section', section]);
        }
        return counts;
      }
      case 'accept':
        return [['consent', 'yes']];
      case 'refuse':
        return [['consent', event.visitor ? 'withdrawn' : 'no']];
      case 'section':
        return []; // Counted when the page is left, like that of everybody.
    }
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
      measured: sum('measured', wanted),
      bounces: sum('bounce', wanted),
      secondsPerPage: average(sum('seconds', wanted), sum('left', wanted)),
    });
    const parts = (kind: Kind): WebsiteParts =>
      perValue
        .filter((row) => row.kind === kind)
        .map(({ value, _sum }) => ({ value, count: _sum.count ?? 0 }));
    const of = (kind: Kind, value: string) =>
      parts(kind).find((part) => part.value === value)?.count ?? 0;
    const origins = (visits: Kind, demos: Kind): WebsiteOrigins => {
      const known = parts(visits);
      // A visit just before midnight can lead to a click on the next day.
      const late = parts(demos).filter(({ value }) => !known.some((it) => it.value === value));
      return [...known, ...late.map(({ value }) => ({ value, count: 0 }))].map((origin) => ({
        ...origin,
        demos: of(demos, origin.value),
      }));
    };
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
      hours: Array.from({ length: 24 }, (_, hour) => of('hour', String(hour).padStart(2, '0'))),
      sources: origins('source', 'demo_source'),
      campaigns: origins('campaign', 'demo_campaign'),
      pages: parts('page').map((page) => ({
        ...page,
        seconds: average(of('seconds', page.value), of('left', page.value)),
      })),
      sections: parts('section'),
      durations: parts('duration'),
      clicks: [...parts('demo'), ...parts('click')],
      devices: parts('device'),
      browsers: parts('browser'),
      systems: parts('system'),
      languages: parts('language'),
    };
  }

  private async origin(
    source: string,
    campaign: string,
    [sources, campaigns]: [Kind, Kind],
  ): Promise<Count[]> {
    return [
      [sources, await this.roomFor(sources, source.replace(/^www\./, ''))],
      ...(campaign ? ([[campaigns, await this.roomFor(campaigns, campaign)]] as Count[]) : []),
    ];
  }

  private async roomFor(kind: Kind, value: string): Promise<string> {
    const [{ full }] = await this.db.$queryRaw<[{ full: boolean }]>`
      SELECT count(*) >= ${MAX_VALUES} AND NOT coalesce(bool_or(value = ${value}), false) AS full
      FROM website_counts WHERE day = ${TODAY} AND kind = ${kind}`;
    return full ? OTHER_VALUES : value;
  }

  private async add(counts: Count[]): Promise<void> {
    if (counts.length === 0) return;
    const rows = counts
      .filter(([, , count]) => count !== 0)
      // Always in one order, so that two messages at once never wait for each other.
      .sort(([a, x], [b, y]) => (`${a} ${x}` < `${b} ${y}` ? -1 : 1))
      .map(([kind, value, count = 1]) => Prisma.sql`(${TODAY}, ${kind}, ${value}, ${count}::int)`);
    await this.db.$executeRaw`
      INSERT INTO website_counts AS known (day, kind, value, count) VALUES ${Prisma.join(rows)}
      ON CONFLICT (day, kind, value) DO UPDATE SET count = known.count + excluded.count`;
  }
}

const average = (total: number, count: number) => (count === 0 ? null : total / count);

const HOUR = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Brussels',
  hour: '2-digit',
  hourCycle: 'h23',
});
