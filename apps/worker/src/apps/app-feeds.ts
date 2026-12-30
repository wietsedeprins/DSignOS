import {
  type AgendaSource,
  type AppData,
  appDataSchema,
  MAX_AGENDA_DAYS,
  type WeatherSource,
} from '@dsignos/contracts';
import { Prisma, type PrismaClient } from '@dsignos/database';
import { DAY } from '@dsignos/scheduling';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { DATABASE } from '../database.js';
import type { checkRadio, checkStream, checkWebPage } from './address-check.js';
import { readCalendar } from './calendar.js';
import { FeedError } from './feed-error.js';
import { fetchText } from './safe-fetch.js';
import { WEATHER_PROVIDER, type WeatherProvider, withEarlierToday } from './weather.js';

const MINUTE = 60_000;
/** Somebody who adds an app looks at the preview and waits for it. */
const EVERY = 5_000;
const AT_ONCE = 5;
/** When a worker stops halfway, another one takes over after this. */
const LEASE = 5 * MINUTE;
const AGENDA_EVERY = 15 * MINUTE;
const CHECK_EVERY = 6 * 60 * MINUTE;
const LONGEST_WAIT = 6 * 60 * MINUTE;
/** A screen without a connection goes on for two weeks with the longest agenda. */
const AGENDA_AHEAD = (MAX_AGENDA_DAYS + 14) * DAY;

/** How to get the text at an address of a customer. */
export const CALENDAR_FETCH = Symbol('CALENDAR_FETCH');
export type CalendarFetch = typeof fetchText;
/** Whether players can show or play an address, by type of app. */
export const ADDRESS_CHECKS = Symbol('ADDRESS_CHECKS');
export interface AddressChecks {
  webpage: typeof checkWebPage;
  stream: typeof checkStream;
  radio: typeof checkRadio;
}

interface Claimed {
  tenant_id: string;
  app_id: string;
  stage: string;
  revision: number;
  failures: number;
}

/**
 * Fetches the weather and calendars for apps, and looks whether the addresses that players open
 * themselves can be used. The state is in the database, so several workers can
 * do this side by side. When a source fails, screens keep what they have.
 */
@Injectable()
export class AppFeeds implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AppFeeds.name);
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | undefined;

  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    @Inject(WEATHER_PROVIDER) private readonly weather: WeatherProvider,
    @Inject(CALENDAR_FETCH) private readonly fetchCalendar: CalendarFetch,
    @Inject(ADDRESS_CHECKS) private readonly checks: AddressChecks,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      this.running ??= this.run(new Date())
        .catch((error: unknown) => {
          this.logger.error(`App data: ${error instanceof Error ? error.message : 'unknown'}`);
        })
        .finally(() => (this.running = undefined));
    }, EVERY);
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  /** Fetches everything that is due. */
  async run(now: Date): Promise<void> {
    for (;;) {
      const claimed = await this.db.$queryRaw<Claimed[]>`
        UPDATE app_feeds SET next_fetch_at = ${new Date(now.getTime() + LEASE)}
        WHERE (tenant_id, app_id, stage) IN (
          SELECT f.tenant_id, f.app_id, f.stage FROM app_feeds f JOIN tenants t ON t.id = f.tenant_id
          WHERE f.next_fetch_at <= ${now} AND t.status IN ('active', 'trial')
          ORDER BY f.next_fetch_at LIMIT ${AT_ONCE} FOR UPDATE OF f SKIP LOCKED)
        RETURNING tenant_id, app_id, stage, revision, failures`;
      await Promise.all(claimed.map((feed) => this.refresh(feed, now)));
      if (claimed.length < AT_ONCE) return;
    }
  }

  private async refresh(feed: Claimed, now: Date): Promise<void> {
    const { tenant_id: tenantId, app_id: appId, stage, revision, failures } = feed;
    // Only when nobody chose or published another place or calendar in the meantime.
    const save = (data: object) =>
      this.db.appFeed.updateMany({ where: { tenantId, appId, stage, revision }, data });
    try {
      const { data, next } = await this.fetch(feed, now);
      await save({
        ...{ data: data ?? Prisma.DbNull, fetchedAt: now, problem: null, failures: 0 },
        // Spread out, so that not everything happens in the same second.
        nextFetchAt: new Date(next.getTime() + Math.random() * 2 * MINUTE),
      });
    } catch (error) {
      if (!(error instanceof FeedError)) {
        this.logger.error(`App ${appId}: ${error instanceof Error ? error.name : 'unknown'}`);
      }
      const problem = error instanceof FeedError ? error.problem : 'unreachable';
      // That one is solved here and not at the source, and then nobody wants to wait for hours.
      const factor = problem === 'not_configured' ? 1 : 2 ** Math.min(failures, 10);
      const wait = Math.min(LONGEST_WAIT, 5 * MINUTE * factor);
      await save({
        problem,
        failures: failures + 1,
        nextFetchAt: new Date(now.getTime() + wait),
      });
    }
  }

  private async fetch(
    { tenant_id: tenantId, app_id: appId, stage }: Claimed,
    now: Date,
  ): Promise<{ data: AppData | null; next: Date }> {
    const { type, tenant, feeds, ...app } = await this.db.app.findUniqueOrThrow({
      where: { tenantId_id: { tenantId, id: appId } },
      select: {
        ...{ type: true, source: true, settings: true },
        ...{ publishedSource: true, publishedSettings: true },
        feeds: { where: { stage }, select: { data: true } },
        tenant: { select: { defaultTimezone: true } },
      },
    });
    const isDraft = stage === 'draft';
    const source = isDraft ? app.source : app.publishedSource;
    const settings = isDraft ? app.settings : app.publishedSettings;
    if (type === 'webpage' || type === 'stream' || type === 'radio') {
      await this.checks[type]((settings as { url: string }).url);
      return { data: null, next: new Date(now.getTime() + CHECK_EVERY) };
    }
    const timezone = tenant.defaultTimezone;
    if (type === 'agenda') {
      const { url } = source as AgendaSource;
      const [from, to] = [now, new Date(now.getTime() + AGENDA_AHEAD)];
      return {
        data: readCalendar(await this.fetchCalendar(url), { from, to, timezone }),
        next: new Date(now.getTime() + AGENDA_EVERY),
      };
    }
    const { data, expires } = await this.weather.forecast(source as WeatherSource, timezone);
    const previous = appDataSchema.safeParse(feeds[0]?.data).data;
    return {
      data: previous?.type === 'weather' ? withEarlierToday(data, previous) : data,
      next: expires,
    };
  }
}
