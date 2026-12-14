import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from './analysisApi';
import {
  createHeygenMiddleware,
  HEYGEN_AVATARS_URL,
  readServerHeygenConfig,
} from './heygenApi';

function createMockReq(opts: {
  method: string;
  url: string;
  headers?: Record<string, string>;
}): IncomingMessage {
  const emitter = new EventEmitter() as IncomingMessage;
  emitter.method = opts.method;
  emitter.url = opts.url;
  emitter.headers = { host: 'localhost:5173', origin: 'http://localhost:5173', ...opts.headers };
  emitter.destroy = (() => emitter) as IncomingMessage['destroy'];
  queueMicrotask(() => {
    emitter.emit('end');
  });
  return emitter;
}

function createMockRes() {
  let statusCode = 200;
  const headers: Record<string, string> = {};
  let rawBody = '';
  const res = {
    set statusCode(code: number) {
      statusCode = code;
    },
    get statusCode() {
      return statusCode;
    },
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
    },
    end(chunk?: string) {
      if (chunk) rawBody += chunk;
    },
  } as unknown as ServerResponse;

  return {
    res,
    get status() {
      return statusCode;
    },
    json<T = unknown>(): T {
      return JSON.parse(rawBody) as T;
    },
    get text() {
      return rawBody;
    },
  };
}

