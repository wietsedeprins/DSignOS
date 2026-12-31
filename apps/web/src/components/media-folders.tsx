'use client';

import { type MediaFolder, mediaFolderSchema } from '@dsignos/contracts';
import { useState } from 'react';
import { callApi } from '../lib/api';
import { foldersIn, folderOptions, pathTo, possibleParents } from '../lib/folders';
import { ApiForm, field } from './api-form';
import { ConfirmButton } from './confirm-button';
import { useTenant } from './tenant';

const ERRORS = {
  400: 'Een map kan hoogstens vijf niveaus diep zitten, en niet in zichzelf.',
  409: 'Op deze plaats is al een map met die naam.',
};

interface Props {
  folders: MediaFolder[];
  /** Null for the top. */
  current: string | null;
  onOpen: (id: string | null) => void;
  onChange: () => void;
}

/** Where the user is, the folders there, and what can be done with this one. */
export function MediaFolders({ folders, current, onOpen, onChange }: Props) {
  const { can } = useTenant();
  const path = pathTo(folders, current);
  const inside = foldersIn(folders, current);
  return (
    <section aria-label="Mappen">
      {current !== null && (
        <nav aria-label="Map" className="crumbs">
          <button type="button" className="link" onClick={() => onOpen(null)}>
            Alle media
          </button>
          {path.map(({ id, name }) => (
            <span key={id}>
              {' / '}
              {id === current ? (
                <strong>{name}</strong>
              ) : (
                <button type="button" className="link" onClick={() => onOpen(id)}>
                  {name}
                </button>
              )}
            </span>
          ))}
        </nav>
      )}
      {inside.length > 0 && (
        <ul className="folders" aria-label="Mappen hier">
          {inside.map(({ id, name, mediaCount }) => (
            <li key={id}>
              <button type="button" className="secondary" onClick={() => onOpen(id)}>
                <span className="file">{name}</span>
                <small>{mediaCount}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {can('media:manage') && (
        <ManageFolder key={current} {...{ folders, current, onOpen, onChange }} />
      )}
    </section>
  );
}

function ManageFolder({ folders, current, onOpen, onChange }: Props) {
  const { tenant } = useTenant();
  const [form, setForm] = useState<'new' | 'edit'>();
  const folder = folders.find(({ id }) => id === current);
  const toggle = (next: 'new' | 'edit') => setForm(form === next ? undefined : next);
  return (
    <>
      <div className="actions">
        <button type="button" className="secondary" onClick={() => toggle('new')}>
          Map maken
        </button>
        {folder && (
          <>
            <button type="button" className="secondary" onClick={() => toggle('edit')}>
              Map aanpassen
            </button>
            <ConfirmButton
              done="Map verwijderd"
              about={folder.name}
              label="Map verwijderen"
              question={`De map ${folder.name} verwijderen?`}
              confirmLabel="Ja, verwijderen"
              errors={{
                409: 'Deze map is niet leeg. Verplaats eerst wat erin zit, ook uit het archief.',
              }}
              onConfirm={async () => {
                await callApi(`/media-folders/${folder.id}`, 'DELETE', undefined, tenant.id);
                onOpen(folder.parentId);
                onChange();
              }}
            />
          </>
        )}
      </div>
      {form === 'new' && (
        <div className="narrow">
          <ApiForm
            done="Map gemaakt"
            about={(data) => field(data, 'folder')}
            submitLabel="Map opslaan"
            errors={ERRORS}
            onSubmit={async (data) => {
              const body = { name: field(data, 'folder'), parentId: current };
              const answer = await callApi('/media-folders', 'POST', body, tenant.id);
              onOpen(mediaFolderSchema.parse(answer).id);
              onChange();
            }}
          >
            <label>
              Naam van de nieuwe map
              <input name="folder" maxLength={120} required autoFocus />
            </label>
          </ApiForm>
        </div>
      )}
      {form === 'edit' && folder && (
        <div className="narrow">
          <ApiForm
            done="Map opgeslagen"
            about={(data) => field(data, 'folder')}
            submitLabel="Map opslaan"
            errors={ERRORS}
            onSubmit={async (data) => {
              const body = {
                name: field(data, 'folder'),
                parentId: field(data, 'parent') || null,
              };
              await callApi(`/media-folders/${folder.id}`, 'PUT', body, tenant.id);
              setForm(undefined);
              onChange();
            }}
          >
            <label>
              Naam van de map
              <input name="folder" defaultValue={folder.name} maxLength={120} required />
            </label>
            <label>
              Zit in
              <FolderSelect
                name="parent"
                folders={possibleParents(folders, folder.id)}
                all={folders}
                defaultValue={folder.parentId ?? ''}
              />
            </label>
          </ApiForm>
        </div>
      )}
    </>
  );
}

interface SelectProps {
  name: string;
  /** The ones to choose from. */
  folders: MediaFolder[];
  /** All of them, to show where each one is. */
  all?: MediaFolder[];
  defaultValue?: string;
}

export function FolderSelect({ folders, all = folders, ...rest }: SelectProps) {
  const possible = new Set(folders.map(({ id }) => id));
  return (
    <select {...rest}>
      <option value="">Geen map</option>
      {folderOptions(all)
        .filter(({ id }) => possible.has(id))
        .map(({ id, label }) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
    </select>
  );
}
