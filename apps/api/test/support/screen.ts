import type { PairingOffer, Player } from '@dsignos/contracts';
import { type ManifestReply, openManifest } from '@dsignos/player-protocol';
import request from 'supertest';
import { bodyOf, type Harness } from './harness.js';

/** A customer with one screen, and the device behind it. */
export async function pairedScreen(harness: Harness) {
  const tenantId = await harness.createTenant();
  const owner = await harness.member(tenantId, 'owner');
  const player = await bodyOf<Player>(owner.post('/players', { name: 'Toog' }).expect(201));
  const offer = await bodyOf<PairingOffer>(
    harness.client().post('/players/pairing-codes').expect(201),
  );
  await owner.post(`/players/${player.id}/pair`, { code: offer.code }).expect(200);
  const call = (method: 'get' | 'post', path: string) =>
    request(harness.app.getHttpServer())
      [method](`/api/v1/players${path}`)
      .set('Authorization', `Bearer ${offer.credential}`);

  /** Null when nothing is newer than `have`. */
  const manifest = async (have?: number) => {
    const query = have === undefined ? '' : `?have=${have}`;
    const reply = await bodyOf<ManifestReply>(call('get', `/manifest${query}`).expect(200));
    if (!reply.manifest) return null;
    const { downloads, ...signed } = reply.manifest;
    return { ...openManifest(signed, offer.manifestKey), downloads };
  };
  const current = async () => {
    const found = await manifest();
    if (!found) throw new Error('No manifest');
    return found;
  };
  return { tenantId, owner, playerId: player.id, call, manifest, current };
}

/** An image that a player can download. */
export async function mediaWithFile(
  harness: Harness,
  tenantId: string,
  data: object = {},
): Promise<{ id: string; sha256: string }> {
  const id = await harness.readyMedia(tenantId, data);
  const { sha256 } = await harness.db.mediaAsset.findUniqueOrThrow({ where: { id } });
  await harness.db.mediaFile.create({
    data: {
      ...{ tenantId, assetId: id, kind: 'original', objectKey: `media/${tenantId}/${id}/original` },
      ...{ mimeType: 'image/png', sizeBytes: 100, sha256: sha256 ?? '', width: 1920, height: 1080 },
    },
  });
  return { id, sha256: sha256 ?? '' };
}
