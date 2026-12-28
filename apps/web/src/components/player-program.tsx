'use client';

import { type Player, programSchema } from '@dsignos/contracts';
import { toLocal } from '@dsignos/scheduling';
import { useCallback } from 'react';
import { callApi } from '../lib/api';
import { LEVEL_LABELS, localDate } from '../lib/labels';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

const HOURS_AHEAD = 24;

/** What the planning gives this screen in the coming day, in the clock time of the screen. */
export function PlayerProgram({ player: { id, timezone } }: { player: Player }) {
  const { tenant } = useTenant();
  const program = useResource(
    useCallback(async () => {
      const now = Date.now();
      const query = new URLSearchParams({
        from: new Date(now).toISOString(),
        to: new Date(now + HOURS_AHEAD * 3_600_000).toISOString(),
      });
      return programSchema.parse(
        await callApi(`/players/${id}/program?${query}`, 'GET', undefined, tenant.id),
      );
    }, [id, tenant.id]),
  );
  const time = (iso: string) => {
    const local = toLocal(new Date(iso), timezone);
    return `${localDate(local).slice(0, 5)} ${local.slice(11)}`;
  };
  return (
    <section>
      <h2>Komende 24 uur</h2>
      <Loaded resource={program}>
        {(segments) => (
          <div className="scroll">
            <table aria-label="Komende 24 uur">
              <thead>
                <tr>
                  <th scope="col">Vanaf</th>
                  <th scope="col">Inhoud</th>
                </tr>
              </thead>
              <tbody>
                {segments.map(({ startsAt, playing }, index) => (
                  <tr key={startsAt}>
                    <td>{index === 0 ? 'Nu' : time(startsAt)}</td>
                    <td>
                      {playing ? playing.content.name : 'Niets'}
                      {playing && <small>{LEVEL_LABELS[playing.level]}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Loaded>
    </section>
  );
}
