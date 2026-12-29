import {
  errorEnvelopeSchema,
  IDEMPOTENCY_HEADER,
  type Page,
  TENANT_HEADER,
} from '@dsignos/contracts';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code = '',
  ) {
    super(message);
  }
}

let refreshing: Promise<boolean> | undefined;

/**
 * Calls the API with the session cookies of the browser. When the short-lived access token has
 * expired, it is renewed once and the request is repeated. Routes about data of a customer need
 * `tenantId`; the API checks whether the user may enter that tenant.
 */
export async function callApi(
  path: string,
  method = 'GET',
  body?: object,
  tenantId?: string,
  /** For requests that add something and must not add it twice. */
  idempotencyKey?: string,
): Promise<unknown> {
  const text = await (await request(path, method, body, tenantId, idempotencyKey)).text();
  return text ? (JSON.parse(text) as unknown) : null;
}

/** For a file. A plain link would not say for which customer it is. */
export async function fetchFile(path: string, tenantId: string): Promise<Blob> {
  return (await request(path, 'GET', undefined, tenantId)).blob();
}

async function request(
  path: string,
  method: string,
  body?: object,
  tenantId?: string,
  idempotencyKey?: string,
): Promise<Response> {
  let response = await send(path, method, body, tenantId, idempotencyKey);
  if (response.status === 401 && !path.startsWith('/auth/login') && (await refresh())) {
    response = await send(path, method, body, tenantId, idempotencyKey);
  }
  if (!response.ok) {
    const envelope = errorEnvelopeSchema.safeParse(await response.json().catch(() => null));
    throw new ApiError(
      response.status,
      envelope.success ? envelope.data.error.message : `HTTP ${response.status}`,
      envelope.data?.error.code,
    );
  }
  return response;
}

/** Reads every page of a list, so that the dashboard can sort all of it by name. */
export async function fetchAll<T>(
  path: string,
  schema: { parse(value: unknown): Page<T> },
  tenantId?: string,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  do {
    const query: string = cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`;
    const page = schema.parse(
      await callApi(`${path}?limit=100${query}`, 'GET', undefined, tenantId),
    );
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return items;
}

function send(
  path: string,
  method: string,
  body?: object,
  tenantId?: string,
  idempotencyKey?: string,
): Promise<Response> {
  return fetch(`/api/v1${path}`, {
    method,
    ...(body && { body: JSON.stringify(body) }),
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(tenantId && { [TENANT_HEADER]: tenantId }),
      ...(idempotencyKey && { [IDEMPOTENCY_HEADER]: idempotencyKey }),
    },
  });
}

/** Requests that expire together share one refresh, because each refresh token works once. */
function refresh(): Promise<boolean> {
  refreshing ??= send('/auth/refresh', 'POST')
    // 409: another tab renewed the cookies a moment ago, so they are fine now.
    .then((response) => response.ok || response.status === 409)
    .finally(() => (refreshing = undefined));
  return refreshing;
}
