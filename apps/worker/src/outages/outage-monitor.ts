import { OFFLINE_AFTER_SECONDS, ROLE_PERMISSIONS, tenantRoleSchema } from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import { MAIL_ENV, type MailEnv, Mailer } from '@dsignos/server-kit';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { DATABASE } from '../database.js';
import { outageMail } from './outage-mail.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** A player that comes and goes has one long outage, until it stays for this long. */
const STABLE_MINUTES = 5;
/** Players that share a connection do not go silent in the same second. Their mail waits a bit. */
const GATHER = MINUTE;
/** Per customer. What happens in between comes together in the next mail. */
const BETWEEN_MAILS = 15 * MINUTE;
const RETRY_MAIL = MINUTE;
const API_SILENT = 90_000;

const KEEP_MEASUREMENTS = 30 * DAY;
const KEEP_OUTAGES = 90 * DAY;

const ROLES = tenantRoleSchema.options.filter((role) =>
  ROLE_PERMISSIONS[role].includes('players:read'),
);

/**
 * Notices players that are silent, and mails about it. All state is in the database and every step
 * can only be won once, so several workers can do this side by side. It uses no job queue, because
 * without Redis these mails matter just as much.
 */
@Injectable()
export class OutageMonitor implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OutageMonitor.name);
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private cleanedAt = 0;

  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    @Inject(MAIL_ENV) private readonly env: MailEnv,
    private readonly mailer: Mailer,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      // A slow mail server must not make rounds pile up.
      this.running ??= this.run(new Date())
        .catch((error: unknown) => {
          this.logger.error(`Outages: ${error instanceof Error ? error.message : 'unknown'}`);
        })
        .finally(() => (this.running = undefined));
    }, MINUTE);
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  async run(now: Date): Promise<void> {
    if (now.getTime() - this.cleanedAt > 60 * MINUTE) {
      this.cleanedAt = now.getTime();
      await this.cleanUp(now);
    }
    const api = await this.db.serviceUptime.findUnique({ where: { service: 'api' } });
    // Without the API every player is silent, and that says nothing about the players.
    if (api && now.getTime() - api.seenAt.getTime() < API_SILENT) {
      await this.close(now);
      await this.open(now, api.since);
    }
    await this.mail(now);
  }

  /** Players that have never been heard are not set up yet, so those do not count. */
  private async open(now: Date, apiSince: Date): Promise<void> {
    await this.db.$executeRaw`
      INSERT INTO player_outages (tenant_id, player_id, started_at, created_at)
      SELECT p.tenant_id, p.id, p.last_seen_at, ${now}
      FROM players p JOIN tenants t ON t.id = p.tenant_id
      WHERE t.status IN ('active', 'trial') AND p.outage_alerts
        AND greatest(p.last_seen_at, ${apiSince}) + make_interval(mins => t.offline_after_minutes)
          <= ${now}
        AND p.last_seen_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM player_credentials c WHERE c.tenant_id = p.tenant_id
          AND c.player_id = p.id AND c.revoked_at IS NULL)
      ON CONFLICT DO NOTHING`;
  }

  private async close(now: Date): Promise<void> {
    await this.db.$executeRaw`
      UPDATE player_outages o SET ended_at = p.online_since
      FROM players p
      WHERE p.tenant_id = o.tenant_id AND p.id = o.player_id AND o.ended_at IS NULL
        AND p.online_since > o.started_at
        AND p.online_since <= ${now}::timestamptz - make_interval(mins => ${STABLE_MINUTES}::int)
        AND p.last_seen_at > ${now}::timestamptz - make_interval(secs => ${OFFLINE_AFTER_SECONDS}::int)`;
    // Somebody took the player out of use, or wants to hear nothing. That needs no mail.
    await this.db.$executeRaw`
      UPDATE player_outages o SET ended_at = ${now}, mailed_at = coalesce(o.mailed_at, ${now}),
        end_mailed_at = ${now}
      FROM players p JOIN tenants t ON t.id = p.tenant_id
      WHERE p.tenant_id = o.tenant_id AND p.id = o.player_id AND o.ended_at IS NULL
        AND (NOT p.outage_alerts OR t.status NOT IN ('active', 'trial')
          OR NOT EXISTS (SELECT 1 FROM player_credentials c WHERE c.tenant_id = p.tenant_id
            AND c.player_id = p.id AND c.revoked_at IS NULL))`;
  }

  /** What was over before anybody heard of it is never mailed. It stays visible in the dashboard. */
  private async mail(now: Date): Promise<void> {
    const before = (age: number) => new Date(now.getTime() - age);
    const due = await this.db.playerOutage.findMany({
      where: {
        OR: [
          { mailedAt: null, endedAt: null, createdAt: { lte: before(GATHER) } },
          {
            mailedAt: { not: null },
            endMailedAt: null,
            endedAt: { lte: before(STABLE_MINUTES * MINUTE + GATHER) },
          },
        ],
      },
      select: { tenantId: true },
      distinct: ['tenantId'],
    });
    for (const { tenantId } of due) await this.mailTenant(tenantId, now);
  }

  private async mailTenant(tenantId: string, now: Date): Promise<void> {
    const claimed = await this.db.$transaction(async (tx) => {
      const { count } = await tx.tenant.updateMany({
        where: {
          id: tenantId,
          OR: [
            { outageMailedAt: null },
            { outageMailedAt: { lte: new Date(now.getTime() - BETWEEN_MAILS) } },
          ],
        },
        data: { outageMailedAt: now },
      });
      if (count === 0) return null;
      const started = await tx.playerOutage.updateManyAndReturn({
        where: { tenantId, mailedAt: null, endedAt: null },
        data: { mailedAt: now },
        select: { id: true },
      });
      const ended = await tx.playerOutage.updateManyAndReturn({
        where: { tenantId, mailedAt: { not: null }, endedAt: { not: null }, endMailedAt: null },
        data: { endMailedAt: now },
        select: { id: true },
      });
      return { started: started.map(({ id }) => id), ended: ended.map(({ id }) => id) };
    });
    if (!claimed) return;
    const { started, ended } = claimed;
    if (started.length + ended.length === 0) return;

    const tenant = await this.db.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: {
        ...{ name: true, defaultTimezone: true },
        memberships: {
          where: { outageMail: true, role: { in: ROLES } },
          select: { user: { select: { email: true } } },
        },
      },
    });
    if (tenant.memberships.length === 0) return;
    const outages = await this.db.playerOutage.findMany({
      where: { tenantId, id: { in: [...started, ...ended] } },
      select: {
        ...{ startedAt: true, endedAt: true },
        player: { select: { name: true, location: { select: { name: true, timezone: true } } } },
      },
      orderBy: { startedAt: 'asc' },
    });
    if (outages.length === 0) return;
    const mail = outageMail(
      tenant.name,
      outages.map(({ startedAt, endedAt, player }) => ({
        ...{ startedAt, endedAt, player: player.name, location: player.location?.name ?? null },
        timezone: player.location?.timezone ?? tenant.defaultTimezone,
      })),
      `${this.env.WEB_ORIGIN}/klanten/${tenantId}/players`,
    );
    // Each their own mail, so that nobody sees the address of somebody else.
    const sent = await Promise.all(
      tenant.memberships.map(({ user }) => this.mailer.deliver({ to: user.email, ...mail })),
    );
    if (sent.some(Boolean)) return;

    // Nobody got it, so try again soon instead of keeping silent about it.
    await this.db.$transaction([
      this.db.playerOutage.updateMany({
        where: { tenantId, id: { in: started } },
        data: { mailedAt: null },
      }),
      this.db.playerOutage.updateMany({
        where: { tenantId, id: { in: ended } },
        data: { endMailedAt: null },
      }),
      this.db.tenant.update({
        where: { id: tenantId },
        data: { outageMailedAt: new Date(now.getTime() - BETWEEN_MAILS + RETRY_MAIL) },
      }),
    ]);
  }

  private async cleanUp(now: Date): Promise<void> {
    const before = (age: number) => ({ lt: new Date(now.getTime() - age) });
    await this.db.playerMeasurement.deleteMany({ where: { at: before(KEEP_MEASUREMENTS) } });
    await this.db.playerOutage.deleteMany({ where: { endedAt: before(KEEP_OUTAGES) } });
  }
}
