import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assetsOf, canonicalJson, type Manifest, ManifestSigner, openManifest } from './index.js';

const media = (sha256: string) => ({
  ...{ mediaId: randomUUID(), mimeType: 'image/png' as const, sha256: sha256.repeat(64) },
  ...{ sizeBytes: 100, width: 1920, height: 1080 },
});
const shared = media('a');
const [playlistId, layoutId] = [randomUUID(), randomUUID()];
const zone = { name: 'Zone', x: 0, y: 0, width: 100, height: 100, fit: 'cover' as const };
const manifest: Manifest = {
  schemaVersion: 1,
  playerId: randomUUID(),
  version: 3,
  issuedAt: '2026-12-29T10:00:00.000Z',
  timezone: 'Europe/Brussels',
  program: [],
  playlists: {
    [playlistId]: { schemaVersion: 1, items: [{ ...shared, durationMs: 10_000 }] },
  },
  layouts: {
    [layoutId]: {
      ...{ schemaVersion: 1, width: 1920, height: 1080, background: '#000000' },
      zones: [
        { ...zone, content: { type: 'media', media: shared } },
        { ...zone, content: { type: 'media', media: media('b') } },
        { ...zone, content: { type: 'app', app: 'clock' } },
      ],
    },
  },
};

it('writes the same content as the same text', () => {
  expect(canonicalJson({ b: [1, { d: null, c: 'é"' }], a: true })).toBe(
    '{"a":true,"b":[1,{"c":"é\\"","d":null}]}',
  );
  expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }));
  expect(() => canonicalJson(NaN)).toThrow();
});

it('lists every file once, also those of advertisements', () => {
  expect(assetsOf(manifest).map(({ sha256 }) => sha256[0])).toEqual(['a', 'b']);
  const ad = {
    ...{ id: randomUUID(), campaignId: randomUUID(), placementId: randomUUID() },
    rule: {
      ...{ timezone: 'Europe/Brussels', recurrence: { weekdays: [1], until: '2027-01-31' } },
      ...{ startsAt: '2027-01-01T08:00:00.000Z', endsAt: '2027-01-01T16:00:00.000Z' },
    },
    creatives: [shared, media('c')].map((it) => ({
      ...{ ...it, creativeId: randomUUID(), durationMs: 10_000 },
    })),
    ...{ maxPlaysPerDay: null, share: null },
  };
  const files = assetsOf({ ...manifest, ads: [ad] });
  expect(files.map(({ sha256 }) => sha256[0])).toEqual(['a', 'b', 'c']);
});

it('also lists files with limits', () => {
  const always = { at: 0, when: [], screenTags: [] };
  const files = assetsOf({
    playlists: {
      [playlistId]: {
        ...{ schemaVersion: 1, items: [] },
        more: [
          { ...always, content: { type: 'media', media: media('d'), durationMs: 1_000 } },
          { ...always, content: { type: 'playlist', playlistId } },
        ],
      },
    },
    layouts: {
      [layoutId]: {
        ...{ schemaVersion: 1, width: 1920, height: 1080, background: '#000000', zones: [] },
        limitedZones: [{ ...zone, at: 0, media: media('e'), when: [] }],
      },
    },
  });
  expect(files.map(({ sha256 }) => sha256[0])).toEqual(['d', 'e']);
});

describe('signature', () => {
  const signer = new ManifestSigner('a secret for tests');
  const signed = signer.sign(canonicalJson(manifest));

  it('lets the player read what the API signed, also after a restart of the API', () => {
    expect(openManifest(signed, signer.publicKey)).toEqual(manifest);
    expect(new ManifestSigner('a secret for tests').publicKey).toBe(signer.publicKey);
  });

  it('refuses a changed manifest, a changed signature and another key', () => {
    const changed = { ...signed, payload: signed.payload.replace('"version":3', '"version":4') };
    expect(changed.payload).not.toBe(signed.payload);
    expect(() => openManifest(changed, signer.publicKey)).toThrow('signature');
    expect(() => openManifest({ ...signed, signature: '' }, signer.publicKey)).toThrow('signature');
    const other = new ManifestSigner('another secret').publicKey;
    expect(() => openManifest(signed, other)).toThrow('signature');
  });

  it('refuses contents that do not fit the contract, such as a path for a checksum', () => {
    const text = signed.payload.replaceAll('a'.repeat(64), '../../etc/passwd');
    expect(() => openManifest(signer.sign(text), signer.publicKey)).toThrow();
  });
});
