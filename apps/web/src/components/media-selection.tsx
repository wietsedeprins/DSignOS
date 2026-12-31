'use client';

import type { Media, MediaFolder } from '@dsignos/contracts';
import { useState } from 'react';
import { callApi } from '../lib/api';
import { describeError } from '../lib/errors';
import { ApiForm, field } from './api-form';
import { ConfirmButton } from './confirm-button';
import { FolderSelect } from './media-folders';
import { useTenant } from './tenant';
import { notifyFailed } from '../lib/notices';

const MOVE_AT_ONCE = 100;

interface Props {
  selected: Media[];
  folders: MediaFolder[];
  onDone: () => void;
}

/** What can be done with several files at the same time. */
export function MediaSelection({ selected, folders, onDone }: Props) {
  const { tenant } = useTenant();
  const [problem, setProblem] = useState<string>();
  const amount = `${selected.length} ${selected.length === 1 ? 'bestand' : 'bestanden'}`;

  async function remove() {
    const kept: string[] = [];
    let reason: unknown;
    for (const { id, name } of selected) {
      try {
        await callApi(`/media/${id}`, 'DELETE', undefined, tenant.id);
      } catch (cause) {
        kept.push(name);
        reason = cause;
      }
    }
    onDone();
    if (kept.length === 0) {
      setProblem(undefined);
      return true;
    }
    const why = describeError(reason, {
      409: 'Dit wordt nog gebruikt. Haal het eerst overal weg en publiceer opnieuw.',
    });
    setProblem(`Niet verwijderd: ${kept.join(', ')}. ${why}`);
    notifyFailed('Niet verwijderd', `${kept.join(', ')}. ${why}`);
    return false;
  }

  return (
    <div className="banner" role="group" aria-label="Gekozen bestanden">
      <p>
        <strong>
          {selected.length === 0 ? 'Kies bestanden in de lijst.' : `${amount} gekozen.`}
        </strong>
      </p>
      {selected.length > 0 && (
        <div className="actions">
          <ApiForm
            done="Verplaatst"
            about={amount}
            submitLabel="Verplaatsen"
            onSubmit={async (data) => {
              setProblem(undefined);
              const folderId = field(data, 'folder') || null;
              for (let at = 0; at < selected.length; at += MOVE_AT_ONCE) {
                const ids = selected.slice(at, at + MOVE_AT_ONCE).map(({ id }) => id);
                await callApi('/media/move', 'POST', { ids, folderId }, tenant.id);
              }
              onDone();
            }}
          >
            <label className="inline">
              Naar map
              <FolderSelect name="folder" folders={folders} />
            </label>
          </ApiForm>
          <ConfirmButton
            done="Verwijderd"
            about={amount}
            label="Gekozen bestanden verwijderen"
            question={`${amount} definitief verwijderen? Dit kan niet ongedaan gemaakt worden.`}
            confirmLabel="Ja, verwijderen"
            onConfirm={remove}
          />
        </div>
      )}
      {problem && <p role="alert">{problem}</p>}
    </div>
  );
}
