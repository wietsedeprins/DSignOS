'use client';

import { pageSchema, playerSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback } from 'react';
import { PLAYER_POLL_MS, PlayerStatus } from '../../../../components/player-status';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { fetchAll } from '../../../../lib/api';
import { byName, dateTime } from '../../../../lib/labels';

const playerPages = pageSchema(playerSchema);

export default function PlayersPage() {
  const { tenant, can, support } = useTenant();
  const base = `/klanten/${tenant.id}/players`;
  const players = useResource(
    useCallback(() => fetchAll('/players', playerPages, tenant.id), [tenant.id]),
    // In support mode every request ends up in the audit log of the customer, so do not repeat it.
    support ? {} : { pollMs: PLAYER_POLL_MS },
  );
  return (
    <>
      <div className="heading">
        <h1>Players</h1>
        {can('players:manage') && (
          <Link href={`${base}/nieuw`} className="button">
            Player toevoegen
          </Link>
        )}
      </div>
      <p>
        <Link href={`${base}/groepen`}>Schermgroepen</Link>
      </p>
      <Loaded resource={players}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn nog geen players.</p>
          ) : (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Naam</th>
                    <th scope="col">Status</th>
                    <th scope="col">Locatie</th>
                    <th scope="col">Schermgroep</th>
                    <th scope="col">Laatst gezien</th>
                  </tr>
                </thead>
                <tbody>
                  {byName(all, ({ name }) => name).map((player) => (
                    <tr key={player.id}>
                      <td>
                        <Link href={`${base}/${player.id}`}>{player.name}</Link>
                      </td>
                      <td>
                        <PlayerStatus status={player.status} />
                      </td>
                      <td>{player.location?.name ?? 'Geen'}</td>
                      <td>{player.screenGroup?.name ?? 'Geen'}</td>
                      <td>{player.lastSeenAt ? dateTime(player.lastSeenAt) : 'Nog niet'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </Loaded>
    </>
  );
}
