'use client';

import type { CampaignDetail, Creative, Media } from '@dsignos/contracts';
import { useState } from 'react';
import { callApi } from '../lib/api';
import { describeError } from '../lib/errors';
import { count, CREATIVE_STATUS_LABELS } from '../lib/labels';
import { ConfirmButton } from './confirm-button';
import { MediaPicker } from './media-picker';
import { MediaThumbnail } from './media-thumbnail';
import { RejectButton } from './reject-button';
import { useTenant } from './tenant';
import { notifyDone, notifyFailed } from '../lib/notices';

interface Props {
  campaign: CampaignDetail;
  path: string;
  onChange: () => void;
}

/** The images and videos of a campaign. A screen gets only those that somebody has approved. */
export function CampaignCreatives({ campaign, path, onChange }: Props) {
  const { tenant, can, has } = useTenant();
  const [error, setError] = useState<string>();
  const { creatives } = campaign;
  const add = async ({ id: mediaId, name }: Pick<Media, 'id' | 'name'>) => {
    setError(undefined);
    try {
      await callApi(`${path}/creatives`, 'POST', { mediaId }, tenant.id);
      onChange();
      notifyDone('Toegevoegd aan de campagne', name);
    } catch (cause) {
      const text = describeError(cause, { 409: 'Dit bestand zit al in de campagne.' });
      setError(text);
      notifyFailed('Niet toegevoegd', text);
    }
  };
  return (
    <section>
      <h2>Afbeeldingen en video’s</h2>
      {creatives.length === 0 ? (
        <p>Deze campagne heeft nog geen afbeelding of video.</p>
      ) : (
        <ul className="media" aria-label="Advertenties">
          {creatives.map((creative) => (
            <Item key={creative.id} creative={creative} path={path} onChange={onChange} />
          ))}
        </ul>
      )}
      {can('ads:manage') && has('ads') && (
        <details open={creatives.length === 0}>
          <summary>Afbeelding of video toevoegen</summary>
          {error && <p role="alert">{error}</p>}
          <MediaPicker onPick={(media) => void add(media)} />
        </details>
      )}
    </section>
  );
}

function Item({
  creative,
  path,
  onChange,
}: {
  creative: Creative;
  path: string;
  onChange: () => void;
}) {
  const { tenant, can } = useTenant();
  const { media, status, rejectionReason, plays } = creative;
  const own = `${path}/creatives/${creative.id}`;
  const judge = async (body: object) => {
    await callApi(`${own}/status`, 'PUT', body, tenant.id);
    onChange();
  };
  return (
    <li>
      <MediaThumbnail media={media} />
      <span className="file">{media.name}</span>
      <small className={status === 'rejected' ? 'problem' : undefined}>
        {CREATIVE_STATUS_LABELS[status]}
        {rejectionReason && `: ${rejectionReason}`}
      </small>
      {plays > 0 && <small>{count(plays)} weergaven</small>}
      <div className="actions compact">
        {can('ads:approve') && status !== 'approved' && (
          <ConfirmButton
            done="Goedgekeurd"
            about={media.name}
            harmless
            label="Goedkeuren"
            question={`${media.name} goedkeuren? Heb je de afbeelding of video bekeken?`}
            confirmLabel="Ja, goedkeuren"
            onConfirm={() => judge({ status: 'approved' })}
          />
        )}
        {can('ads:approve') && status !== 'rejected' && (
          <RejectButton
            done="Afgewezen"
            about={media.name}
            onReject={(reason) => judge({ status: 'rejected', reason })}
          />
        )}
        {can('ads:manage') && plays === 0 && (
          <ConfirmButton
            done="Uit de campagne gehaald"
            about={media.name}
            label="Weghalen"
            question={`${media.name} uit de campagne halen? Het bestand zelf blijft bestaan.`}
            confirmLabel="Ja, weghalen"
            errors={{ 409: 'Dit is al afgespeeld en blijft voor het rapport. Wijs het af.' }}
            onConfirm={async () => {
              await callApi(own, 'DELETE', undefined, tenant.id);
              onChange();
            }}
          />
        )}
      </div>
    </li>
  );
}
