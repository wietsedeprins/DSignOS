'use client';

import { pageSchema, playerSchema, playlistDetailSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { ApiForm, field } from '../../../../../components/api-form';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { draftKey, PlaylistEditor } from '../../../../../components/playlist-editor';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { UsedIn } from '../../../../../components/used-in';
import { callApi, fetchAll } from '../../../../../lib/api';

const playerPages = pageSchema(playerSchema);

export default function PlaylistPage() {
  const { playlistId } = useParams<{ playlistId: string }>();
  return <PlaylistScreen key={playlistId} playlistId={playlistId} />;
}

function PlaylistScreen({ playlistId }: { playlistId: string }) {
  const { tenant, can } = useTenant();
  const router = useRouter();
  const path = `/playlists/${encodeURIComponent(playlistId)}`;
  const list = `/klanten/${tenant.id}/afspeellijsten`;
  const mayChoose = can('content:manage') && can('players:read');
  const resource = useResource(
    useCallback(async () => {
      const [playlist, players] = await Promise.all([
        callApi(path, 'GET', undefined, tenant.id),
        mayChoose ? fetchAll('/players', playerPages, tenant.id) : [],
      ]);
      return {
        playlist: playlistDetailSchema.parse(playlist),
        screenTags: [...new Set(players.flatMap(({ tags }) => tags))],
      };
    }, [path, tenant.id, mayChoose]),
  );
  return (
    <>
      <p>
        <Link href={list}>Terug naar afspeellijsten</Link>
      </p>
      {/* 400: the address of this page does not hold a valid id. */}
      <Loaded resource={resource} errors={{ 400: 'Deze afspeellijst bestaat niet.' }}>
        {({ playlist, screenTags }) => (
          <>
            <h1>{playlist.name}</h1>
            <PlaylistEditor
              // After saving, start again from what the API holds. Only a new name changes nothing.
              key={draftKey(playlist)}
              playlist={playlist}
              path={path}
              screenTags={screenTags}
              onChange={resource.reload}
            />
            <div className="narrow">
              <UsedIn usage={playlist.usedIn} />
              {can('content:manage') && (
                <>
                  <h2>Gegevens</h2>
                  <ApiForm
                    done="Naam opgeslagen"
                    about={(data) => field(data, 'name')}
                    submitLabel="Naam opslaan"
                    onSubmit={async (data) => {
                      await callApi(path, 'PATCH', { name: field(data, 'name') }, tenant.id);
                      resource.reload();
                    }}
                  >
                    <label>
                      Naam
                      <input name="name" defaultValue={playlist.name} maxLength={120} required />
                    </label>
                  </ApiForm>
                  <hr />
                  <ConfirmButton
                    done="Afspeellijst verwijderd"
                    about={playlist.name}
                    label="Afspeellijst verwijderen"
                    question={`${playlist.name} definitief verwijderen? De media blijft bestaan.`}
                    confirmLabel="Ja, verwijderen"
                    errors={{
                      409: 'Deze afspeellijst wordt nog gebruikt. Haal ze eerst daar weg.',
                    }}
                    onConfirm={async () => {
                      await callApi(path, 'DELETE', undefined, tenant.id);
                      router.push(list);
                    }}
                  />
                </>
              )}
            </div>
          </>
        )}
      </Loaded>
    </>
  );
}
