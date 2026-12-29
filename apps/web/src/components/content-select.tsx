'use client';

import {
  type ContentRef,
  layoutSchema,
  type NamedContent,
  pageSchema,
  playlistSchema,
  type Publication,
} from '@dsignos/contracts';
import { fetchAll } from '../lib/api';
import { byName } from '../lib/labels';

const playlistPages = pageSchema(playlistSchema);
const layoutPages = pageSchema(layoutSchema);

export type Choice = NamedContent & Pick<Publication, 'published'>;

/** Everything that can be planned, once it is published. */
export async function loadChoices(tenantId: string): Promise<Choice[]> {
  const [playlists, layouts] = await Promise.all([
    fetchAll('/playlists', playlistPages, tenantId),
    fetchAll('/layouts', layoutPages, tenantId),
  ]);
  return [
    ...playlists.map((it) => ({ type: 'playlist' as const, ...it })),
    ...layouts
      .filter(({ isTemplate }) => !isTemplate)
      .map((it) => ({ type: 'layout' as const, ...it })),
  ];
}

interface Props {
  choices: Choice[];
  value: ContentRef | null;
  onChange: (content: ContentRef | null) => void;
  /** What it means to choose nothing. */
  none: string;
  label?: string;
  required?: boolean;
  disabled?: boolean;
  /** Also what was not published yet. */
  allowDrafts?: boolean;
}

export function ContentSelect(props: Props) {
  const { choices, value, onChange, none, label, allowDrafts = false, ...rest } = props;
  const group = (type: Choice['type'], title: string) => (
    <optgroup label={title}>
      {byName(
        choices.filter((choice) => choice.type === type),
        ({ name }) => name,
      ).map(({ id, name, published }) => (
        <option key={id} value={id} disabled={!published && !allowDrafts}>
          {name}
          {!published && ' (nog niet gepubliceerd)'}
        </option>
      ))}
    </optgroup>
  );
  return (
    <select
      aria-label={label}
      value={value?.id ?? ''}
      onChange={({ target }) => {
        const choice = choices.find(({ id }) => id === target.value);
        onChange(choice ? { type: choice.type, id: choice.id } : null);
      }}
      {...rest}
    >
      <option value="">{none}</option>
      {group('playlist', 'Afspeellijsten')}
      {group('layout', 'Schermindelingen')}
    </select>
  );
}
