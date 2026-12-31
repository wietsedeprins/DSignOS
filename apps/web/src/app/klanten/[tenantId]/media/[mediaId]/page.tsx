'use client';

import { type MediaDetail, mediaDetailSchema, type When } from '@dsignos/contracts';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { ApiForm, field } from '../../../../../components/api-form';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { ALWAYS, HoursFields, hoursProblem } from '../../../../../components/hours-fields';
import { NotInPlan } from '../../../../../components/not-in-plan';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { UsedIn } from '../../../../../components/used-in';
import { callApi } from '../../../../../lib/api';
import {
  dateTime,
  fileSize,
  hoursText,
  MEDIA_STATUS_LABELS,
  mediaTypeText,
  playingTime,
  REJECTION_TEXTS,
  SCAN_LABELS,
} from '../../../../../lib/labels';
import { InputProblem } from '../../../../../lib/errors';

const CHECKING_POLL_MS = 2_000;

export default function MediaDetailPage() {
  const { mediaId } = useParams<{ mediaId: string }>();
  return <MediaScreen key={mediaId} mediaId={mediaId} />;
}

function MediaScreen({ mediaId }: { mediaId: string }) {
  const { tenant, can, support } = useTenant();
  const router = useRouter();
  const path = `/media/${encodeURIComponent(mediaId)}`;
  const resource = useResource(
    useCallback(
      async () => mediaDetailSchema.parse(await callApi(path, 'GET', undefined, tenant.id)),
      [path, tenant.id],
    ),
    {
      // In support mode every request ends up in the audit log of the customer, so do not repeat it.
      pollMs: ({ status }) => (!support && status === 'processing' ? CHECKING_POLL_MS : undefined),
    },
  );
  const list = `/klanten/${tenant.id}/media`;
  return (
    <>
      <p>
        <Link href={list}>Terug naar media</Link>
      </p>
      {/* 400: the address of this page does not hold a valid id. */}
      <Loaded resource={resource} errors={{ 400: 'Deze media bestaat niet.' }}>
        {(media) => (
          <>
            <h1>{media.name}</h1>
            <Preview media={media} />
            <div className="narrow">
              <Problem media={media} path={path} list={list} onChange={resource.reload} />
              <Facts media={media} />
              <UsedIn usage={media.usedIn} />
              {can('media:manage') && (
                <Manage
                  media={media}
                  path={path}
                  onChange={resource.reload}
                  onDeleted={() => router.push(list)}
                />
              )}
            </div>
          </>
        )}
      </Loaded>
    </>
  );
}

function Preview({ media }: { media: MediaDetail }) {
  if (!media.previewUrl) return null;
  return (
    <div className="preview">
      {media.kind === 'video' ? (
        <video
          src={media.previewUrl}
          poster={media.thumbnailUrl ?? undefined}
          controls
          preload="metadata"
          aria-label={`Voorbeeld van ${media.name}`}
        />
      ) : media.kind === 'audio' ? (
        <audio
          src={media.previewUrl}
          controls
          preload="metadata"
          aria-label={`Voorbeeld van ${media.name}`}
        />
      ) : (
        // The signed address is private to this user, so Next.js cannot fetch and resize it.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={media.previewUrl} alt={`Voorbeeld van ${media.name}`} />
      )}
    </div>
  );
}

interface ProblemProps {
  media: MediaDetail;
  path: string;
  list: string;
  onChange: () => void;
}

function Problem({ media, path, list, onChange }: ProblemProps) {
  const { tenant, can } = useTenant();
  if (media.status === 'rejected' && media.rejectionReason) {
    return (
      <div role="alert">
        <p>{REJECTION_TEXTS[media.rejectionReason]}</p>
        {media.duplicateOfId && (
          <p>
            <Link href={`${list}/${media.duplicateOfId}`}>Bekijk het bestaande bestand</Link>
          </p>
        )}
      </div>
    );
  }
  if (media.status !== 'failed') return null;
  return (
    <>
      <p role="alert">
        Het verwerken van dit bestand lukte niet. Dat ligt niet aan het bestand zelf.
      </p>
      {can('media:manage') && (
        <ApiForm
          done="Verwerking opnieuw gestart"
          about={media.name}
          submitLabel="Opnieuw proberen"
          onSubmit={async () => {
            await callApi(`${path}/retry`, 'POST', undefined, tenant.id);
            onChange();
          }}
        >
          {null}
        </ApiForm>
      )}
    </>
  );
}

