import {
  type CalendarEntry,
  type CalendarQuery,
  type CheckSchedule,
  type Page,
  type PageQuery,
  type SaveSchedule,
  saveScheduleSchema,
  type Schedule,
  type ScheduleDetail,
  type ScheduleLevel,
  type ScheduleWarning,
  type Target,
  type UpdateSchedule,
} from '@dsignos/contracts';
import type { Database, Prisma, PrismaClient } from '@dsignos/database';
import {
  byPrecedence,
  existsLocally,
  firstOverlap,
  isFinished,
  occurrences,
  toInstant,
  toLocal,
} from '@dsignos/scheduling';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { contentColumns, requirePublished } from '../content/usage.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { DAY } from '../identity/tokens.js';
import { requireFeatures } from '../plan/features.js';
import { toPage, ZodPipe } from '../validation.js';
import {
  recurrenceColumns,
  SCHEDULE,
  type ScheduleRow,
  toCandidate,
  toContent,
  toRule,
  toSchedule,
  toTargets,
} from './schedule-row.js';
import { requireTargets, screensOf, targetColumns, targeting } from './screens.js';

const complete = new ZodPipe(saveScheduleSchema);

/** What a schedule may still play from this moment on, to leave old ones out of a query. */
const notOverBefore = (time: Date) =>
  ({
    OR: [
      { endsAt: null },
      { endsAt: { gt: time } },
      { NOT: { weekdays: { isEmpty: true }, repeatRule: null }, repeatUntil: null },
      // Its last time can go on for a day, and for up to a year when it repeats less often.
      { repeatUntil: { gte: new Date(time.getTime() - 3 * DAY) } },
      {
        repeatRule: { not: null },
        repeatUntil: { gte: new Date(time.getTime() - 370 * DAY) },
      },
    ],
  }) satisfies Prisma.ScheduleWhereInput;

