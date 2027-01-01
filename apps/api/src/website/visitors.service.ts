import type {
  Page,
  WebsiteEvent,
  WebsiteOrigins,
  WebsiteParts,
  WebsiteStep,
  WebsiteVisit,
  WebsiteVisitorStats,
  WebsiteVisitorTotals,
  WebsiteVisitsQuery,
} from '@dsignos/contracts';
import { Prisma, type PrismaClient } from '@dsignos/database';
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE } from '../database.js';
import { toPage } from '../validation.js';
import { readBrowser, readLanguage } from './browser.js';
import { countryOf } from './country.js';
import type { Headers } from './website.service.js';

/** In Belgium. */
export const TODAY = Prisma.sql`(now() AT TIME ZONE 'Europe/Brussels')::date`;

/**
 * Anybody can send messages, and unlike a number per day these take room. Both are far above what
 * the website gets. What is above it is only counted.
 */
const MAX_VISITS_PER_DAY = 5000;
const MAX_STEPS = 200;
const ROUTES = 10;

/** The path of visitors who agreed to cookies. Of all others only WebsiteService keeps numbers. */
@Injectable()
export class VisitorsService {
  constructor(@Inject(DATABASE) private readonly db: PrismaClient) {}

  async record(event: WebsiteEvent, headers: Headers): Promise<void> {
    if (event.type === 'refuse') {
      // Takes the visits and steps along.
      if (event.visitor) await this.db.websiteVisitor.deleteMany({ where: { id: event.visitor } });
      return;
    }
    if (!event.who) return;
    const { visit } = event.who;
    switch (event.type) {
      case 'accept':
      case 'view':
        await this.start(event, event.who, headers);
        return this.step(visit, 'page', event.page);
      case 'section':
        return this.step(visit, 'section', event.section);
      case 'click':
        return this.step(visit, 'click', event.on);
      case 'demo':
        return this.step(visit, 'demo', event.way);
      case 'leave':
        await this.db.$executeRaw`
          UPDATE website_steps SET seconds = ${event.seconds} WHERE seconds IS NULL AND id = (
            SELECT max(id) FROM website_steps
            WHERE visit_id = ${visit}::uuid AND kind = 'page' AND value = ${event.page})`;
    }
  }

  async stats(days: number): Promise<WebsiteVisitorStats> {
    const between = (from: number, to: number) => Prisma.sql`(
      v.started_at >= ((${TODAY} - ${from}::int)::timestamp AT TIME ZONE 'Europe/Brussels')
      AND v.started_at < ((${TODAY} - ${to}::int)::timestamp AT TIME ZONE 'Europe/Brussels'))`;
    const now = between(days - 1, -1);
    const totals = async (period: Prisma.Sql) => {
      const [row] = await this.db.$queryRaw<[WebsiteVisitorTotals]>`
        SELECT count(DISTINCT v.visitor_id)::int AS visitors,
          count(DISTINCT v.visitor_id) FILTER (WHERE v.started_at > w.first_seen_at)::int
            AS returning,
          count(*)::int AS visits,
          count(DISTINCT v.visitor_id) FILTER (WHERE ${HAS_DEMO})::int AS demos
        FROM website_visits v JOIN website_visitors w ON w.id = v.visitor_id WHERE ${period}`;
      return row;
    };
    const [current, previous, consent, countries, routes, [before]] = await Promise.all([
      totals(now),
      days < 365 ? totals(between(2 * days - 1, days - 1)) : null,
      this.db.$queryRaw<WebsiteParts>`
        SELECT value, sum(count)::int AS count FROM website_counts
        WHERE kind = 'consent' AND day > ${TODAY} - ${days}::int GROUP BY value ORDER BY value`,
      this.db.$queryRaw<WebsiteOrigins>`
        SELECT v.country AS value, count(DISTINCT v.visitor_id)::int AS count,
          count(DISTINCT v.visitor_id) FILTER (WHERE ${HAS_DEMO})::int AS demos
        FROM website_visits v WHERE ${now} GROUP BY 1 ORDER BY 2 DESC, 1`,
      this.db.$queryRaw<{ steps: WebsiteStep[]; count: number }[]>`
        SELECT steps, count(*)::int AS count FROM (
          SELECT jsonb_agg(jsonb_build_object('kind', s.kind, 'value', s.value) ORDER BY s.id)
            AS steps
          FROM website_visits v JOIN website_steps s ON s.visit_id = v.id
          WHERE ${now} GROUP BY v.id) paths
        GROUP BY steps ORDER BY count(*) DESC, steps LIMIT ${ROUTES}`,
      this.db.$queryRaw<[{ visits: number | null; days: number | null }]>`
        SELECT avg(before.visits)::float8 AS visits,
          avg(extract(epoch FROM first.at - w.first_seen_at) / 86400)::float8 AS days
        FROM (
          SELECT DISTINCT ON (v.visitor_id) v.visitor_id, v.started_at, s.at
          FROM website_visits v JOIN website_steps s ON s.visit_id = v.id AND s.kind = 'demo'
          ORDER BY v.visitor_id, s.at) first
        JOIN website_visitors w ON w.id = first.visitor_id
        CROSS JOIN LATERAL (
          SELECT count(*) AS visits FROM website_visits x
          WHERE x.visitor_id = first.visitor_id AND x.started_at <= first.started_at) before
        WHERE first.at > now() - make_interval(days => ${days}::int)`,
    ]);
    return {
      ...{ totals: current, previous, consent, countries, routes },
      beforeDemo: before.visits === null ? null : { visits: before.visits, days: before.days ?? 0 },
    };
  }

