import { createInvoiceProvider, INVOICE_PROVIDER } from '@dsignos/billing';
import { createDatabase } from '@dsignos/database';
import {
  DATABASE_POOL,
  HealthModule,
  InfrastructureModule,
  MAIL_ENV,
  Mailer,
  MediaQueue,
  MediaStorage,
} from '@dsignos/server-kit';
import { type DynamicModule, Module } from '@nestjs/common';
import type pg from 'pg';
import { checkRadio, checkStream, checkWebPage } from './apps/address-check.js';
import { ADDRESS_CHECKS, AppFeeds, CALENDAR_FETCH } from './apps/app-feeds.js';
import { fetchText } from './apps/safe-fetch.js';
import { MetNorway, NoWeather, WEATHER_PROVIDER } from './apps/weather.js';
import { BillingJobs } from './billing/billing-jobs.js';
import { DATABASE } from './database.js';
import type { WorkerEnv } from './env.js';
import { DOCUMENT_CONVERTER, Gotenberg, NoDocumentConverter } from './media/document.js';
import { ClamdScanner, MALWARE_SCANNER, NoScanner } from './media/malware-scanner.js';
import { MediaMaintenance } from './media/media-maintenance.js';
import { MediaProcessor } from './media/media-processor.js';
import { MediaWorker } from './media/media-worker.js';
import { OutageMonitor } from './outages/outage-monitor.js';
import { PlatformMetrics } from './metrics/platform-metrics.js';
import { PlaybackRetention } from './playback/playback-retention.js';
import { VisitRetention } from './website/visit-retention.js';

/** Hosts background jobs. */
@Module({})
export class WorkerModule {
  static forRoot(env: WorkerEnv): DynamicModule {
    return {
      module: WorkerModule,
      imports: [InfrastructureModule.forRoot(env), HealthModule.forService('worker')],
      providers: [
        {
          provide: DATABASE,
          useFactory: (pool: pg.Pool) => createDatabase(pool),
          inject: [DATABASE_POOL],
        },
        {
          provide: MALWARE_SCANNER,
          useValue: env.CLAMD_URL ? new ClamdScanner(env.CLAMD_URL) : new NoScanner(),
        },
        {
          provide: DOCUMENT_CONVERTER,
          useValue: env.DOCUMENT_CONVERTER_URL
            ? new Gotenberg(env.DOCUMENT_CONVERTER_URL)
            : new NoDocumentConverter(),
        },
        { provide: MAIL_ENV, useValue: env },
        Mailer,
        MediaStorage,
        MediaQueue,
        MediaProcessor,
        MediaMaintenance,
        MediaWorker,
        { provide: INVOICE_PROVIDER, useFactory: () => createInvoiceProvider(env) },
        BillingJobs,
        {
          provide: WEATHER_PROVIDER,
          useValue: env.WEATHER_CONTACT ? new MetNorway(env.WEATHER_CONTACT) : new NoWeather(),
        },
        { provide: CALENDAR_FETCH, useValue: fetchText },
        {
          provide: ADDRESS_CHECKS,
          useValue: { webpage: checkWebPage, stream: checkStream, radio: checkRadio },
        },
        AppFeeds,
        PlatformMetrics,
        OutageMonitor,
        PlaybackRetention,
        VisitRetention,
      ],
    };
  }
}
