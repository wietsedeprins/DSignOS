import {
  type ImportPhoto,
  MAX_MEDIA_BYTES,
  type Media,
  type Photo,
  type PhotoPage,
  type PhotoQuery,
  PHOTOS_OFF,
} from '@dsignos/contracts';
import { CodedException } from '@dsignos/server-kit';
import {
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { z } from 'zod';
import { API_ENV, type ApiEnv } from '../env.js';
import type { TenantContext } from '../identity/access.js';
import { type Limit, RateLimiter } from '../identity/rate-limiter.js';
import { HOUR } from '../identity/tokens.js';
import { MediaService } from './media.service.js';

const API = 'https://api.pexels.com/v1';
/** The only place where photos are fetched, whatever an answer says. */
const IMAGE_HOST = 'images.pexels.com';
const PER_PAGE = 24;
/** Sharp on a 4K screen, and much smaller than the original. */
const IMPORT_WIDTH = 2560;
const TIMEOUT = 20_000;
/** All customers share 200 requests an hour, so one of them must not use them all. */
const SEARCHES: Limit = { name: 'photos-tenant', max: 80, windowMs: HOUR };

const photoAnswerSchema = z.object({
  id: z.number(),
  width: z.number(),
  height: z.number(),
  url: z.url({ protocol: /^https$/ }),
  photographer: z.string(),
  alt: z.string().nullish(),
  src: z.object({
    original: z.url({ protocol: /^https$/ }),
    medium: z.url({ protocol: /^https$/ }),
  }),
});
type PhotoAnswer = z.infer<typeof photoAnswerSchema>;

const searchAnswerSchema = z.object({
  photos: z.array(photoAnswerSchema),
  next_page: z.string().nullish(),
});

/** Free photos of Pexels. Only this server talks to it, so nobody else sees the key. */
@Injectable()
export class PhotosService {
  constructor(
    @Inject(API_ENV) private readonly env: Pick<ApiEnv, 'PEXELS_API_KEY'>,
    private readonly media: MediaService,
    private readonly limiter: RateLimiter,
  ) {}

  async search(tenantId: string, query: PhotoQuery): Promise<PhotoPage> {
    const { search, orientation, page } = query;
    const parameters = new URLSearchParams({
      ...{ query: search, page: String(page), per_page: String(PER_PAGE), locale: 'nl-NL' },
      ...(orientation && { orientation }),
    });
    const answer = await this.ask(tenantId, `/search?${parameters.toString()}`);
    const { photos, next_page: next } = searchAnswerSchema.parse(answer);
    return { photos: photos.map(toPhoto), hasMore: Boolean(next) };
  }

  async import(context: TenantContext, { id, folderId = null }: ImportPhoto): Promise<Media> {
    const photo = photoAnswerSchema.parse(await this.ask(context.tenantId, `/photos/${id}`));
    const { photographer, url } = photo;
    return this.media.add(context, await download(photo), {
      ...{ name: titleOf(photo), mimeType: 'image/jpeg', folderId },
      credit: { name: photographer.slice(0, 200), url },
    });
  }

  private async ask(tenantId: string, path: string): Promise<unknown> {
    const { PEXELS_API_KEY: key } = this.env;
    if (!key) {
      throw new CodedException(
        PHOTOS_OFF,
        'This server has no key for the photo library.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    await this.limiter.consume(SEARCHES, tenantId);
    const response = await reach(`${API}${path}`, { headers: { Authorization: key } });
    if (response.status === 404) throw new NotFoundException('This photo does not exist.');
    if (!response.ok) throw unavailable(`status ${response.status}`);
    return response.json();
  }
}

async function download({ src }: PhotoAnswer): Promise<Buffer> {
  const address = new URL(src.original);
  if (address.hostname !== IMAGE_HOST) throw unavailable('another host');
  address.search = `?auto=compress&cs=tinysrgb&fm=jpg&w=${IMPORT_WIDTH}`;
  const response = await reach(address.href);
  if (!response.ok || !response.body) throw unavailable(`status ${response.status}`);
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body as AsyncIterable<Uint8Array>) {
    size += part.length;
    if (size > MAX_MEDIA_BYTES.image) throw unavailable('a file that is too large');
    parts.push(part);
  }
  if (size === 0) throw unavailable('an empty file');
  return Buffer.concat(parts);
}

async function reach(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, {
      ...{ ...init, redirect: 'error' },
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (error) {
    throw unavailable('no answer', error);
  }
}

const unavailable = (what: string, cause?: unknown) =>
  new ServiceUnavailableException(`The photo library does not work now: ${what}.`, { cause });

const titleOf = ({ alt, id }: PhotoAnswer): string =>
  (alt?.trim() || `Pexels ${id}`).slice(0, 120).trim();

function toPhoto(photo: PhotoAnswer): Photo {
  const { id, photographer, url, width, height, alt, src } = photo;
  return {
    ...{ id, photographer, url, width, height },
    ...{ description: alt ?? '', thumbnailUrl: src.medium },
  };
}
