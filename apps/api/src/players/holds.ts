import type { ContentRef, LayoutSnapshot, PlaylistSnapshot } from '@dsignos/contracts';
import { type ManifestContent, TAKEOVER_PRIORITY } from '@dsignos/player-protocol';
import { isFinished } from '@dsignos/scheduling';

type Program = ManifestContent['program'];

/** Somebody takes over screens on purpose, now. That also counts for a screen that was put back. */
const isUrgent = ({ level, priority }: Program[number]) =>
  level === 'emergency' || (level === 'scheduled' && priority === TAKEOVER_PRIORITY);

/** The same contents with only this program, and only what it refers to. */
function pick(content: ManifestContent, program: Program): ManifestContent {
  const { playlists, layouts } = reachable(content, program);
  const { apps = {}, music = {}, ...rest } = content;
  const picked = {
    ...{ ...rest, program },
    playlists: subset(content.playlists, playlists),
    layouts: subset(content.layouts, layouts),
  };
  const wanted = appIdsIn(picked);
  return { ...picked, ...appsPart(subset(apps, wanted), subset(music, wanted)) };
}

/** The ids of everything that this program shows, also through other playlists and layouts. */
function reachable({ playlists, layouts }: ManifestContent, program: Program) {
  const found = { playlist: new Set<string>(), layout: new Set<string>() };
  const waiting: ContentRef[] = program.map(({ content }) => content);
  for (let ref = waiting.pop(); ref; ref = waiting.pop()) {
    if (found[ref.type].has(ref.id)) continue;
    found[ref.type].add(ref.id);
    const inside = ref.type === 'layout' ? layouts[ref.id] : playlists[ref.id];
    if (inside) waiting.push(...refsIn(inside));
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
) => ({
  ...(Object.keys(apps).length > 0 && { apps }),
  ...(Object.keys(music).length > 0 && { music }),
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
  // Advertisements always come from what is booked and approved now.
  delete held.ads;
  return held;
}

/**
 * The contents of a player that was put back: everything as it was then, except for emergencies
 * and takeovers, which always come from what is planned now.
 */
export function withHold(planned: ManifestContent, held: ManifestContent, now: Date) {
  const urgent = pick(planned, planned.program.filter(isUrgent));
  const kept = pick(
    held,
    held.program.filter(({ rule }) => rule === null || !isFinished(toRule(rule), now)),
  );
  const rest = { ...planned };
  delete rest.apps;
  delete rest.music;
  return {
    ...rest,
    program: [...urgent.program, ...kept.program].sort((a, b) => (a.id < b.id ? -1 : 1)),
    playlists: { ...kept.playlists, ...urgent.playlists },
    layouts: { ...kept.layouts, ...urgent.layouts },
    ...appsPart({ ...kept.apps, ...urgent.apps }, { ...kept.music, ...urgent.music }),
  } satisfies ManifestContent;
}

function toRule(rule: NonNullable<Program[number]['rule']>) {
  return {
    ...rule,
    startsAt: new Date(rule.startsAt),
    endsAt: rule.endsAt === null ? null : new Date(rule.endsAt),
  };
}
