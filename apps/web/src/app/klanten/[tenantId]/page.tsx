'use client';

import {
  calendarSchema,
  pageSchema,
  type Player,
  playerSchema,
  scheduleSchema,
} from '@dsignos/contracts';
import { addDays, toInstant, toLocal } from '@dsignos/scheduling';
import Link from 'next/link';
import { useCallback } from 'react';
import { ContentPicture, useContentPictures } from '../../../components/content-picture';
import { Icon } from '../../../components/icon';
import { PLAYER_POLL_MS, PlayerStatus } from '../../../components/player-status';
import { Loaded, useResource } from '../../../components/resource';
import { useTenant } from '../../../components/tenant';
import { callApi, fetchAll } from '../../../lib/api';
import { clock, planOf } from '../../../lib/calendar';
import { dateTime, namesText, problemText, shortDateTime } from '../../../lib/labels';
import { attentionFirst, countPlayers, needsAttention } from '../../../lib/overview';
import { isStarting, START_PERMISSIONS } from '../../../lib/start';

const playerPages = pageSchema(playerSchema);
const schedulePages = pageSchema(scheduleSchema);

/** The page of the players has all of them. */
const MAX_ROWS = 10;
const MAX_NOTES = 5;
const PLAN_POLL_MS = 60_000;

export default function OverviewPage() {
  const { tenant, can, support } = useTenant();
  const base = `/klanten/${tenant.id}`;
  return (
    <>
      <div className="heading">
        <h1>Overzicht</h1>
        <div className="actions">
          {can('schedules:manage') && (
            <Link href={`${base}/planning/nieuw`} className="button secondary">
              <Icon name="calendar" />
              Inplannen
            </Link>
          )}
          {can('players:manage') && (
            <Link href={`${base}/players/nieuw`} className="button">
              <Icon name="plus" />
              Player toevoegen
            </Link>
          )}
        </div>
      </div>
      {can('players:read') ? (
        // In support mode every request ends up in the audit log of the customer, so do not repeat it.
        <Overview poll={!support} />
      ) : (
        <p>Je hebt toegang tot {tenant.name}, maar niet tot de schermen.</p>
      )}
    </>
  );
}

function Overview({ poll }: { poll: boolean }) {
  const { tenant, can } = useTenant();
  const players = useResource(
    useCallback(() => fetchAll('/players', playerPages, tenant.id), [tenant.id]),
    poll ? { pollMs: PLAYER_POLL_MS } : {},
  );
  return (
    <Loaded resource={players}>
      {(all) => (
        <>
          {isStarting(all) && START_PERMISSIONS.every(can) && <StartCard />}
          {all.length > 0 && <Counts players={all} />}
          <div className="overview">
            <section aria-label="Schermen">
              <h2>Schermen</h2>
              {all.length === 0 ? <p>Er zijn nog geen players.</p> : <Screens players={all} />}
            </section>
            <div>
              {all.length > 0 && <Attention players={all} />}
              {can('schedules:read') && <Today poll={poll} />}
            </div>
          </div>
        </>
      )}
    </Loaded>
  );
}

/** For a customer without any working screen. It goes on where somebody stopped. */
function StartCard() {
  const { tenant } = useTenant();
  return (
    <section className="start" aria-label="Je eerste scherm">
      <div>
        <h2>Zet je eerste scherm aan</h2>
        <p>
          In vier stappen: je zaak, wat er te zien is, het scherm koppelen, en het speelt. Stoppen
          mag, je gaat later verder waar je was.
        </p>
      </div>
      <Link href={`/klanten/${tenant.id}/start`} className="button">
        Stap voor stap instellen
      </Link>
    </section>
  );
}

