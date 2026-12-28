import type { DefaultContent, DefaultScope, SaveDefaultContent } from '@dsignos/contracts';
import type { Database, PrismaClient } from '@dsignos/database';
import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { contentColumns, requirePublished } from '../content/usage.js';
import { DATABASE, isUniqueViolation } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { toContent, WITH_CONTENT } from './schedule-row.js';

@Injectable()
export class DefaultContentService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string): Promise<DefaultContent> {
    const rows = await this.db.defaultContent.findMany({
      where: { tenantId },
      include: WITH_CONTENT,
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => ({ scope: scopeOf(row), content: toContent(row) }));
  }

  async save(context: TenantContext, { scope, content }: SaveDefaultContent) {
    const { tenantId } = context;
    const change = this.db.$transaction(async (tx) => {
      await requireScope(tx, tenantId, scope);
      if (content) await requirePublished(tx, tenantId, content);
      const columns = {
        playerId: scope.type === 'player' ? scope.id : null,
        screenGroupId: scope.type === 'screen_group' ? scope.id : null,
      };
      await tx.defaultContent.deleteMany({ where: { tenantId, ...columns } });
      if (content) {
        await tx.defaultContent.create({
          data: { tenantId, ...columns, ...contentColumns(content) },
        });
      }
      await this.audit.record(tx, context, {
        action: 'default_content.changed',
        resourceType: scope.type,
        resourceId: scope.type === 'tenant' ? tenantId : scope.id,
        metadata: { content },
      });
    });
    await change.catch((error: unknown) => {
      if (!isUniqueViolation(error)) throw error;
      throw new ConflictException('Somebody else changed this at the same moment.');
    });
    return this.list(tenantId);
  }
}

async function requireScope(tx: Database, tenantId: string, scope: DefaultScope): Promise<void> {
  if (scope.type === 'tenant') return;
  const where = { tenantId, id: scope.id };
  const count =
    scope.type === 'player'
      ? await tx.player.count({ where })
      : await tx.screenGroup.count({ where });
  if (count === 0) throw new BadRequestException('This screen or screen group does not exist.');
}

function scopeOf(row: { playerId: string | null; screenGroupId: string | null }): DefaultScope {
  if (row.playerId) return { type: 'player', id: row.playerId };
  if (row.screenGroupId) return { type: 'screen_group', id: row.screenGroupId };
  return { type: 'tenant' };
}
