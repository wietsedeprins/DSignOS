import { errorEnvelopeSchema } from '@dsignos/contracts';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

let refreshing: Promise<boolean> | undefined;

/**
 * Calls the API with the session cookies of the browser. When the short-lived access token has
 * expired, it is renewed once and the request is repeated.
 */
export async function callApi(path: string, method = 'GET', body?: object): Promise<unknown> {
  let response = await send(path, method, body);
  if (response.status === 401 && !path.startsWith('/auth/login') && (await refresh())) {
    response = await send(path, method, body);
  }
  if (!response.ok) {
    const envelope = errorEnvelopeSchema.safeParse(await response.json().catch(() => null));
    throw new ApiError(
      response.status,
      envelope.success ? envelope.data.error.message : `HTTP ${response.status}`,
    );
  }
  const text = await response.text();
  return text ? (JSON.parse(text) as unknown) : null;
}

function send(path: string, method: string, body?: object): Promise<Response> {
  return fetch(`/api/v1${path}`, {
    method,
    ...(body && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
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
