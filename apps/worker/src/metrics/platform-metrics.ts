import { OFFLINE_AFTER_SECONDS } from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import { MediaQueue } from '@dsignos/server-kit';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Gauge, register } from 'prom-client';
import { DATABASE } from '../database.js';

const PLAYERS = 'dsignos_players';
const JOBS = 'dsignos_media_jobs';
const INVOICES = 'dsignos_invoices_need_attention';

/** Numbers about the platform as a whole. None of them says anything about one customer. */
@Injectable()
export class PlatformMetrics implements OnModuleDestroy {
  constructor(@Inject(DATABASE) db: PrismaClient, media: MediaQueue) {
    new Gauge({
      name: PLAYERS,
      help: 'Players of active customers that belong to a device.',
      labelNames: ['state'],
      async collect() {
        const where = {
          tenant: { status: { in: ['active', 'trial'] } },
          credentials: { some: { revokedAt: null, confirmedAt: { not: null } } },
        };
        const since = new Date(Date.now() - OFFLINE_AFTER_SECONDS * 1000);
        const [all, online] = await Promise.all([
          db.player.count({ where }),
          db.player.count({ where: { ...where, lastSeenAt: { gt: since } } }),
        ]);
        this.set({ state: 'online' }, online);
        this.set({ state: 'offline' }, all - online);
      },
    });
    new Gauge({
      name: JOBS,
      help: 'Uploads that wait for the worker, or that it could not process.',
      labelNames: ['state'],
      async collect() {
        const [checks, conversions] = await Promise.all(
          [media.queue, media.conversions].map((it) =>
            it.getJobCounts('waiting', 'active', 'failed'),
          ),
        );
        for (const [state, count] of Object.entries(checks ?? {})) {
          this.set({ state }, count + (conversions?.[state] ?? 0));
        }
      },
    });
    new Gauge({
      name: INVOICES,
      help: 'Invoices that the payment provider refused or could not deliver.',
      async collect() {
        this.set(
          await db.invoice.count({
            where: {
              OR: [
                { status: 'failed' },
                { status: { in: ['draft', 'sending'] }, error: { not: null } },
                { peppolStatus: 'failed' },
              ],
            },
          }),
        );
      },
    });
  }

  onModuleDestroy(): void {
    for (const name of [PLAYERS, JOBS, INVOICES]) register.removeSingleMetric(name);
  }
}
