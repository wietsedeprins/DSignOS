'use client';

import {
  type GroupSync,
  MAX_WALL_SIDE,
  pageSchema,
  playerSchema,
  type ScreenGroup,
  type Wall,
} from '@dsignos/contracts';
import { useCallback, useState } from 'react';
import { callApi, fetchAll } from '../lib/api';
import { byName } from '../lib/labels';
import { ApiForm } from './api-form';
import { NumberInput } from './number-input';
import { NotInPlan } from './not-in-plan';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

const playerPages = pageSchema(playerSchema);

const NEW_WALL: Wall = {
  ...{ mode: 'wall', columns: 2, rows: 2, pictureWidthMm: 1_210, gapMm: 10, places: [] },
};

interface Props {
  group: ScreenGroup;
  onChange: () => void;
}

/** Whether the screens of a group play the same at the same moment, or are one large picture. */
export function GroupSyncForm({ group, onChange }: Props) {
  const { tenant, has } = useTenant();
  const locked = !has('interactive');
  const [sync, setSync] = useState(group.sync);
  const players = useResource(
    useCallback(() => fetchAll('/players', playerPages, tenant.id), [tenant.id]),
  );
  return (
    <ApiForm
      done="Instellingen opgeslagen"
      about={group.name}
      submitLabel="Opslaan"
      hideSubmit={JSON.stringify(sync) === JSON.stringify(group.sync)}
      errors={{
        400: 'Een muur heeft minstens twee plaatsen, en elk scherm hangt op één plaats. Zit een scherm intussen in een andere groep, laad de pagina dan opnieuw.',
      }}
      onSubmit={async () => {
        await callApi(`/screen-groups/${group.id}`, 'PATCH', { sync }, tenant.id);
        onChange();
      }}
    >
      <label>
        Hoe spelen deze schermen
        <select
          value={sync.mode}
          onChange={({ target }) => {
            const mode = target.value as GroupSync['mode'];
            setSync(mode === 'wall' ? NEW_WALL : { mode });
          }}
        >
          <option value="off">Elk voor zich</option>
          <option value="together" disabled={locked}>
            Gelijk: hetzelfde op hetzelfde moment
          </option>
          <option value="wall" disabled={locked}>
            Als videomuur: samen één groot beeld
          </option>
        </select>
      </label>
      <NotInPlan feature="interactive" />
      {sync.mode !== 'off' && (
        <small>
          Plan dezelfde inhoud voor de hele groep. In deze schermen speelt geen reclame, en een
          willekeurige volgorde telt niet. Webpagina’s, livestreams en camerabeelden lopen niet
          precies gelijk.
        </small>
      )}
      {sync.mode === 'wall' && (
        <Loaded resource={players}>
          {(all) => (
            <WallFields
              wall={sync}
              players={all.filter(({ screenGroup }) => screenGroup?.id === group.id)}
              onChange={setSync}
            />
          )}
        </Loaded>
      )}
    </ApiForm>
  );
}

interface WallProps {
  wall: Wall;
  players: { id: string; name: string }[];
  onChange: (wall: Wall) => void;
}

function WallFields({ wall, players, onChange }: WallProps) {
  const { columns, rows, pictureWidthMm, gapMm, places } = wall;
  const change = (changes: Partial<Wall>) => {
    const next = { ...wall, ...changes };
    // A smaller wall has no place any more for some of them.
    const fits = next.places.filter((it) => it.column < next.columns && it.row < next.rows);
    onChange({ ...next, places: fits });
  };
  const put = (playerId: string, column: number, row: number) => {
    const others = places.filter(
      (it) => it.playerId !== playerId && (it.column !== column || it.row !== row),
    );
    change({ places: playerId ? [...others, { playerId, column, row }] : others });
  };
  const missing = players.filter(({ id }) => !places.some(({ playerId }) => playerId === id));
  return (
    <>
      <div className="columns even">
        <label>
          Schermen naast elkaar
          <NumberInput
            min={1}
            max={MAX_WALL_SIDE}
            value={columns}
            onChange={(value) => change({ columns: value })}
          />
        </label>
        <label>
          Schermen onder elkaar
          <NumberInput
            min={1}
            max={MAX_WALL_SIDE}
            value={rows}
            onChange={(value) => change({ rows: value })}
          />
        </label>
        <label>
          Breedte van het beeld van één scherm (mm)
          <NumberInput
            min={100}
            max={10_000}
            value={pictureWidthMm}
            onChange={(value) => change({ pictureWidthMm: value })}
          />
        </label>
        <label>
          Afstand tussen twee beelden (mm)
          <NumberInput
            min={0}
            max={500}
            value={gapMm}
            onChange={(value) => change({ gapMm: value })}
          />
          <small>De twee randen samen, met de spleet ertussen.</small>
        </label>
      </div>
      {players.length === 0 ? (
        <p>Zet eerst players in deze schermgroep. Dat doe je op de pagina van elke player.</p>
      ) : (
        <fieldset>
          <legend>Welk scherm hangt waar</legend>
          <div
            className="wall"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(7rem, 1fr))` }}
          >
            {Array.from({ length: rows * columns }, (_, index) => {
              const [column, row] = [index % columns, Math.floor(index / columns)];
              const placed = places.find((it) => it.column === column && it.row === row);
              return (
                <select
                  key={index}
                  aria-label={`Rij ${row + 1}, plaats ${column + 1}`}
                  value={placed?.playerId ?? ''}
                  onChange={({ target }) => put(target.value, column, row)}
                >
                  <option value="">Leeg</option>
                  {byName(players, ({ name }) => name).map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              );
            })}
          </div>
          <small>Zoals je ervoor staat. Alle schermen hebben dezelfde grootte en stand.</small>
        </fieldset>
      )}
      {missing.length > 0 && players.length > 0 && (
        <p role="note">
          Nog zonder plaats: {missing.map(({ name }) => name).join(', ')}. Zo’n scherm toont het
          hele beeld.
        </p>
      )}
    </>
  );
}
