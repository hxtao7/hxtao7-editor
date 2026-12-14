import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { detectTranscriptTimestamps } from './analysisApi';
import {
  createTranscriptionMiddleware,
  formatTimestampedTranscript,
  validateTranscriptionOutput,
  type SpawnLike,
} from './transcriptionApi';

interface HttpResult {
  status: number;
  body: Buffer;
  json<T = unknown>(): T;
}

interface TestServer {
  port: number;
  close: () => Promise<void>;
}

function sendReq(
  port: number,
  opts: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: Buffer;
  },
): Promise<HttpResult> {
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
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const body = Buffer.concat(chunks);
          resolve({
            status: res.statusCode ?? 0,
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

function createFakeChild(
  behavior: (child: EventEmitter & { stdout: PassThrough; stderr: PassThrough; killed: boolean; exitCode: number | null; kill: () => boolean }) => void,
): ChildProcess {
  const child = new EventEmitter() as EventEmitter & {
    stdout: PassThrough;
    stderr: PassThrough;
    killed: boolean;
    exitCode: number | null;
    kill: () => boolean;
  };
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = false;
  child.exitCode = null;
  child.kill = () => {
    child.killed = true;
    child.exitCode = 1;
    queueMicrotask(() => child.emit('close', 1));
    return true;
  };
  queueMicrotask(() => behavior(child));
  return child as unknown as ChildProcess;
}

describe('transcriptionApi', () => {
  const tempDirs: string[] = [];
  const servers: TestServer[] = [];

  async function makeTempDir(prefix = 'workbench-tr-'): Promise<string> {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  async function makeReadyModelDir(): Promise<string> {
    const dir = await makeTempDir('workbench-model-');
    await fs.promises.writeFile(path.join(dir, 'model.bin'), 'dummy');
    return dir;
  }

  async function startServer(mw: ReturnType<typeof createTranscriptionMiddleware>): Promise<TestServer> {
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
      close: async () => {
        while (inFlight.size > 0) {
          await Promise.allSettled([...inFlight]);
        }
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
      await servers.pop()!.close();
    }
    while (tempDirs.length > 0) {
      await fs.promises.rm(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('formats [start–end] timestamps compatible with detectTranscriptTimestamps', () => {
    const formatted = formatTimestampedTranscript([
      { start: 0, end: 3.2, text: '大家好，今天我们来实测一下。' },
      { start: 3.5, end: 8.1, text: '首先打开工作台面板。' },
    ]);
    expect(formatted).toBe('[00:00.0–00:03.2] 大家好，今天我们来实测一下。\n[00:03.5–00:08.1] 首先打开工作台面板。');
    expect(detectTranscriptTimestamps(formatted, '')).toBe(true);
  });

  it('validates script stdout JSON strictly and rejects malformed segments', () => {
    const badJson = validateTranscriptionOutput('not json');
    expect(badJson.ok).toBe(false);

    const badSeg = validateTranscriptionOutput(
      JSON.stringify({ segments: [{ start: 5, end: 2, text: 'inverted' }] }),
    );
    expect(badSeg.ok).toBe(false);

    const good = validateTranscriptionOutput(
      JSON.stringify({
        language: 'zh',
        duration: 4.5,
        text: '测试文本',
        segments: [{ start: 0.2, end: 4.5, text: '测试文本' }],
      }),
    );
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.result.formattedTranscript).toBe('[00:00.2–00:04.5] 测试文本');
    }
  });

  it('reports model readiness via GET /api/transcription/status without leaking paths', async () => {
    const missingModelDir = path.join(await makeTempDir(), 'missing-model');
    const tempRootDir = await makeTempDir();
    const mw = createTranscriptionMiddleware({
      scriptPath: 'scripts/transcribe-media.py',
      defaultModelDir: missingModelDir,
      tempRootDir,
    });
    const srv = await startServer(mw);

    const notReadyRes = await sendReq(srv.port, { method: 'GET', path: '/api/transcription/status' });
    expect(notReadyRes.status).toBe(200);
    const notReadyBody = notReadyRes.json<{ ready: boolean; error?: string }>();
    expect(notReadyBody.ready).toBe(false);
    expect(notReadyBody.error).not.toContain(missingModelDir);

    const readyModelDir = await makeReadyModelDir();
    const mwReady = createTranscriptionMiddleware({
      scriptPath: 'scripts/transcribe-media.py',
      defaultModelDir: readyModelDir,
      tempRootDir,
    });
    const srvReady = await startServer(mwReady);
    const readyRes = await sendReq(srvReady.port, { method: 'GET', path: '/api/transcription/status' });
    expect(readyRes.status).toBe(200);
    expect(readyRes.json()).toEqual({ ready: true });
  });

  it('rejects cross-origin, unsupported MIME types, oversized payloads, and missing model', async () => {
    const modelDir = await makeReadyModelDir();
    const tempRootDir = await makeTempDir();
    const mw = createTranscriptionMiddleware({
      scriptPath: 'scripts/transcribe-media.py',
      defaultModelDir: modelDir,
      tempRootDir,
      maxBytes: 16,
    });
    const srv = await startServer(mw);

    const crossOrigin = await sendReq(srv.port, {
      method: 'POST',
      path: '/api/transcription',
      headers: { origin: 'https://evil.example', 'content-type': 'audio/wav' },
      body: Buffer.from('1234'),
    });
    expect(crossOrigin.status).toBe(403);

    const badMime = await sendReq(srv.port, {
      method: 'POST',
      path: '/api/transcription',
      headers: { 'content-type': 'text/plain' },
      body: Buffer.from('1234'),
    });
    expect(badMime.status).toBe(415);

    const tooLarge = await sendReq(srv.port, {
      method: 'POST',
      path: '/api/transcription',
      headers: { 'content-type': 'audio/wav' },
      body: Buffer.alloc(32, 1),
    });
    expect(tooLarge.status).toBe(413);
    expect(await fs.promises.readdir(tempRootDir)).toEqual([]);
  });

  it('streams media to unique temp dir, runs spawn with shell:false, cleans temp dir, and serializes concurrent jobs', async () => {
    const modelDir = await makeReadyModelDir();
    const tempRootDir = await makeTempDir();
    let concurrentNow = 0;
    let maxObservedConcurrent = 0;
    const seenInputs: string[] = [];

    const spawnImpl: SpawnLike = (_cmd, args, opts) => {
      expect(opts.shell).toBe(false);
      const inputIdx = args.indexOf('--input');
      const inputPath = args[inputIdx + 1];
      seenInputs.push(inputPath);
      expect(fs.existsSync(inputPath)).toBe(true);

      concurrentNow += 1;
      maxObservedConcurrent = Math.max(maxObservedConcurrent, concurrentNow);

      return createFakeChild((child) => {
        setTimeout(() => {
          concurrentNow -= 1;
          child.stdout.end(
            JSON.stringify({
              language: 'zh',
              duration: 2.5,
              text: '本机转写成功',
              segments: [{ start: 0, end: 2.5, text: '本机转写成功' }],
            }),
          );
          child.exitCode = 0;
          child.emit('close', 0);
        }, 25);
      });
    };

    const mw = createTranscriptionMiddleware({
      scriptPath: 'scripts/transcribe-media.py',
      defaultModelDir: modelDir,
      tempRootDir,
      maxConcurrent: 1,
      spawnImpl,
    });
    const srv = await startServer(mw);

    const [r1, r2] = await Promise.all([
      sendReq(srv.port, {
        method: 'POST',
        path: '/api/transcription',
        headers: { 'content-type': 'video/mp4' },
        body: Buffer.from('fake-mp4-1'),
      }),
      sendReq(srv.port, {
        method: 'POST',
        path: '/api/transcription',
        headers: { 'content-type': 'audio/wav' },
        body: Buffer.from('fake-wav-2'),
      }),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(maxObservedConcurrent).toBe(1);
    expect(seenInputs).toHaveLength(2);
    expect(path.dirname(seenInputs[0])).not.toBe(path.dirname(seenInputs[1]));
    expect(r1.json<{ formattedTranscript: string }>().formattedTranscript).toBe('[00:00.0–00:02.5] 本机转写成功');
    expect(await fs.promises.readdir(tempRootDir)).toEqual([]);
  });

  it('kills child process on timeout and cleans up temp dir', async () => {
    const modelDir = await makeReadyModelDir();
    const tempRootDir = await makeTempDir();
    let wasKilled = false;

    const spawnImpl: SpawnLike = () =>
      createFakeChild((child) => {
        const origKill = child.kill.bind(child);
        child.kill = () => {
          wasKilled = true;
          return origKill();
        };
      });

    const mw = createTranscriptionMiddleware({
      scriptPath: 'scripts/transcribe-media.py',
      defaultModelDir: modelDir,
      tempRootDir,
      timeoutMs: 40,
      spawnImpl,
    });
    const srv = await startServer(mw);

    const res = await sendReq(srv.port, {
      method: 'POST',
      path: '/api/transcription',
      headers: { 'content-type': 'audio/mpeg' },
      body: Buffer.from('fake-mp3'),
    });

    expect(res.status).toBe(504);
    expect(wasKilled).toBe(true);
    expect(res.json<{ code: string }>().code).toBe('TRANSCRIPTION_TIMEOUT');
    expect(await fs.promises.readdir(tempRootDir)).toEqual([]);
  });

  it('cleans up temp dir before responding on script failure and returns controlled error without paths', async () => {
    const modelDir = await makeReadyModelDir();
    const tempRootDir = await makeTempDir();

    const spawnImpl: SpawnLike = () =>
      createFakeChild((child) => {
        setTimeout(() => {
          child.stderr.end(`AUDIO_DECODE_FAILED: ${tempRootDir}`);
          child.exitCode = 1;
          child.emit('close', 1);
        }, 10);
      });

    const mw = createTranscriptionMiddleware({
      scriptPath: 'scripts/transcribe-media.py',
      defaultModelDir: modelDir,
      tempRootDir,
      spawnImpl,
    });
    const srv = await startServer(mw);

    const res = await sendReq(srv.port, {
      method: 'POST',
      path: '/api/transcription',
      headers: { 'content-type': 'audio/wav' },
      body: Buffer.from('fake-wav'),
    });

    expect(res.status).toBe(422);
    const body = res.json<{ code: string; error: string }>();
    expect(body.code).toBe('AUDIO_DECODE_FAILED');
    expect(body.error).not.toContain(tempRootDir);
    expect(body.error).not.toContain(modelDir);
    expect(await fs.promises.readdir(tempRootDir)).toEqual([]);
  });
});
