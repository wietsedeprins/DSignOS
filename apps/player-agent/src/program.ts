import { createHash } from 'node:crypto';
import {
  type ContentRef,
  type LayoutSnapshot,
  mediaKindOf,
  type MediaMimeType,
  type PlaylistSnapshot,
} from '@dsignos/contracts';
import type { Manifest, ScreenContent, ScreenItem, ScreenZone } from '@dsignos/player-protocol';
import { type Candidate, program } from '@dsignos/scheduling';

/** An image in a zone stays, but the playback log gets a line now and then. */
const STILL_MS = 60 * 60_000;
const LOOK_AHEAD = 60_000;

type Choice = Candidate & { content: ContentRef };

/** A manifest, prepared to answer again and again what plays at a given moment. */
export class Program {
  private readonly choices: Choice[];
  private readonly contents = new Map<string, { key: string; content: ScreenContent }>();

  /** Throws when the manifest cannot be used, so that this shows before it replaces another one. */
  constructor(readonly manifest: Manifest) {
    this.choices = manifest.program.map(({ createdAt, rule, ...entry }) => ({
      ...entry,
      createdAt: new Date(createdAt),
      rule: rule && {
        ...rule,
        startsAt: new Date(rule.startsAt),
        endsAt: rule.endsAt === null ? null : new Date(rule.endsAt),
      },
    }));
    for (const { content } of this.choices) this.contentOf(content);
    // Fails on a time zone that this device does not know.
    new Intl.DateTimeFormat('nl-BE', { timeZone: manifest.timezone });
    this.at(Date.now());
  }

  get isEmpty(): boolean {
    return this.choices.length === 0;
  }

  /** Null when nothing is planned at this moment. */
  at(time: number): { key: string; content: ScreenContent } | null {
    const [now] = program(this.choices, new Date(time), new Date(time + LOOK_AHEAD));
    return now?.candidate ? this.contentOf(now.candidate.content) : null;
  }

  private contentOf(ref: ContentRef) {
    const id = `${ref.type}/${ref.id}`;
    let found = this.contents.get(id);
    if (!found) {
      const content = ref.type === 'layout' ? this.layout(ref.id) : this.playlist(ref.id);
      const key = createHash('sha256').update(JSON.stringify(content)).digest('hex');
      this.contents.set(id, (found = { key, content }));
    }
    return found;
  }

  private playlist(id: string): ScreenContent {
    const zone: ScreenZone = {
      ...{ x: 0, y: 0, width: 1, height: 1, fit: 'contain', muted: false },
      content: { type: 'items', items: this.items(id) },
    };
    return { type: 'playlist', id, canvas: null, zones: [zone] };
  }

  private layout(id: string): ScreenContent {
    const { width, height, background, zones } = present(this.manifest.layouts[id]);
    return {
      type: 'layout',
      id,
      canvas: { width, height, background },
      zones: zones.map(({ x, y, width, height, fit, content }) => ({
        ...{ x, y, width, height, fit, muted: true },
        content: this.zoneContent(content),
      })),
    };
  }

  private zoneContent(content: LayoutSnapshot['zones'][number]['content']): ScreenZone['content'] {
    if (content.type === 'app') return { type: content.app };
    if (content.type === 'playlist') {
      return { type: 'items', items: this.items(content.playlistId) };
    }
    const { media } = content;
    const durationMs = mediaKindOf(media.mimeType) === 'image' ? STILL_MS : null;
    return { type: 'items', items: [toItem(media, durationMs)] };
  }

  private items(playlistId: string): ScreenItem[] {
    const { items }: PlaylistSnapshot = present(this.manifest.playlists[playlistId]);
    return items.map((item) => toItem(item, item.durationMs));
  }
}

function toItem(
  media: { mediaId: string; sha256: string; mimeType: MediaMimeType },
  durationMs: number | null,
): ScreenItem {
  const { mediaId, sha256, mimeType } = media;
  return { mediaId, url: `/media/${sha256}`, kind: mediaKindOf(mimeType), durationMs };
}

function present<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('The manifest refers to content that it does not hold');
  return value;
}
