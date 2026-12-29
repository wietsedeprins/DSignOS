import type { Page } from '@dsignos/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, callApi, fetchAll } from './api';

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const reply = (status: number, body?: object) =>
  new Response(body ? JSON.stringify(body) : null, { status });
const urls = () => fetchMock.mock.calls.map(([url]) => url);

describe('callApi', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([204, 409])('renews an expired session and repeats the request (%i)', async (status) => {
    fetchMock
      .mockResolvedValueOnce(reply(401))
      .mockResolvedValueOnce(reply(status))
      .mockResolvedValueOnce(reply(200, { ok: true }));
    expect(await callApi('/auth/me')).toEqual({ ok: true });
    expect(urls()).toEqual(['/api/v1/auth/me', '/api/v1/auth/refresh', '/api/v1/auth/me']);
  });

  it('renews once for requests that expire together', async () => {
    let renewed = false;
    fetchMock.mockImplementation((url) => {
      if (url.endsWith('/refresh')) {
        renewed = true;
        return Promise.resolve(reply(204));
      }
      return Promise.resolve(renewed ? reply(200, {}) : reply(401));
    });
    await Promise.all([callApi('/a'), callApi('/b')]);
    expect(urls().filter((url) => url.endsWith('/refresh'))).toHaveLength(1);
  });

  it('gives up when the session cannot be renewed', async () => {
    fetchMock.mockResolvedValueOnce(reply(401)).mockResolvedValueOnce(reply(401));
    await expect(callApi('/auth/me')).rejects.toMatchObject({ status: 401 });
  });

  it('does not renew after a wrong password', async () => {
    const error = { code: 'UNAUTHORIZED', message: 'Incorrect.', requestId: '1' };
    fetchMock.mockResolvedValueOnce(reply(401, { error }));
    await expect(callApi('/auth/login', 'POST', {})).rejects.toEqual(
      new ApiError(401, 'Incorrect.', 'UNAUTHORIZED'),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('fetchAll', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reads every page, for the same tenant', async () => {
    fetchMock
      .mockResolvedValueOnce(reply(200, { items: [1, 2], nextCursor: 'b' }))
      .mockResolvedValueOnce(reply(200, { items: [3], nextCursor: null }));
    const schema = { parse: (value: unknown) => value as Page<number> };
    expect(await fetchAll('/locations', schema, 'tenant')).toEqual([1, 2, 3]);
    expect(urls()).toEqual(['/api/v1/locations?limit=100', '/api/v1/locations?limit=100&cursor=b']);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.headers).toEqual({ 'X-Tenant-Id': 'tenant' });
    }
  });
});
