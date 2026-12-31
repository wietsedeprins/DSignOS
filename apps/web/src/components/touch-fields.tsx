'use client';

import { isBrowsable, type Zone } from '@dsignos/contracts';
import { useCallback } from 'react';
import { ContentSelect, loadChoices } from './content-select';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

interface Props {
  zone: Zone;
  disabled: boolean;
  onChange: (action: Zone['action']) => void;
}

/** What happens when somebody touches this part. */
export function TouchFields({ zone, disabled, onChange }: Props) {
  const { tenant, has } = useTenant();
  // Taking an action away stays possible.
  const locked = !has('interactive');
  const { action, content } = zone;
  const choices = useResource(useCallback(() => loadChoices(tenant.id), [tenant.id]));
  return (
    <Loaded resource={choices}>
      {(all) => {
        const first = all.find(({ published }) => published) ?? all[0];
        const show = (id: string | undefined) => {
          const found = all.find((it) => it.id === id);
          if (!found) return;
          const { type, name, published } = found;
          const isPublished = published !== null;
          onChange({ type: 'show', content: { type, id: found.id, name, isPublished } });
        };
        return (
          <>
            <label>
              Bij aanraken
              <select
                value={action?.type ?? ''}
                disabled={disabled}
                onChange={({ target: { value } }) => {
                  if (value === 'show') show(first?.id);
                  else if (value === 'back' || value === 'home') onChange({ type: value });
                  else onChange(null);
                }}
              >
                <option value="">Niets</option>
                <option value="show" disabled={!first || locked}>
                  Iets anders openen
                </option>
                <option value="back" disabled={locked}>
                  Een stap terug
                </option>
                <option value="home" disabled={locked}>
                  Terug naar het begin
                </option>
              </select>
              <small>Alleen voor een aanraakscherm.</small>
            </label>
            {action?.type === 'show' && (
              <label>
                Wat gaat er open
                <ContentSelect
                  choices={all}
                  value={action.content}
                  none="Kies een afspeellijst of schermindeling"
                  allowDrafts
                  disabled={disabled}
                  onChange={(chosen) => show(chosen?.id)}
                />
              </label>
            )}
            {action?.type === 'show' && !action.content.isPublished && (
              <p role="note">
                “{action.content.name}” is nog niet gepubliceerd. Tot dan doet aanraken niets.
              </p>
            )}
            {action && content?.type === 'app' && isBrowsable(content.app.app) && (
              <p role="note">
                Bezoekers kunnen nu niet in deze app bladeren, want de hele zone is één knop.
              </p>
            )}
          </>
        );
      }}
    </Loaded>
  );
}
