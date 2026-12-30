import {
  type ContentRef,
  type LayoutSnapshot,
  linksIn,
  type PlaylistSnapshot,
} from '@dsignos/contracts';
import { type ManifestContent, TAKEOVER_PRIORITY } from '@dsignos/player-protocol';
import { isFinished } from '@dsignos/scheduling';

type Program = ManifestContent['program'];

/** Somebody takes over screens on purpose, now. That also counts for a screen that was put back. */
const isUrgent = ({ level, priority }: Program[number]) =>
  level === 'emergency' || (level === 'scheduled' && priority === TAKEOVER_PRIORITY);

type Triggers = NonNullable<ManifestContent['triggers']>;

/** The same contents with only this program and these buttons, and only what they refer to. */
function pick(
  content: ManifestContent,
  program: Program,
  triggers: Triggers = [],
): ManifestContent {
  const { playlists, layouts } = reachable(content, [...program, ...triggers]);
  const { apps = {}, music = {}, pictures = {}, triggers: _, ...rest } = content;
  const picked = {
    ...{ ...rest, program },
    playlists: subset(content.playlists, playlists),
    layouts: subset(content.layouts, layouts),
  };
  const wanted = appIdsIn(picked);
  return {
    ...picked,
    ...(triggers.length > 0 && { triggers }),
    ...appsPart(subset(apps, wanted), subset(music, wanted), subset(pictures, wanted)),
  };
}

/**
 * The ids of everything that these show, also through other playlists and layouts, and what a touch
 * opens.
 */
function reachable(
  { playlists, layouts }: ManifestContent,
  starts: { content: ContentRef }[],
  follow: typeof refsIn = refsAndLinksIn,
) {
  const found = { playlist: new Set<string>(), layout: new Set<string>() };
  const waiting: ContentRef[] = starts.map(({ content }) => content);
  for (let ref = waiting.pop(); ref; ref = waiting.pop()) {
    if (found[ref.type].has(ref.id)) continue;
    found[ref.type].add(ref.id);
    const inside = ref.type === 'layout' ? layouts[ref.id] : playlists[ref.id];
    if (inside) waiting.push(...follow(inside));
  }
  return { playlists: [...found.playlist], layouts: [...found.layout] };
}

/** The playlists and layouts that a playlist or layout shows. */
export function refsIn(snapshot: PlaylistSnapshot | LayoutSnapshot): ContentRef[] {
  if ('zones' in snapshot) {
    return snapshot.zones.flatMap(({ content }) =>
      content.type === 'playlist' ? [{ type: 'playlist' as const, id: content.playlistId }] : [],
    );
  }
  return (snapshot.more ?? []).flatMap(({ content }): ContentRef[] => {
    if (content.type === 'playlist') return [{ type: 'playlist', id: content.playlistId }];
    return content.type === 'layout' ? [{ type: 'layout', id: content.layoutId }] : [];
  });
}

export const refsAndLinksIn = (snapshot: PlaylistSnapshot | LayoutSnapshot): ContentRef[] => [
  ...refsIn(snapshot),
  ...('zones' in snapshot ? linksIn(snapshot) : []),
];

/**
 * The places for advertisements that a screen fills. What a visitor opens has none, and neither do
 * screens that play in sync: each could have another advertisement, of another length.
 */
export function placementsIn(content: ManifestContent): string[] {
  if (content.sync) return [];
  const { playlists } = reachable(content, content.program, refsIn);
  const slots = playlists.flatMap((id) => content.playlists[id]?.adSlots ?? []);
  return [...new Set(slots.map(({ placementId }) => placementId))];
}

/** The apps that these playlists and layouts show, and their music. */
export function appIdsIn({
  playlists,
  layouts,
}: Pick<ManifestContent, 'playlists' | 'layouts'>): string[] {
  const slots = [
    ...Object.values(playlists).flatMap(({ apps = [], more = [] }) => [
      ...apps,
      ...more.flatMap(({ content }) => (content.type === 'app' ? [content] : [])),
    ]),
    ...Object.values(layouts).flatMap(({ appZones = [] }) => appZones),
  ];
  const music = [...Object.values(playlists), ...Object.values(layouts)].flatMap(
    ({ musicAppId }) => musicAppId ?? [],
  );
  return [...new Set([...slots.map(({ appId }) => appId), ...music])];
}

/** Left out when there are none, so that players without apps do not get a new manifest. */
export const appsPart = (
  apps: NonNullable<ManifestContent['apps']>,
  music: NonNullable<ManifestContent['music']>,
  pictures: NonNullable<ManifestContent['pictures']>,
) => ({
  ...(Object.keys(apps).length > 0 && { apps }),
  ...(Object.keys(music).length > 0 && { music }),
  ...(Object.keys(pictures).length > 0 && { pictures }),
});

function subset<T>(all: Record<string, T>, ids: string[]): Record<string, T> {
  const wanted = new Set(ids);
  return Object.fromEntries(Object.entries(all).filter(([id]) => wanted.has(id)));
}

/**
 * What to keep of an earlier manifest. An emergency or a takeover from that time must not come
 * back.
 */
export function toHold(earlier: ManifestContent): ManifestContent {
  const held = pick(
    earlier,
    earlier.program.filter((entry) => !isUrgent(entry)),
  );
  // Advertisements always come from what is booked and approved now. How the screens of a group hang
  // and when the television is on do not go back in time either.
  delete held.ads;
  delete held.sync;
  delete held.device;
  return held;
}

/**
 * The contents of a player that was put back: everything as it was then, except for emergencies,
 * takeovers and buttons, which always come from what is planned now.
 */
export function withHold(planned: ManifestContent, held: ManifestContent, now: Date) {
  const urgent = pick(planned, planned.program.filter(isUrgent), planned.triggers);
  const kept = pick(
    held,
    held.program.filter(({ rule }) => rule === null || !isFinished(toRule(rule), now)),
  );
  const rest = { ...planned };
  delete rest.apps;
  delete rest.music;
  delete rest.pictures;
  return {
    ...rest,
    program: [...urgent.program, ...kept.program].sort((a, b) => (a.id < b.id ? -1 : 1)),
    playlists: { ...kept.playlists, ...urgent.playlists },
    layouts: { ...kept.layouts, ...urgent.layouts },
    ...appsPart(
      { ...kept.apps, ...urgent.apps },
      { ...kept.music, ...urgent.music },
      { ...kept.pictures, ...urgent.pictures },
    ),
  } satisfies ManifestContent;
}

function toRule(rule: NonNullable<Program[number]['rule']>) {
  return {
    ...rule,
    startsAt: new Date(rule.startsAt),
    endsAt: rule.endsAt === null ? null : new Date(rule.endsAt),
  };
}
