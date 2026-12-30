'use client';

import {
  type ContentRef,
  type LayoutDetail,
  layoutDetailSchema,
  type Media,
  playlistDetailSchema,
} from '@dsignos/contracts';
import { useCallback } from 'react';
import { callApi } from '../lib/api';
import { DesignThumbnail } from './layout-canvas';
import { useResource } from './resource';
import { useTenant } from './tenant';

type Picture = { layout: LayoutDetail } | { media: Media };

/**
 * A small picture for each of these playlists and layouts, by id. It only helps to recognise the
 * content: it is the first picture of the version in the editor, and not what a screen shows now.
 */
export function useContentPictures(contents: (ContentRef | null)[]): Map<string, Picture> {
  const { tenant } = useTenant();
  const wanted = new Set(contents.flatMap((ref) => (ref ? [`${ref.type}s/${ref.id}`] : [])));
  const key = [...wanted].sort().join(' ');
  const pictures = useResource(
    useCallback(async () => {
      const found = await Promise.all(
        key
          .split(' ')
          .filter(Boolean)
          .map(async (path): Promise<[string, Picture | null]> => {
            const id = path.slice(path.indexOf('/') + 1);
            // Without a picture the page still says everything.
            return [id, await loadPicture(path, tenant.id).catch(() => null)];
          }),
      );
      return new Map(found.flatMap(([id, picture]) => (picture ? [[id, picture]] : [])));
    }, [key, tenant.id]),
  );
  return pictures.status === 'ready' ? pictures.data : new Map<string, Picture>();
}

async function loadPicture(path: string, tenantId: string): Promise<Picture | null> {
  const body = await callApi(`/${path}`, 'GET', undefined, tenantId);
  if (path.startsWith('layouts/')) return { layout: layoutDetailSchema.parse(body) };
  const { items } = playlistDetailSchema.parse(body);
  const first = items.find(({ media }) => media?.thumbnailUrl)?.media;
  return first ? { media: first } : null;
}

export function ContentPicture({ picture }: { picture: Picture | null | undefined }) {
  if (picture && 'layout' in picture) return <DesignThumbnail design={picture.layout} />;
  return (
    <span className="thumbnail">
      {picture?.media.thumbnailUrl && (
        // The image is small already, and its signed address is private to this user.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={picture.media.thumbnailUrl} alt="" loading="lazy" />
      )}
    </span>
  );
}