describe('heygenApi', () => {
  it('reads only WORKBENCH_HEYGEN_API_KEY and ignores VITE_ prefixed variables', () => {
    expect(readServerHeygenConfig({ VITE_WORKBENCH_HEYGEN_API_KEY: 'hg-leak' })).toEqual({
      apiKey: '',
      configured: false,
    });
    expect(readServerHeygenConfig({ WORKBENCH_HEYGEN_API_KEY: '   ' })).toEqual({
      apiKey: '',
      configured: false,
    });
    expect(readServerHeygenConfig({ WORKBENCH_HEYGEN_API_KEY: '  hg-secret-key  ' })).toEqual({
      apiKey: 'hg-secret-key',
      configured: true,
    });
  });

  it('returns 503 NOT_CONFIGURED without calling upstream when WORKBENCH_HEYGEN_API_KEY is missing', async () => {
    const fetchImpl = vi.fn();
    const mw = createHeygenMiddleware({
      getEnv: () => ({}),
      fetchImpl,
    });

    const req = createMockReq({ method: 'GET', url: '/api/heygen/avatars' });
    const mockRes = createMockRes();
    await mw(req, mockRes.res, () => {});

    expect(mockRes.status).toBe(503);
    expect(mockRes.json<{ code: string; error: string }>()).toMatchObject({
      code: 'NOT_CONFIGURED',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('fetches fixed HeyGen v3 endpoint with x-api-key + redirect:error and returns minimal sanitized fields', async () => {
    const secretKey = 'hg-live-secret-token-xyz';
    const fetchImpl = vi.fn<FetchLike>(async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'av_001',
              name: '主播小林',
              status: 'active',
              looks_count: 3,
              preview_image_url: 'https://cdn.heygen.com/private/secret.png',
              extra_internal_field: 'should-be-stripped',
            },
          ],
          has_more: true,
          next_token: 'tok_secret_next',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const mw = createHeygenMiddleware({
      getEnv: () => ({ WORKBENCH_HEYGEN_API_KEY: secretKey }),
      fetchImpl,
    });

    const req = createMockReq({ method: 'GET', url: '/api/heygen/avatars' });
    const mockRes = createMockRes();
    await mw(req, mockRes.res, () => {});

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchImpl.mock.calls[0];
    expect(calledUrl).toBe(HEYGEN_AVATARS_URL);
    expect(calledInit).toMatchObject({
      method: 'GET',
      redirect: 'error',
      headers: { 'x-api-key': secretKey },
    });

    expect(mockRes.status).toBe(200);
    expect(mockRes.json()).toEqual({
      avatars: [{ id: 'av_001', name: '主播小林', status: 'active', looksCount: 3 }],
      hasMore: true,
    });
    expect(mockRes.text).not.toContain(secretKey);
    expect(mockRes.text).not.toContain('preview_image_url');
    expect(mockRes.text).not.toContain('tok_secret_next');
    expect(mockRes.text).not.toContain('should-be-stripped');
  });

  it('returns empty list cleanly when account has no private avatars', async () => {
    const mw = createHeygenMiddleware({
      getEnv: () => ({ WORKBENCH_HEYGEN_API_KEY: 'hg-test' }),
      fetchImpl: async () =>
        new Response(JSON.stringify({ data: [], has_more: false, next_token: null }), { status: 200 }),
    });

    const req = createMockReq({ method: 'GET', url: '/api/heygen/avatars' });
    const mockRes = createMockRes();
    await mw(req, mockRes.res, () => {});

    expect(mockRes.status).toBe(200);
    expect(mockRes.json()).toEqual({ avatars: [], hasMore: false });
  });

  it('distinguishes 401/403, 429 rate-limit, and timeout without leaking apiKey or upstream error text', async () => {
    const secretKey = 'hg-secret-never-leak';
    const rawUpstreamSecret = 'RAW_UPSTREAM_SECRET_DETAIL_12345';

    for (const [upstreamStatus, expectedCode] of [
      [401, 'UPSTREAM_UNAUTHORIZED'],
      [403, 'UPSTREAM_FORBIDDEN'],
      [429, 'RATE_LIMITED'],
    ] as const) {
      const mw = createHeygenMiddleware({
        getEnv: () => ({ WORKBENCH_HEYGEN_API_KEY: secretKey }),
        fetchImpl: async () =>
          new Response(JSON.stringify({ message: `${rawUpstreamSecret} ${secretKey}` }), {
            status: upstreamStatus,
          }),
      });

      const req = createMockReq({ method: 'GET', url: '/api/heygen/avatars' });
      const mockRes = createMockRes();
      await mw(req, mockRes.res, () => {});

      expect(mockRes.status).toBe(upstreamStatus);
      expect(mockRes.json<{ code: string }>().code).toBe(expectedCode);
      expect(mockRes.text).not.toContain(secretKey);
      expect(mockRes.text).not.toContain(rawUpstreamSecret);
    }

    const timeoutMw = createHeygenMiddleware({
      getEnv: () => ({ WORKBENCH_HEYGEN_API_KEY: secretKey }),
      fetchImpl: async () => {
        const err = new Error(`aborted with ${secretKey}`);
        err.name = 'AbortError';
        throw err;
      },
    });
    const timeoutReq = createMockReq({ method: 'GET', url: '/api/heygen/avatars' });
    const timeoutRes = createMockRes();
    await timeoutMw(timeoutReq, timeoutRes.res, () => {});

    expect(timeoutRes.status).toBe(504);
    expect(timeoutRes.json<{ code: string }>().code).toBe('TIMEOUT');
    expect(timeoutRes.text).not.toContain(secretKey);
  });

  it('rejects cross-origin requests and invalid upstream payloads', async () => {
    const mw = createHeygenMiddleware({
      getEnv: () => ({ WORKBENCH_HEYGEN_API_KEY: 'hg-test' }),
      fetchImpl: async () => new Response(JSON.stringify({ data: 'not-an-array' }), { status: 200 }),
    });

    const crossReq = createMockReq({
      method: 'GET',
      url: '/api/heygen/avatars',
      headers: { origin: 'https://evil.example' },
    });
    const crossRes = createMockRes();
    await mw(crossReq, crossRes.res, () => {});
    expect(crossRes.status).toBe(403);

    const badPayloadReq = createMockReq({ method: 'GET', url: '/api/heygen/avatars' });
    const badPayloadRes = createMockRes();
    await mw(badPayloadReq, badPayloadRes.res, () => {});
    expect(badPayloadRes.status).toBe(502);
    expect(badPayloadRes.json<{ code: string }>().code).toBe('INVALID_RESPONSE');
  });
});
