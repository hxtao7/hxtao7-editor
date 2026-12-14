import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRecordingsMiddleware } from './recordingsApi';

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

function sendRequest(
  port: number,
  opts: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: Buffer;
    chunked?: boolean;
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
      if (opts.chunked) {
        req.write(opts.body);
        req.end();
      } else {
        req.end(opts.body);
      }
    } else {
      req.end();
    }
  });
}

describe('recordingsApi', () => {
  const tempDirs: string[] = [];
  const servers: TestServer[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'workbench-rec-'));
    tempDirs.push(dir);
    return dir;
  }

  async function startServer(mw: ReturnType<typeof createRecordingsMiddleware>): Promise<TestServer> {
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
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });

    const address = server.address() as AddressInfo;
    const handle: TestServer = {
      port: address.port,
      waitForIdle: async () => {
        while (inFlight.size > 0) {
          await Promise.allSettled([...inFlight]);
        }
      },
      close: async () => {
        await handle.waitForIdle();
        server.closeAllConnections?.();
        await new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        });
      },
    };
    servers.push(handle);
    return handle;
  }

  afterEach(async () => {
    while (servers.length > 0) {
      const srv = servers.pop()!;
      await srv.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it('persists uploaded video with server-generated ID and supports GET/HEAD with Range seek', async () => {
    const dir = path.join(await makeTempDir(), '06-项目素材', '录屏');
    const server = await startServer(createRecordingsMiddleware({ recordingsDir: dir }));
    const payload = Buffer.from('0123456789ABCDEF');

    const postRes = await sendRequest(server.port, {
      method: 'POST',
      path: '/api/recordings',
      headers: {
        'content-type': 'video/webm;codecs=vp9',
        'content-length': String(payload.length),
      },
      body: payload,
    });

    expect(postRes.status).toBe(201);
    const meta = postRes.json<{ id: string; fileName: string; mimeType: string; fileSize: number; url: string }>();
    expect(meta.id).toMatch(/^rec_[a-f0-9]{16}$/);
    expect(meta.fileName).toBe(`${meta.id}.webm`);
    expect(meta.mimeType).toBe('video/webm');
    expect(meta.fileSize).toBe(payload.length);
    expect(meta.url).toBe(`/api/recordings/${meta.id}`);

    const savedOnDisk = await fs.promises.readFile(path.join(dir, meta.fileName));
    expect(savedOnDisk.equals(payload)).toBe(true);

    // HEAD request
    const headRes = await sendRequest(server.port, {
      method: 'HEAD',
      path: `/api/recordings/${meta.id}`,
    });
    expect(headRes.status).toBe(200);
    expect(headRes.headers['accept-ranges']).toBe('bytes');
    expect(headRes.headers['content-length']).toBe(String(payload.length));
    expect(headRes.body.length).toBe(0);

    // GET Range seek
    const rangeRes = await sendRequest(server.port, {
      method: 'GET',
      path: `/api/recordings/${meta.id}`,
      headers: { range: 'bytes=4-9' },
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers['content-range']).toBe(`bytes 4-9/${payload.length}`);
    expect(rangeRes.headers['content-length']).toBe('6');
    expect(rangeRes.body.toString('utf8')).toBe('456789');

    // Invalid Range -> 416
    const badRangeRes = await sendRequest(server.port, {
      method: 'GET',
      path: `/api/recordings/${meta.id}`,
      headers: { range: 'bytes=999-1000' },
    });
    expect(badRangeRes.status).toBe(416);
  });

  it('rejects non-video uploads, oversized bodies, cross-origin, traversal, and leaves no temp files on abort', async () => {
    const dir = await makeTempDir();
    const server = await startServer(createRecordingsMiddleware({ recordingsDir: dir, maxBytes: 10 }));

    // Cross-origin
    const crossRes = await sendRequest(server.port, {
      method: 'POST',
      path: '/api/recordings',
      headers: { origin: 'https://evil.example', 'content-type': 'video/webm' },
      body: Buffer.from('1234'),
    });
    expect(crossRes.status).toBe(403);

    // Non-video MIME
    const nonVideoRes = await sendRequest(server.port, {
      method: 'POST',
      path: '/api/recordings',
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{}'),
    });
    expect(nonVideoRes.status).toBe(415);

    // Oversized body (streamed without Content-Length to exercise totalBytes > maxBytes)
    const overRes = await sendRequest(server.port, {
      method: 'POST',
      path: '/api/recordings',
      headers: { 'content-type': 'video/webm' },
      body: Buffer.alloc(20, 1),
      chunked: true,
    });
    expect(overRes.status).toBe(413);

    // Aborted upload leaves no temp or final file
    await new Promise<void>((resolve) => {
      const abortReq = http.request(
        {
          hostname: '127.0.0.1',
          port: server.port,
          method: 'POST',
          path: '/api/recordings',
          headers: {
            origin: `http://127.0.0.1:${server.port}`,
            'content-type': 'video/webm',
          },
        },
        () => {
          // ignore response
        },
      );
      abortReq.on('error', () => {
        resolve();
      });
      abortReq.write(Buffer.from('partial'), () => {
        setTimeout(() => {
          abortReq.destroy();
          resolve();
        }, 20);
      });
    });
    await server.waitForIdle();
    const filesAfterAbort = await fs.promises.readdir(dir);
    expect(filesAfterAbort).toEqual([]);

    // Directory listing and path traversal are blocked
    const listRes = await sendRequest(server.port, {
      method: 'GET',
      path: '/api/recordings',
    });
    expect(listRes.status).toBe(405);

    const travRes = await sendRequest(server.port, {
      method: 'GET',
      path: '/api/recordings/../package.json',
    });
    expect(travRes.status).toBe(404);
  });
});
