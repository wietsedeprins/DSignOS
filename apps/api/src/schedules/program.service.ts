import type { ProgramSegment, RangeQuery } from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import { program } from '@dsignos/scheduling';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DATABASE } from '../database.js';
import { choicesFor } from './choices.js';

/** Decides what a screen really plays: emergency, then scheduled, then default, then fallback. */
@Injectable()
export class ProgramService {
  constructor(@Inject(DATABASE) private readonly db: PrismaClient) {}

  async forPlayer(
    tenantId: string,
    playerId: string,
    range: RangeQuery,
  ): Promise<ProgramSegment[]> {
    const player = await this.db.player.findUnique({
      where: { tenantId_id: { tenantId, id: playerId } },
      select: { id: true, screenGroupId: true },
    });
    if (!player) throw new NotFoundException('This player does not exist.');
    const choices = await choicesFor(this.db, tenantId, player);
    return program(choices, new Date(range.from), new Date(range.to)).map(
      ({ start, end, candidate }) => ({
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        playing: candidate && {
          level: candidate.level,
          content: candidate.content,
          scheduleId: candidate.rule ? candidate.id : null,
        },
      }),
    );
  }
}
