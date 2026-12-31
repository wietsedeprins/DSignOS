'use client';

import { pageSchema, playlistSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { ApiForm, field } from '../../../../components/api-form';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { callApi, fetchAll } from '../../../../lib/api';
import { byName, playingTime, publicationText } from '../../../../lib/labels';

const playlistPages = pageSchema(playlistSchema);

export default function PlaylistsPage() {
  const { tenant, can } = useTenant();
  const router = useRouter();
  const base = `/klanten/${tenant.id}/afspeellijsten`;
  const playlists = useResource(
    useCallback(() => fetchAll('/playlists', playlistPages, tenant.id), [tenant.id]),
  );
  return (
    <>
      <h1>Afspeellijsten</h1>
      <Loaded resource={playlists}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn nog geen afspeellijsten.</p>
          ) : (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Naam</th>
                    <th scope="col">Items</th>
                    <th scope="col">Duur</th>
                    <th scope="col">Gepubliceerd</th>
                  </tr>
                </thead>
                <tbody>
                  {byName(all, ({ name }) => name).map((playlist) => (
                    <tr key={playlist.id}>
                      <td>
                        <Link href={`${base}/${playlist.id}`}>{playlist.name}</Link>
                      </td>
                      <td>{playlist.itemCount}</td>
                      <td>{playingTime(playlist.totalMs)}</td>
                      <td>{publicationText(playlist)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </Loaded>
      {can('content:manage') && (
        <section className="narrow">
          <h2>Afspeellijst maken</h2>
          <ApiForm
            done="Afspeellijst gemaakt"
            about={(data) => field(data, 'name')}
            submitLabel="Afspeellijst maken"
            onSubmit={async (data) => {
              const { id } = playlistSchema.parse(
                await callApi('/playlists', 'POST', { name: field(data, 'name') }, tenant.id),
              );
              router.push(`${base}/${id}`);
            }}
          >
            <label>
              Naam
              <input name="name" maxLength={120} required />
            </label>
          </ApiForm>
        </section>
      )}
    </>
  );
}