@Injectable()
export class SchedulesService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, { cursor, limit }: PageQuery): Promise<Page<Schedule>> {
    const rows = await this.db.schedule.findMany({
      where: { tenantId, ...(cursor === undefined ? {} : { id: { gt: cursor } }) },
      include: SCHEDULE,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    const now = new Date();
    return toPage(
      rows,
      limit,
      (row) => row.id,
      (row) => toSchedule(row, now),
    );
  }

  async get(tenantId: string, id: string): Promise<ScheduleDetail> {
    const row = await find(this.db, tenantId, id);
    const warnings = await this.warningsFor(tenantId, toInput(row), row);
    return { ...toSchedule(row, new Date()), warnings };
  }

  /** What somebody should know before saving. Saving itself is never stopped by a warning. */
  async check(tenantId: string, { id, schedule }: CheckSchedule): Promise<ScheduleWarning[]> {
    const existing = id === undefined ? undefined : await find(this.db, tenantId, id);
    requireRealTimes(schedule);
    return this.warningsFor(tenantId, schedule, existing);
  }

  async create(context: TenantContext, input: SaveSchedule): Promise<ScheduleDetail> {
    const { tenantId } = context;
    requireLevel(context, input.level);
    const id = await this.db.$transaction(async (tx) => {
      if (input.level === 'takeover') await requireFeatures(tx, tenantId, ['takeovers']);
      const data = await prepare(tx, tenantId, input);
      const { id } = await tx.schedule.create({
        data: { ...data, tenantId },
        select: { id: true },
      });
      await saveTargets(tx, tenantId, id, input.targets);
      await this.audit.record(tx, context, {
        action: 'schedule.created',
        resourceType: 'schedule',
        resourceId: id,
        metadata: { level: input.level, enabled: input.enabled },
      });
      return id;
    });
    return this.get(tenantId, id);
  }

  async update(
    context: TenantContext,
    id: string,
    changes: UpdateSchedule,
  ): Promise<ScheduleDetail> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      // Two people who change different things at once must not undo each other.
      await tx.$queryRaw`
        SELECT 1 FROM schedules WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      const row = await find(tx, tenantId, id);
      requireLevel(context, row.level as ScheduleLevel);
      const input = complete.transform({ ...toInput(row), ...changes });
      requireLevel(context, input.level);
      // Whoever has it already can still end it.
      const goesOn = input.level === 'takeover' && input.enabled;
      if (goesOn) await requireFeatures(tx, tenantId, ['takeovers']);
      const data = await prepare(tx, tenantId, input);
      await tx.schedule.update({ where: { tenantId_id: { tenantId, id } }, data });
      if (changes.targets) {
        await tx.scheduleTarget.deleteMany({ where: { tenantId, scheduleId: id } });
        await saveTargets(tx, tenantId, id, input.targets);
      }
      await this.audit.record(tx, context, {
        action: 'schedule.updated',
        resourceType: 'schedule',
        resourceId: id,
        metadata: { fields: Object.keys(changes), level: input.level, enabled: input.enabled },
      });
    });
    return this.get(tenantId, id);
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      const { level } = await find(tx, tenantId, id);
      requireLevel(context, level as ScheduleLevel);
      const { count } = await tx.schedule.deleteMany({ where: { tenantId, id } });
      if (count === 0) throw notFound();
      await this.audit.record(tx, context, {
        action: 'schedule.deleted',
        resourceType: 'schedule',
        resourceId: id,
        metadata: { level },
      });
    });
  }

  /** Every time that something is planned, also when something stronger plays then. */
  async calendar(tenantId: string, query: CalendarQuery): Promise<CalendarEntry[]> {
    const [from, to] = [new Date(query.from), new Date(query.to)];
    let targets: Prisma.ScheduleTargetListRelationFilter | undefined;
    if (query.playerId !== undefined) {
      const player = await this.db.player.findFirst({
        where: { tenantId, id: query.playerId },
        select: { id: true, screenGroupId: true },
      });
      if (!player) throw new NotFoundException('This player does not exist.');
      targets = { some: targeting(player) };
    }
    const rows = await this.db.schedule.findMany({
      where: {
        ...{ tenantId, enabled: true, startsAt: { lt: to }, ...notOverBefore(from) },
        ...(targets && { targets }),
      },
      include: SCHEDULE,
    });
    return rows
      .map(toCandidate)
      .sort(byPrecedence)
      .flatMap(({ row }) =>
        occurrences(toRule(row), from, to).map(({ start, end }) => ({
          scheduleId: row.id,
          name: row.name,
          content: toContent(row),
          level: row.level as ScheduleLevel,
          priority: row.priority,
          startsAt: start.toISOString(),
          endsAt: end?.toISOString() ?? null,
        })),
      )
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  private async warningsFor(
    tenantId: string,
    input: SaveSchedule,
    existing?: ScheduleRow,
  ): Promise<ScheduleWarning[]> {
    const now = new Date();
    const times = toColumns(input);
    const own = toCandidate({
      ...times,
      id: existing?.id ?? '',
      createdAt: existing?.createdAt ?? now,
    });
    const rule = toRule(times);
    if (isFinished(rule, now)) return [{ type: 'finished' }];
    const screens = await screensOf(this.db, tenantId, input.targets);
    if (screens.length === 0) return [{ type: 'no_screens' }];

    const warnings: ScheduleWarning[] = [];
    const others = await this.db.schedule.findMany({
      where: {
        ...{ tenantId, enabled: true, level: input.level, priority: input.priority },
        ...notOverBefore(now),
        ...(existing && { id: { not: existing.id } }),
      },
      include: SCHEDULE,
      orderBy: { id: 'asc' },
    });
    for (const row of others) {
      const content = toContent(row);
      if (content.type === input.content.type && content.id === input.content.id) continue;
      const targets = new Set(toTargets(row).map(({ id }) => id));
      const shared = screens.filter(
        ({ id, screenGroupId }) =>
          targets.has(id) || (screenGroupId !== null && targets.has(screenGroupId)),
      );
      const firstAt = shared.length > 0 && firstOverlap(rule, toRule(row), now);
      if (!firstAt) continue;
      warnings.push({
        type: 'overlap',
        schedule: { id: row.id, name: row.name },
        firstAt: firstAt.toISOString(),
        wins: byPrecedence(own, toCandidate(row)) < 0,
        screens: shared.map(({ name }) => name),
      });
    }

    // Brussels and Paris are different names for the same time, so compare the clocks.
    const moments = [times.startsAt, new Date(times.startsAt.getTime() + 182 * DAY)];
    const elsewhere = screens.filter(({ timezone }) =>
      moments.some((moment) => toLocal(moment, timezone) !== toLocal(moment, input.timezone)),
    );
    if (elsewhere.length > 0) {
      warnings.push({ type: 'other_timezone', screens: elsewhere.map(({ name }) => name) });
    }
    return warnings;
  }
}

async function find(db: Database, tenantId: string, id: string): Promise<ScheduleRow> {
  const row = await db.schedule.findUnique({
    where: { tenantId_id: { tenantId, id } },
    include: SCHEDULE,
  });
  if (!row) throw notFound();
  return row;
}

/** An editor may plan and take over screens for a while, but not start, change or end an emergency. */
function requireLevel({ permissions }: TenantContext, level: ScheduleLevel): void {
  if (level === 'emergency' && !permissions.includes('emergency:manage')) {
    throw new ForbiddenException('Your role does not allow this.');
  }
}

function requireRealTimes({ start, end, timezone }: SaveSchedule): void {
  if (!existsLocally(start, timezone) || (end !== null && !existsLocally(end, timezone))) {
    throw new BadRequestException('This time does not exist, because summer time begins then.');
  }
}

function toColumns(input: SaveSchedule) {
  const { name, level, priority, timezone, enabled, recurrence } = input;
  return {
    ...{ name, level, priority, timezone, enabled },
    ...contentColumns(input.content),
    startsAt: toInstant(input.start, timezone),
    endsAt: input.end === null ? null : toInstant(input.end, timezone),
    ...recurrenceColumns(recurrence),
  };
}

/** Checks everything that depends on the database or the timezone. */
async function prepare(tx: Database, tenantId: string, input: SaveSchedule) {
  requireRealTimes(input);
  await requirePublished(tx, tenantId, input.content);
  await requireTargets(tx, tenantId, input.targets);
  return toColumns(input);
}

async function saveTargets(
  tx: Database,
  tenantId: string,
  scheduleId: string,
  targets: Target[],
): Promise<void> {
  await tx.scheduleTarget.createMany({
    data: targets.map((target) => ({ tenantId, scheduleId, ...targetColumns(target) })),
  });
}

function toInput(row: ScheduleRow): SaveSchedule {
  const { name, level, priority, timezone, start, end, recurrence, enabled } = toSchedule(
    row,
    new Date(),
  );
  const { type, id } = toContent(row);
  return {
    ...{ name, level, priority, timezone, start, end, recurrence, enabled },
    content: { type, id },
    targets: toTargets(row).map((target) => ({ type: target.type, id: target.id })),
  };
}

/** Also the answer for a schedule of another tenant, so ids cannot be probed. */
function notFound(): NotFoundException {
  return new NotFoundException('This schedule does not exist.');
}
