import type { ManifestContent } from '@dsignos/player-protocol';
import { isFinished } from '@dsignos/scheduling';

type Program = ManifestContent['program'];

const isEmergency = ({ level }: Program[number]) => level === 'emergency';

/** The same contents with only this program, and only what it refers to. */
function pick(content: ManifestContent, program: Program): ManifestContent {
  const idsOf = (type: 'playlist' | 'layout') =>
    program.flatMap(({ content: it }) => (it.type === type ? [it.id] : []));
  const layouts = subset(content.layouts, idsOf('layout'));
  const inLayouts = Object.values(layouts).flatMap(({ zones }) =>
    zones.flatMap(({ content: it }) => (it.type === 'playlist' ? [it.playlistId] : [])),
  );
  const playlists = subset(content.playlists, [...idsOf('playlist'), ...inLayouts]);
  return { ...content, program, playlists, layouts };
}

function subset<T>(all: Record<string, T>, ids: string[]): Record<string, T> {
  const wanted = new Set(ids);
  return Object.fromEntries(Object.entries(all).filter(([id]) => wanted.has(id)));
}

/** What to keep of an earlier manifest. An emergency from that time must not come back. */
export function toHold(earlier: ManifestContent): ManifestContent {
  const held = pick(
    earlier,
    earlier.program.filter((entry) => !isEmergency(entry)),
  );
  // Advertisements always come from what is booked and approved now.
  delete held.ads;
  return held;
}

/**
 * The contents of a player that was put back: everything as it was then, except for emergencies,
 * which always come from what is planned now.
 */
export function withHold(planned: ManifestContent, held: ManifestContent, now: Date) {
  const urgent = pick(planned, planned.program.filter(isEmergency));
  const kept = pick(
    held,
    held.program.filter(({ rule }) => rule === null || !isFinished(toRule(rule), now)),
  );
  return {
    ...planned,
    program: [...urgent.program, ...kept.program].sort((a, b) => (a.id < b.id ? -1 : 1)),
    playlists: { ...kept.playlists, ...urgent.playlists },
    layouts: { ...kept.layouts, ...urgent.layouts },
  } satisfies ManifestContent;
}

function toRule(rule: NonNullable<Program[number]['rule']>) {
  return {
    ...rule,
    startsAt: new Date(rule.startsAt),
    endsAt: rule.endsAt === null ? null : new Date(rule.endsAt),
  };
}