function Facts({ media }: { media: MediaDetail }) {
  return (
    <dl>
      <dt>Status</dt>
      <dd>
        {MEDIA_STATUS_LABELS[media.status]}
        {media.archivedAt && ', in het archief'}
      </dd>
      {/* Before that, the type is only what the browser claimed. */}
      {media.status === 'ready' && (
        <>
          <dt>Soort</dt>
          <dd>
            {mediaTypeText(media.mimeType)}
            {media.convertedFrom && `, omgezet uit ${mediaTypeText(media.convertedFrom)}`}
          </dd>
        </>
      )}
      {media.kind !== 'audio' && (
        <>
          <dt>Te zien</dt>
          <dd>{media.when ? hoursText(media.when) : 'altijd'}</dd>
        </>
      )}
      <dt>Grootte</dt>
      <dd>{fileSize(media.sizeBytes)}</dd>
      {media.width !== null && media.height !== null && media.kind !== 'audio' && (
        <>
          <dt>Afmetingen</dt>
          <dd>
            {media.width} × {media.height}
          </dd>
        </>
      )}
      {media.durationMs !== null && (
        <>
          <dt>Duur</dt>
          <dd>{playingTime(media.durationMs)}</dd>
        </>
      )}
      {media.scanResult && (
        <>
          <dt>Virusscan</dt>
          <dd>{SCAN_LABELS[media.scanResult]}</dd>
        </>
      )}
      {media.credit && (
        <>
          <dt>Foto van</dt>
          <dd>
            <a href={media.credit.url} target="_blank" rel="noreferrer">
              {media.credit.name}, Pexels
            </a>
          </dd>
        </>
      )}
      <dt>Toegevoegd</dt>
      <dd>{dateTime(media.createdAt)}</dd>
      {media.downloadUrl && (
        <>
          <dt>Bestand</dt>
          <dd>
            <a href={media.downloadUrl}>Downloaden</a>
          </dd>
        </>
      )}
    </dl>
  );
}

interface ManageProps {
  media: MediaDetail;
  path: string;
  onChange: () => void;
  onDeleted: () => void;
}

function Manage({ media, path, onChange, onDeleted }: ManageProps) {
  const { tenant, has } = useTenant();
  const change = async (body: object) => {
    await callApi(path, 'PATCH', body, tenant.id);
    onChange();
  };
  const archived = media.archivedAt !== null;
  return (
    <>
      <h2>Gegevens</h2>
      <ApiForm
        done="Gegevens opgeslagen"
        about={(data) => field(data, 'name')}
        submitLabel="Wijzigingen opslaan"
        errors={{ 400: 'Gebruik maximaal 20 tags van elk hoogstens 40 tekens.' }}
        onSubmit={async (data) => {
          const tags = field(data, 'tags').split(',');
          await change({
            name: field(data, 'name'),
            tags: tags.map((tag) => tag.trim()).filter((tag) => tag !== ''),
          });
        }}
      >
        <label>
          Naam
          <input name="name" defaultValue={media.name} maxLength={120} required />
        </label>
        <label>
          Tags
          <input name="tags" defaultValue={media.tags.join(', ')} />
          <small>Scheid tags met een komma, bijvoorbeeld: lunch, zomer</small>
        </label>
      </ApiForm>
      {media.kind === 'audio' ? (
        <p>
          Speel dit bestand af met een app van de soort Eigen muziek, en kies die als
          achtergrondmuziek van een afspeellijst of schermindeling.
        </p>
      ) : (
        <>
          <h2>Wanneer mag dit te zien zijn</h2>
          {!has('smart_playlists') && !media.when ? (
            <NotInPlan feature="smart_playlists" />
          ) : (
            <Hours
              // Starts again from what was saved.
              key={JSON.stringify(media.when)}
              when={media.when}
              onSave={(when) => change({ when })}
            />
          )}
        </>
      )}
      <hr />
      <div className="actions">
        {media.status === 'ready' && (
          <ConfirmButton
            done={archived ? 'Teruggezet in de bibliotheek' : 'Gearchiveerd'}
            about={media.name}
            harmless
            label={archived ? 'Terugzetten uit archief' : 'Archiveren'}
            question={
              archived
                ? `${media.name} terugzetten in de bibliotheek?`
                : `${media.name} archiveren? Je kunt het later terugzetten.`
            }
            confirmLabel={archived ? 'Ja, terugzetten' : 'Ja, archiveren'}
            onConfirm={() => change({ archived: !archived })}
          />
        )}
        <ConfirmButton
          done="Bestand verwijderd"
          about={media.name}
          label="Verwijderen"
          errors={{
            409: 'Dit bestand wordt nog gebruikt. Haal het eerst overal weg en publiceer opnieuw.',
          }}
          question={`${media.name} definitief verwijderen? Dit kan niet ongedaan gemaakt worden.`}
          confirmLabel="Ja, verwijderen"
          onConfirm={async () => {
            await callApi(path, 'DELETE', undefined, tenant.id);
            onDeleted();
          }}
        />
      </div>
    </>
  );
}

/** For the file itself, so wherever it is used. */
function Hours({
  when,
  onSave,
}: {
  when: When | null;
  onSave: (when: When | null) => Promise<void>;
}) {
  const [value, setValue] = useState(when);
  return (
    <ApiForm
      done="Dagen en uren opgeslagen"
      submitLabel="Dagen en uren opslaan"
      errors={{ 400: 'Controleer de datums en de uren.' }}
      onSubmit={async () => {
        const found = value ? hoursProblem(value) : undefined;
        if (found) throw new InputProblem(found, 'when');
        await onSave(value);
      }}
    >
      <p>
        Dit geldt overal waar je dit bestand gebruikt, en meteen: opnieuw publiceren hoeft niet.
        Geboekte reclame volgt haar eigen uren.
      </p>
      <label className="check">
        <input
          type="checkbox"
          checked={value !== null}
          onChange={({ target }) => setValue(target.checked ? ALWAYS : null)}
        />
        Alleen op bepaalde dagen en uren
      </label>
      {value && (
        <fieldset data-field="when">
          <legend>Wanneer</legend>
          <HoursFields value={value} onChange={(changes) => setValue({ ...value, ...changes })} />
        </fieldset>
      )}
    </ApiForm>
  );
}
