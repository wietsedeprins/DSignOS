'use client';

import type { PlayerDetail } from '@dsignos/contracts';
import { callApi } from '../lib/api';
import { commandError, dateTime, duration, playbackErrorText } from '../lib/labels';
import { ApiForm } from './api-form';
import { isPaired } from './player-commands';
import { useTenant } from './tenant';

interface Props {
  player: PlayerDetail;
  path: string;
  onChange: () => void;
}

export function PlayerScreenshot({ player, path, onChange }: Props) {
  const { tenant, can } = useTenant();
  const { screenshot } = player;
  const last = player.commands.find(({ type }) => type === 'screenshot');
  const isWaiting = last?.status === 'queued' || last?.status === 'sent';
  const canAsk = can('players:manage') && isPaired(player);
  if (!screenshot && !canAsk) return null;
  return (
    <section>
      <h2>Schermafdruk</h2>
      {screenshot ? (
        <figure className="preview">
          {/* Its signed address is private to this user, so no image service may fetch it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={screenshot.url} alt={`Wat ${player.name} toonde`} />
          <figcaption>
            <small>
              Gemaakt {dateTime(screenshot.takenAt)}. De player tekent dit zelf: het zegt niet of de
              televisie aan staat.
            </small>
          </figcaption>
        </figure>
      ) : (
        <p>Er is nog geen schermafdruk.</p>
      )}
      {last?.status === 'failed' && (
        <p className="problem">
          De laatste schermafdruk is mislukt. {last.error && commandError(last.error)}
        </p>
      )}
      {canAsk &&
        (isWaiting ? (
          <p role="status">De schermafdruk komt bij de volgende melding van de player.</p>
        ) : (
          <ApiForm
            done="Opdracht verstuurd"
            about="Schermafdruk maken"
            submitLabel="Schermafdruk maken"
            errors={{ 409: 'Deze opdracht wacht al op de player.' }}
            onSubmit={async () => {
              await callApi(`${path}/commands`, 'POST', { type: 'screenshot' }, tenant.id);
              onChange();
            }}
          >
            {null}
          </ApiForm>
        ))}
    </section>
  );
}

export function PlayerPlayback({ player: { playback } }: { player: PlayerDetail }) {
  return (
    <section>
      <h2>Afgespeeld in de laatste 24 uur</h2>
      <p>
        {playback.completed.toLocaleString('nl-BE')} keer volledig getoond
        {playback.lastAt && `, het laatst om ${dateTime(playback.lastAt)}`}.
      </p>
      {playback.errors.length > 0 && (
        <>
          <h3>Laatste fouten</h3>
          <ul>
            {playback.errors.map(({ at, mediaId, mediaName, errorCode }) => (
              <li key={`${at} ${mediaId}`}>
                {mediaName ?? 'Verwijderd bestand'}: {playbackErrorText(errorCode)}
                <small>{dateTime(at)}</small>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function PlayerOutages({ player: { outages } }: { player: PlayerDetail }) {
  if (outages.length === 0) return null;
  const length = (from: string, to: string) => duration((Date.parse(to) - Date.parse(from)) / 1000);
  return (
    <section>
      <h2>Laatste storingen</h2>
      <ul>
        {outages.map(({ startedAt, endedAt }) => (
          <li key={startedAt}>
            {endedAt
              ? `${dateTime(startedAt)} tot ${dateTime(endedAt)} (${length(startedAt, endedAt)})`
              : `Offline sinds ${dateTime(startedAt)}`}
          </li>
        ))}
      </ul>
    </section>
  );
}
