import {
  type Measurements,
  type MeasurementQuery,
  MEASUREMENT_STEPS,
  type Telemetry,
} from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DATABASE } from '../database.js';
import type { PlayerContext } from '../identity/access.js';
import { HOUR, MINUTE } from '../identity/tokens.js';

const STORED_STEP = MEASUREMENT_STEPS[24] * MINUTE;

const stepOf = (time: number, length: number) => new Date(Math.floor(time / length) * length);

/** The history of a player: one heartbeat out of every five minutes. */
@Injectable()
export class MeasurementsService {
  constructor(@Inject(DATABASE) private readonly db: PrismaClient) {}

  async store(
    { tenantId, playerId }: PlayerContext,
    { temperatureC, network, diskFreeBytes }: Omit<Telemetry, 'state'>,
    now: Date,
  ): Promise<void> {
    await this.db.playerMeasurement.createMany({
      data: {
        ...{ tenantId, playerId, at: stepOf(now.getTime(), STORED_STEP) },
        ...{ temperatureC, signalPercent: network.signalPercent ?? null, diskFreeBytes },
      },
      skipDuplicates: true,
    });
  }

  async list(tenantId: string, id: string, { hours }: MeasurementQuery): Promise<Measurements> {
    if ((await this.db.player.count({ where: { tenantId, id } })) === 0) {
      throw new NotFoundException('This player does not exist.');
    }
    const stepMinutes = MEASUREMENT_STEPS[hours];
    const to = new Date();
    const from = stepOf(to.getTime() - hours * HOUR, stepMinutes * MINUTE);
    const points = await this.db.$queryRaw<
      { at: Date; temperature: number | null; signal: number | null; free: bigint }[]
    >`
      SELECT date_bin(make_interval(mins => ${stepMinutes}::int), at, ${from}) AS at,
        max(temperature_c)::float8 AS temperature, min(signal_percent)::float8 AS signal,
        min(disk_free_bytes) AS free
      FROM player_measurements
      WHERE tenant_id = ${tenantId}::uuid AND player_id = ${id}::uuid AND at >= ${from}
      GROUP BY 1 ORDER BY 1`;
    return {
      ...{ from: from.toISOString(), to: to.toISOString(), stepMinutes },
      points: points.map(({ at, temperature, signal, free }) => ({
        at: at.toISOString(),
        temperatureC: temperature && Math.round(temperature * 10) / 10,
        signalPercent: signal && Math.round(signal),
        diskFreeBytes: Number(free),
      })),
    };
  }
}