  async visits({ cursor, limit, visitor }: WebsiteVisitsQuery): Promise<Page<WebsiteVisit>> {
    const rows = await this.db.websiteVisit.findMany({
      where: visitor ? { visitorId: visitor } : {},
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      take: limit + 1,
      include: { steps: { orderBy: { id: 'asc' } } },
    });
    const numbers = new Map(
      rows.length === 0
        ? []
        : (
            await this.db.$queryRaw<{ id: string; number: number }[]>`
              SELECT v.id, (SELECT count(*)::int FROM website_visits x
                WHERE x.visitor_id = v.visitor_id AND x.started_at <= v.started_at) AS number
              FROM website_visits v WHERE v.id = ANY(${rows.map(({ id }) => id)}::uuid[])`
          ).map(({ id, number }) => [id, number]),
    );
    return toPage(
      rows,
      limit,
      ({ id }) => id,
      ({ visitorId, startedAt, steps, ...visit }) => ({
        ...visit,
        visitor: visitorId,
        number: numbers.get(visit.id) ?? 1,
        startedAt: startedAt.toISOString(),
        steps: steps.map(({ kind, value, seconds }) => ({
          kind: kind as WebsiteStep['kind'],
          value,
          seconds,
        })),
      }),
    );
  }

  private async start(
    { source, campaign }: { source: string | null; campaign: string },
    { visitor, visit, timeZone }: { visitor: string; visit: string; timeZone: string },
    { userAgent, acceptLanguage }: Headers,
  ): Promise<void> {
    const [{ full }] = await this.db.$queryRaw<[{ full: boolean }]>`
      SELECT count(*) >= ${MAX_VISITS_PER_DAY} AS full FROM website_visits
      WHERE started_at > now() - interval '1 day'`;
    if (full) return;
    const now = new Date();
    await this.db.$transaction([
      this.db.websiteVisitor.createMany({
        data: { id: visitor, firstSeenAt: now },
        skipDuplicates: true,
      }),
      this.db.websiteVisit.createMany({
        data: {
          ...{ id: visit, visitorId: visitor, startedAt: now, campaign },
          source: (source ?? '').replace(/^www\./, ''),
          country: countryOf(timeZone),
          ...readBrowser(userAgent),
          language: readLanguage(acceptLanguage),
        },
        // The next page of the same visit.
        skipDuplicates: true,
      }),
    ]);
  }

  /** Nothing happens when the visit is not known, such as one that was just withdrawn. */
  private async step(visit: string, kind: WebsiteStep['kind'], value: string): Promise<void> {
    await this.db.$executeRaw`
      INSERT INTO website_steps (visit_id, at, kind, value)
      SELECT id, now(), ${kind}, ${value} FROM website_visits WHERE id = ${visit}::uuid
        AND (SELECT count(*) FROM website_steps WHERE visit_id = ${visit}::uuid) < ${MAX_STEPS}`;
  }
}

const HAS_DEMO = Prisma.sql`EXISTS (
  SELECT 1 FROM website_steps s WHERE s.visit_id = v.id AND s.kind = 'demo')`;