function Counts({ players }: { players: Player[] }) {
  const { online, offline, problems, unpaired } = countPlayers(players);
  const figure = (value: number, label: string, tone = '') => (
    <div className={value > 0 ? tone : ''}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  return (
    <dl className="figures">
      {figure(players.length, players.length === 1 ? 'scherm' : 'schermen')}
      {figure(online, 'online', 'good')}
      {figure(offline, 'offline', 'bad')}
      {figure(problems, 'met een probleem', 'warn')}
      {unpaired > 0 && figure(unpaired, 'nog niet gekoppeld')}
    </dl>
  );
}

function Screens({ players }: { players: Player[] }) {
  const { tenant } = useTenant();
  const base = `/klanten/${tenant.id}/players`;
  const shown = attentionFirst(players).slice(0, MAX_ROWS);
  const pictures = useContentPictures(shown.map(({ playing }) => playing));
  return (
    <>
      <div className="scroll">
        <table className="screens">
          <thead>
            <tr>
              <th scope="col">Scherm</th>
              <th scope="col">Status</th>
              <th scope="col">Speelt nu</th>
              <th scope="col">Locatie</th>
              <th scope="col">Laatst gezien</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((player) => {
              const { id, name, status, problem, playing, location, lastSeenAt } = player;
              const content = playing ? (playing.name ?? 'Verwijderde inhoud') : 'Niets';
              return (
                <tr key={id} data-status={status}>
                  <td>
                    <div className="named">
                      <ContentPicture picture={playing && pictures.get(playing.id)} />
                      <Link href={`${base}/${id}`}>{name}</Link>
                    </div>
                  </td>
                  <td>
                    <PlayerStatus status={status} />
                    {status === 'online' && problem && (
                      <small className="problem">{problemText(problem)}</small>
                    )}
                  </td>
                  <td>
                    {status === 'online' && content}
                    {status === 'offline' && <small>laatst bekend: {content}</small>}
                  </td>
                  <td>{location?.name ?? 'Geen'}</td>
                  <td>{lastSeenAt ? shortDateTime(lastSeenAt) : 'Nog niet'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {players.length > MAX_ROWS && (
        <p>
          <Link href={base}>Alle {players.length} schermen bekijken</Link>
        </p>
      )}
    </>
  );
}

function Attention({ players }: { players: Player[] }) {
  const { tenant } = useTenant();
  const found = attentionFirst(players).filter(needsAttention);
  return (
    <section aria-label="Vraagt aandacht">
      <h2>Vraagt aandacht</h2>
      {found.length === 0 ? (
        <p>Alle gekoppelde schermen werken.</p>
      ) : (
        <ul className="rows">
          {found.slice(0, MAX_NOTES).map(({ id, name, status, problem, lastSeenAt }) => (
            <li key={id} className={status === 'offline' ? 'bad' : 'warn'}>
              <Icon name={status === 'offline' ? 'screen' : 'warning'} />
              <div>
                <strong>{name}</strong>
                <small>
                  {status === 'offline'
                    ? `offline${lastSeenAt ? `, laatst gezien ${dateTime(lastSeenAt)}` : ''}`
                    : problemText(problem ?? '')}
                </small>
              </div>
              <Link href={`/klanten/${tenant.id}/players/${id}`} aria-label={`Bekijk ${name}`}>
                Bekijk
              </Link>
            </li>
          ))}
        </ul>
      )}
      {found.length > MAX_NOTES && <small>En nog {found.length - MAX_NOTES}.</small>}
    </section>
  );
}

function Today({ poll }: { poll: boolean }) {
  const { tenant } = useTenant();
  const timezone = tenant.defaultTimezone;
  const plan = useResource(
    useCallback(async () => {
      const now = toLocal(new Date(), timezone);
      const day = now.slice(0, 10);
      const at = (date: string) => toInstant(`${date}T00:00`, timezone).toISOString();
      const query = new URLSearchParams({ from: at(day), to: at(addDays(day, 1)) });
      const [entries, schedules] = await Promise.all([
        callApi(`/schedules/calendar?${query}`, 'GET', undefined, tenant.id),
        fetchAll('/schedules', schedulePages, tenant.id),
      ]);
      const screens = new Map(schedules.map(({ id, targets }) => [id, targets]));
      return planOf(calendarSchema.parse(entries), now, timezone).map((item) => ({
        ...item,
        screens: (screens.get(item.entry.scheduleId) ?? []).map(({ name }) => name),
      }));
    }, [tenant.id, timezone]),
    poll ? { pollMs: PLAN_POLL_MS } : {},
  );
  return (
    <section aria-label="Vandaag gepland">
      <h2>Vandaag gepland</h2>
      <Loaded resource={plan}>
        {(items) =>
          items.length === 0 ? (
            <p>Niets. De standaardinhoud speelt.</p>
          ) : (
            <ul className="rows">
              {items.map(({ entry, from, to, now, screens }) => (
                <li key={`${entry.scheduleId} ${entry.startsAt}`}>
                  <span className="hours-of">
                    {clock(from)} – {clock(to)}
                  </span>
                  <div>
                    <Link href={`/klanten/${tenant.id}/planning/${entry.scheduleId}`}>
                      {entry.name}
                    </Link>
                    <small>{namesText(screens) || 'Geen schermen'}</small>
                  </div>
                  {now && <strong className="now">Nu</strong>}
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
    </section>
  );
}
