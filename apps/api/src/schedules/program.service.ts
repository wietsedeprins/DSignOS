import type { NamedContent, ProgramSegment, RangeQuery } from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import { type Candidate, program } from '@dsignos/scheduling';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DATABASE } from '../database.js';
import { toCandidate, toContent, WITH_CONTENT } from './schedule-row.js';
import { targeting } from './screens.js';

type Choice = Candidate & { content: NamedContent };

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
    const [schedules, defaults] = await Promise.all([
      this.db.schedule.findMany({
        where: { tenantId, enabled: true, targets: { some: targeting(player) } },
        include: WITH_CONTENT,
      }),
      this.db.defaultContent.findMany({
        where: {
          tenantId,
          OR: [...targeting(player).OR, { playerId: null, screenGroupId: null }],
        },
        include: WITH_CONTENT,
      }),
    ]);
    const choices: Choice[] = [
      ...schedules.map((row) => ({ ...toCandidate(row), content: toContent(row) })),
      ...defaults.map((row) => ({
        id: row.id,
        level: row.playerId || row.screenGroupId ? ('default' as const) : ('fallback' as const),
        // What was chosen for the screen itself goes before what was chosen for its group.
        priority: row.playerId ? 2 : 1,
        createdAt: row.createdAt,
        rule: null,
        content: toContent(row),
      })),
    ];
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
