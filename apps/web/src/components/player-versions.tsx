'use client';

import { type PlayerDetail, playerVersionsSchema } from '@dsignos/contracts';
import { useCallback } from 'react';
import { callApi } from '../lib/api';
import { dateTime } from '../lib/labels';
import { ConfirmButton } from './confirm-button';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

interface Props {
  player: PlayerDetail;
  path: string;
  onChange: () => void;
}

const VERSION_ERRORS = {
  400: 'Dit kan niet meer: media uit deze versie zijn verwijderd.',
  404: 'Deze versie bestaat niet meer.',
  409: 'Deze versie bevat niets om te tonen.',
};

/** Says that the planning does not count now, which would otherwise be a riddle. */
export function HeldVersion({ player, path, onChange }: Props) {
  const { tenant, can } = useTenant();
  if (player.heldVersion === null) return null;
  return (
    <div className="banner" role="status">
      <p>
        Dit scherm is teruggezet naar versie {player.heldVersion}. Nieuwe publicaties en wijzigingen
        in de planning tellen hier pas weer als je dat beëindigt. Een noodmelding of overname komt
        er wel door.
      </p>
      {can('players:manage') && (
        <ConfirmButton
          done="Dit scherm volgt weer de planning"
          harmless
          label="Planning weer volgen"
          question="De huidige planning weer tonen op dit scherm?"
          confirmLabel="Ja, tonen"
          onConfirm={async () => {
            await callApi(`${path}/rollback`, 'DELETE', undefined, tenant.id);
            onChange();
          }}
        />
      )}
    </div>
  );
}

/** What the player showed before, and going back to it. */
export function PlayerVersions({ player, path, onChange }: Props) {
  const { tenant, can } = useTenant();
  const versions = useResource(
    useCallback(
      async () =>
        playerVersionsSchema.parse(await callApi(`${path}/versions`, 'GET', undefined, tenant.id)),
      [path, tenant.id],
    ),
  );
  const manage = can('players:manage');
  return (
    <section>
      <h2>Versies</h2>
      <p>
        Elke wijziging in wat dit scherm moet tonen, wordt een nieuwe versie. De player schakelt pas
        over als alles gedownload is.
      </p>
      <Loaded resource={versions}>
        {(all) =>
          all.length === 0 ? (
            <p>Deze player heeft nog niets opgehaald.</p>
          ) : (
            <div className="scroll tall">
              <table aria-label="Versies">
                <thead>
                  <tr>
                    <th scope="col">Versie</th>
                    <th scope="col">Inhoud</th>
                    {manage && <th scope="col">Terugzetten</th>}
                  </tr>
                </thead>
                <tbody>
                  {all.map(({ version, createdAt, activatedAt, contents }, index) => (
                    <tr key={version}>
                      <td>
                        {version}
                        {version === player.manifest.active && <small>speelt nu</small>}
                      </td>
                      <td>
                        {contents.join(', ') || 'Niets'}
                        <small>
                          {activatedAt
                            ? `actief vanaf ${dateTime(activatedAt)}`
                            : `gemaakt ${dateTime(createdAt)}, nog niet actief geweest`}
                        </small>
                      </td>
                      {manage && (
                        <td>
                          {index > 0 && (
                            <ConfirmButton
                              done="Versie teruggezet"
                              about={`Versie ${version}`}
                              harmless
                              label="Terugzetten"
                              question={`Versie ${version} opnieuw tonen, tot je dat beëindigt?`}
                              confirmLabel="Ja, terugzetten"
                              errors={VERSION_ERRORS}
                              onConfirm={async () => {
                                await callApi(`${path}/rollback`, 'POST', { version }, tenant.id);
                                onChange();
                              }}
                            />
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </Loaded>
    </section>
  );
}
