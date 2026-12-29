import type { Report, ReportExportQuery, ReportGroup, ReportQuery } from '@dsignos/contracts';
import { Prisma, type PrismaClient } from '@dsignos/database';
import { addDays, toInstant } from '@dsignos/scheduling';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DATABASE } from '../database.js';

/** More rows than a spreadsheet handles well. */
const MAX_EXPORT_ROWS = 100_000;

/** What a row of the report is about: its id, and its name from the table that has it. */
const GROUPS: Record<Exclude<ReportGroup, 'day'>, { id: Prisma.Sql; name: Prisma.Sql }> = {
  campaign: { id: Prisma.sql`e.campaign_id`, name: Prisma.sql`c.name` },
  creative: { id: Prisma.sql`e.creative_id`, name: Prisma.sql`m.name` },
  screen: { id: Prisma.sql`e.player_id`, name: Prisma.sql`p.name` },
  location: { id: Prisma.sql`e.location_id`, name: Prisma.sql`l.name` },
};

/** Events are kept when their screen or campaign goes, so each of these can be missing. */
const NAMES = Prisma.sql`
  LEFT JOIN ad_campaigns c ON c.tenant_id = e.tenant_id AND c.id = e.campaign_id
  LEFT JOIN advertisers a ON a.tenant_id = c.tenant_id AND a.id = c.advertiser_id
  LEFT JOIN ad_creatives r ON r.tenant_id = e.tenant_id AND r.id = e.creative_id
  LEFT JOIN media_assets m ON m.tenant_id = r.tenant_id AND m.id = r.media_id
  LEFT JOIN players p ON p.tenant_id = e.tenant_id AND p.id = e.player_id
  LEFT JOIN locations l ON l.tenant_id = e.tenant_id AND l.id = e.location_id`;

const COUNTS = Prisma.sql`
  (count(*) FILTER (WHERE e.result = 'completed'))::int AS plays,
  (count(*) FILTER (WHERE e.result = 'interrupted'))::int AS interrupted,
  (count(*) FILTER (WHERE e.result = 'error'))::int AS failed,
  coalesce(round(sum(extract(epoch FROM e.ended_at - e.started_at) * 1000)
    FILTER (WHERE e.result = 'completed')), 0)::float8 AS "playedMs"`;

type Counts = Report['totals'];

/** Counts what players say they have shown. This is not the number of people who saw it. */
@Injectable()
export class ReportsService {
  constructor(@Inject(DATABASE) private readonly db: PrismaClient) {}

  async proofOfPlay(tenantId: string, { groupBy, ...query }: ReportQuery): Promise<Report> {
    const { timezone, where } = await this.selection(tenantId, query);
    const day = dayIn(timezone);
    const { id, name } =
      groupBy === 'day' ? { id: Prisma.sql`NULL::uuid`, name: day } : GROUPS[groupBy];
    const rows = await this.db.$queryRaw<Report['rows']>`
      SELECT ${id} AS id, ${name} AS name, ${COUNTS}
      FROM playback_events e ${NAMES}
      WHERE ${where}
      GROUP BY 1, 2
      ORDER BY 2 NULLS LAST, 1`;
    const add = (key: keyof Counts) => rows.reduce((sum, row) => sum + row[key], 0);
    return {
      timezone,
      totals: {
        ...{ plays: add('plays'), interrupted: add('interrupted') },
        ...{ failed: add('failed'), playedMs: add('playedMs') },
      },
      rows,
    };
  }

  /** One line per day, creative and screen. In Dutch, for a spreadsheet with Belgian settings. */
  async export(tenantId: string, query: ReportExportQuery): Promise<string> {
    const { timezone, where } = await this.selection(tenantId, query);
    type Row = Counts &
      Record<'day' | 'screenId' | 'creativeId', string> &
      Record<
        'advertiser' | 'campaign' | 'reference' | 'media' | 'screen' | 'location',
        string | null
      >;
    const rows = await this.db.$queryRaw<Row[]>`
      SELECT ${dayIn(timezone)} AS day, a.name AS advertiser, c.name AS campaign, c.reference,
        m.name AS media, e.creative_id::text AS "creativeId", p.name AS screen,
        e.player_id::text AS "screenId", l.name AS location, ${COUNTS}
      FROM playback_events e ${NAMES}
      WHERE ${where}
      GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9
      ORDER BY 1, 2, 3, 5, 7, 6, 8, 9
      LIMIT ${MAX_EXPORT_ROWS + 1}`;
    if (rows.length > MAX_EXPORT_ROWS) {
      throw new BadRequestException('This is too much for one file. Choose a shorter period.');
    }
    const gone = '(verwijderd)';
    return toCsv([
      [
        ...['Datum', 'Adverteerder', 'Campagne', 'Referentie', 'Advertentie', 'Scherm', 'Locatie'],
        ...['Geverifieerde weergaven', 'Onderbroken', 'Mislukt', 'Speeltijd (seconden)'],
      ],
      ...rows.map((row) => [
        ...[row.day, row.advertiser ?? gone, row.campaign ?? gone, row.reference ?? ''],
        ...[row.media ?? gone, row.screen ?? gone, row.location ?? ''],
        ...[row.plays, row.interrupted, row.failed, Math.round(row.playedMs / 1000)],
      ]),
    ]);
  }

  private async selection(tenantId: string, { from, to, campaignId }: ReportExportQuery) {
    const { defaultTimezone: timezone } = await this.db.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { defaultTimezone: true },
    });
    if (campaignId !== undefined) {
      const found = await this.db.adCampaign.count({ where: { tenantId, id: campaignId } });
      if (found === 0) throw new NotFoundException('This campaign does not exist.');
    }
    const [start, end] = [from, addDays(to, 1)].map((date) =>
      toInstant(`${date}T00:00`, timezone).toISOString(),
    );
    const campaign =
      campaignId === undefined
        ? Prisma.sql`e.campaign_id IS NOT NULL`
        : Prisma.sql`e.campaign_id = ${campaignId}::uuid`;
    const where = Prisma.sql`e.tenant_id = ${tenantId}::uuid AND ${campaign}
      AND e.started_at >= ${start}::timestamptz AND e.started_at < ${end}::timestamptz`;
    return { timezone, where };
  }
}

const dayIn = (timezone: string) =>
  Prisma.sql`to_char(e.started_at AT TIME ZONE ${timezone}, 'YYYY-MM-DD')`;

/** With a byte order mark and semicolons, so that Excel in Belgium opens it correctly. */
export function toCsv(rows: (string | number)[][]): string {
  const lines = rows.map((row) => row.map(toCell).join(';'));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function toCell(value: string | number): string {
  if (typeof value === 'number') return String(value);
  // A spreadsheet runs a text that starts like this as a formula.
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[";\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
