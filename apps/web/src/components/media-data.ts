import { type Media, mediaSchema } from '@dsignos/contracts';
import { useEffect, useState } from 'react';
import { callApi } from '../lib/api';
import { useTenant } from './tenant';

/** Addresses of pictures work for a while. After this they are asked again. */
const KEEP_MS = 5 * 60_000;
const kept = new Map<string, { at: number; media: Promise<Media | null> }>();

function mediaOf(id: string, tenantId: string): Promise<Media | null> {
  const known = kept.get(id);
  if (known && performance.now() - known.at < KEEP_MS) return known.media;
  const media = callApi(`/media/${id}`, 'GET', undefined, tenantId).then(
    (answer) => mediaSchema.parse(answer),
    () => {
      kept.delete(id);
      return null;
    },
  );
  kept.set(id, { at: performance.now(), media });
  return media;
}

/** These files, also when they are in the archive. Undefined until all of them are there. */
export function useMedia(ids: string[]): Map<string, Media> | undefined {
  const { tenant } = useTenant();
  const [found, setFound] = useState<Map<string, Media>>();
  const key = ids.join();
  useEffect(() => {
    let current = true;
    const all = key ? key.split(',').map((id) => mediaOf(id, tenant.id)) : [];
    void Promise.all(all).then((media) => {
      if (current) setFound(new Map(media.flatMap((it) => (it ? [[it.id, it]] : []))));
    });
    return () => {
      current = false;
    };
  }, [key, tenant.id]);
  return found;
}
