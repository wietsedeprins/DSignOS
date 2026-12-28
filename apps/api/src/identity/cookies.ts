import type { Request, Response } from 'express';
import type { ApiEnv } from '../env.js';
import type { IssuedTokens } from './sessions.service.js';

const REFRESH_PATH = '/api/v1/auth';

type OriginEnv = Pick<ApiEnv, 'WEB_ORIGIN'>;

/** Browsers accept a `__Secure-` cookie only over https, so another site cannot plant one. */
function cookieNames(env: OriginEnv): { access: string; refresh: string; secure: boolean } {
  const secure = env.WEB_ORIGIN.startsWith('https://');
  const prefix = secure ? '__Secure-' : '';
  return { access: `${prefix}dsignos_access`, refresh: `${prefix}dsignos_refresh`, secure };
}

export function setSessionCookies(response: Response, env: OriginEnv, tokens: IssuedTokens): void {
  const { access, refresh, secure } = cookieNames(env);
  const options = { httpOnly: true, secure, sameSite: 'strict' } as const;
  response.cookie(access, tokens.access.token, {
    ...options,
    path: '/api',
    expires: tokens.access.expiresAt,
  });
  // The long-lived token only travels to the endpoints that need it.
  response.cookie(refresh, tokens.refresh.token, {
    ...options,
    path: REFRESH_PATH,
    expires: tokens.refresh.expiresAt,
  });
}

export function clearSessionCookies(response: Response, env: OriginEnv): void {
  const { access, refresh, secure } = cookieNames(env);
  const options = { httpOnly: true, secure, sameSite: 'strict' } as const;
  response.clearCookie(access, { ...options, path: '/api' });
  response.clearCookie(refresh, { ...options, path: REFRESH_PATH });
}

export function readSessionCookies(
  request: Request,
  env: OriginEnv,
): { access?: string; refresh?: string } {
  const names = cookieNames(env);
  const cookies = new Map(
    (request.headers.cookie ?? '').split(';').map((pair) => {
      const separator = pair.indexOf('=');
      return [pair.slice(0, separator).trim(), pair.slice(separator + 1).trim()] as const;
    }),
  );
  return { access: cookies.get(names.access), refresh: cookies.get(names.refresh) };
}
