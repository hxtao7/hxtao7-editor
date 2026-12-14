import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createImagesMiddleware } from './imagesApi';

interface HttpResponseResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  json<T = unknown>(): T;
}

interface TestServer {
  port: number;
  waitForIdle: () => Promise<void>;
  close: () => Promise<void>;
}

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

const VALID_WEBP = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.from('VP8 ', 'ascii'),
]);

function sendRequest(
  port: number,
  opts: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: Buffer;
  },
): Promise<HttpResponseResult> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method: opts.method,
        path: opts.path,
        headers: {
          origin: `http://127.0.0.1:${port}`,
          ...opts.headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const body = Buffer.concat(chunks);
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body,
            json<T = unknown>(): T {
              return JSON.parse(body.toString('utf8')) as T;
            },
          });
        });
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    if (opts.body !== undefined) {
      req.end(opts.body);
    } else {
      req.end();
    }
  });
}

describe('imagesApi', () => {
  const tempDirs: string[] = [];
  const servers: TestServer[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'workbench-img-'));
    tempDirs.push(dir);
    return dir;
  }

  async function startServer(mw: ReturnType<typeof createImagesMiddleware>): Promise<TestServer> {
    const inFlight = new Set<Promise<void>>();
    const server = http.createServer((req, res) => {
      const task = mw(req, res, () => {
        if (!res.writableEnded) {
          res.statusCode = 404;
          res.end();
        }
      }).finally(() => {
        inFlight.delete(task);
      });
      inFlight.add(task);
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });

    const addr = server.address() as AddressInfo;
    const srv: TestServer = {
      port: addr.port,
      waitForIdle: async () => {
        while (inFlight.size > 0) {
          await Promise.allSettled(Array.from(inFlight));
        }
      },
      close: async () => {
        await srv.waitForIdle();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      },
    };
    servers.push(srv);
    return srv;
  }

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await s.close();
    }
    while (tempDirs.length > 0) {
      const d = tempDirs.pop()!;
      await fs.promises.rm(d, { recursive: true, force: true });
    }
  });

  it('persists PNG, JPEG, and WebP with random server IDs and serves them by ID', async () => {
    const dir = await makeTempDir();
    const srv = await startServer(createImagesMiddleware({ imagesDir: dir }));

    for (const [mime, payload] of [
      ['image/png', VALID_PNG],
      ['image/jpeg', VALID_JPEG],
      ['image/webp', VALID_WEBP],
    ] as const) {
      const up = await sendRequest(srv.port, {
        method: 'POST',
        path: '/api/images',
        headers: { 'content-type': mime },
        body: payload,
      });
      expect(up.status).toBe(201);
      const created = up.json<{ id: string; mimeType: string; fileSize: number; url: string }>();
      expect(created.id).toMatch(/^img_[a-f0-9]{16}$/);
      expect(created.mimeType).toBe(mime);
      expect(created.fileSize).toBe(payload.length);
      expect(created.url).toBe(`/api/images/${created.id}`);

      const getRes = await sendRequest(srv.port, {
        method: 'GET',
        path: `/api/images/${created.id}`,
      });
      expect(getRes.status).toBe(200);
      expect(getRes.headers['content-type']).toBe(mime);
      expect(getRes.headers['x-content-type-options']).toBe('nosniff');
      expect(getRes.body.equals(payload)).toBe(true);

      const headRes = await sendRequest(srv.port, {
        method: 'HEAD',
        path: `/api/images/${created.id}`,
      });
      expect(headRes.status).toBe(200);
    }
  });

  it('rejects SVG, spoofed headers, oversize payloads, cross-origin, and path traversal', async () => {
    const dir = await makeTempDir();
    const srv = await startServer(createImagesMiddleware({ imagesDir: dir, maxBytes: 32 }));

    const svgMime = await sendRequest(srv.port, {
      method: 'POST',
      path: '/api/images',
      headers: { 'content-type': 'image/svg+xml' },
      body: Buffer.from('<svg></svg>'),
    });
    expect(svgMime.status).toBe(415);

    const spoofedPng = await sendRequest(srv.port, {
      method: 'POST',
      path: '/api/images',
      headers: { 'content-type': 'image/png' },
      body: Buffer.from('<svg/>'),
    });
    expect(spoofedPng.status).toBe(415);
    expect(spoofedPng.json<{ code: string }>().code).toBe('INVALID_IMAGE_HEADER');

    const tooBig = await sendRequest(srv.port, {
      method: 'POST',
      path: '/api/images',
      headers: { 'content-type': 'image/png' },
      body: Buffer.concat([VALID_PNG, Buffer.alloc(32)]),
    });
    expect(tooBig.status).toBe(413);

    const crossOrigin = await sendRequest(srv.port, {
      method: 'POST',
      path: '/api/images',
      headers: { origin: 'https://evil.example', 'content-type': 'image/png' },
      body: VALID_PNG,
    });
    expect(crossOrigin.status).toBe(403);

    const traversal = await sendRequest(srv.port, {
      method: 'GET',
      path: '/api/images/..%2F..%2Fsecret',
    });
    expect(traversal.status).toBe(404);

    const missing = await sendRequest(srv.port, {
      method: 'GET',
      path: '/api/images/img_0123456789abcdef',
    });
    expect(missing.status).toBe(404);

    const files = await fs.promises.readdir(dir);
    expect(files).toEqual([]);
  });
});
