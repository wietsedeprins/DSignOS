import type { Database, PrismaClient } from '@dsignos/database';
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE } from '../database.js';
import type { PlayerContext } from '../identity/access.js';
import { createToken, DAY, hashToken } from '../identity/tokens.js';
import { OPEN_TENANT_STATUSES } from '../tenants/tenant-status.js';

export const ROTATE_AFTER = 30 * DAY;

/**
 * Every device has its own random secret, of which only the hash is stored. All changes to the
 * access of a player lock its row first, so that pairing, rotating and revoking cannot mix.
 */
@Injectable()
export class PlayerCredentials {
  constructor(@Inject(DATABASE) private readonly db: PrismaClient) {}

  async authenticate(credential: string): Promise<PlayerContext | null> {
    const found = await this.db.playerCredential.findFirst({
      where: {
        credentialHash: hashToken(credential),
        revokedAt: null,
        player: { tenant: { status: { in: OPEN_TENANT_STATUSES } } },
      },
    });
    if (!found) return null;
    const player = {
      tenantId: found.tenantId,
      playerId: found.playerId,
      credentialId: found.id,
    };
    if (found.confirmedAt === null && !(await this.confirm(player))) return null;
    return player;
  }

  /** Makes a credential. Others stay valid until the device uses this one. */
  async issue(db: Database, tenantId: string, playerId: string): Promise<string> {
    const { token, hash } = createToken();
    await db.playerCredential.create({ data: { tenantId, playerId, credentialHash: hash } });
    return token;
  }

  /**
   * Replaces the credential in use. The old one keeps working until the new one arrives, because
   * an answer that gets lost would otherwise lock the device out for good.
   */
  async rotate(db: Database, player: PlayerContext): Promise<string | null> {
    const { tenantId, playerId, credentialId } = player;
    if (!(await lockPlayer(db, tenantId, playerId))) return null;
    const active = await db.playerCredential.findFirst({
      where: { id: credentialId, tenantId, revokedAt: null },
    });
    if (!active) return null;
    await db.playerCredential.deleteMany({ where: { tenantId, playerId, confirmedAt: null } });
    return this.issue(db, tenantId, playerId);
  }

  /** Shuts out the current device, and drops what was waiting for it. Lock the player first. */
  async endAccess(db: Database, tenantId: string, playerId: string): Promise<number> {
    const now = new Date();
    const { count } = await db.playerCredential.updateMany({
      where: { tenantId, playerId, revokedAt: null },
      data: { revokedAt: now },
    });
    await db.pairingCode.deleteMany({ where: { tenantId, playerId, consumedAt: null } });
    await db.playerCommand.updateMany({
      where: { tenantId, playerId, status: { in: ['queued', 'sent'] } },
      data: { status: 'expired' },
    });
    return count;
  }

  /** The device holds the new credential, so the ones before it can go. */
  private confirm({ tenantId, playerId, credentialId }: PlayerContext): Promise<boolean> {
    return this.db.$transaction(async (tx) => {
      await lockPlayer(tx, tenantId, playerId);
      const now = new Date();
      const { count } = await tx.playerCredential.updateMany({
        where: { id: credentialId, tenantId, revokedAt: null },
        data: { confirmedAt: now },
      });
      if (count === 0) return false;
      await tx.playerCredential.updateMany({
        where: { tenantId, playerId, id: { not: credentialId }, revokedAt: null },
        data: { revokedAt: now },
      });
      return true;
    });
  }
}

/** False when the player does not exist in this tenant. */
export async function lockPlayer(
  tx: Database,
  tenantId: string,
  playerId: string,
): Promise<boolean> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM players
    WHERE tenant_id = ${tenantId}::uuid AND id = ${playerId}::uuid FOR UPDATE`;
  return rows.length > 0;
}
