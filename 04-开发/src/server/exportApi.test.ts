import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TimelineClip } from '../types';
import { sanitizeProjectForExport } from '../engine/exportClient';
import {
  buildContentDisposition,
  buildFfmpegArgs,
  createExportMiddleware,
  type ExportPipelineContext,
  sanitizeDownloadFileName,
  sanitizeExportErrorMessage,
  subtractVoiceoverIntervals,
} from './exportApi';

interface HttpResponseResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  json<T = unknown>(): T;
}

function sendRequest(
  port: number,
  opts: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: Buffer | string;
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

describe('exportApi helpers', () => {
  it('subtractVoiceoverIntervals 在重叠时优先保留旁白并切分出镜音轨', () => {
    const camClips: TimelineClip[] = [
      { id: 'c1', track: 'camera', start: 0, duration: 10, sourceStart: 1, label: 'cam' },
    ];
    const voiClips: TimelineClip[] = [
      { id: 'v1', track: 'voiceover', start: 3, duration: 4, sourceStart: 0, label: 'voi' },
    ];
    const segs = subtractVoiceoverIntervals(camClips, voiClips);
    expect(segs).toEqual([
      { role: 'camera', start: 0, duration: 3, sourceStart: 1 },
      { role: 'camera', start: 7, duration: 3, sourceStart: 8 },
    ]);
  });

  it('buildFfmpegArgs 在无任何音轨时生成静音流，在人声+音乐时使用 sidechaincompress', () => {
    const silentArgs = buildFfmpegArgs({
      durationSec: 4,
      fps: 24,
      width: 1080,
      height: 1920,
      cameraPath: 'C:/tmp/cam.mp4',
      cameraHasAudio: false,
      musicVolume: 0.2,
      hasMusic: false,
      clips: [{ id: 'c1', track: 'camera', start: 0, duration: 4, label: 'cam' }],
      outputPartialPath: 'C:/tmp/out.mp4.partial',
    });
    const silentFilter = silentArgs[silentArgs.indexOf('-filter_complex') + 1];
    expect(silentFilter).toContain('anullsrc=r=48000:cl=stereo:d=4.000[aout]');
    expect(silentArgs).toContain('libx264');
    expect(silentArgs).toContain('yuv420p');
    expect(silentArgs).toContain('1080x1920');
    expect(silentArgs.slice(-3)).toEqual(['-f', 'mp4', 'C:/tmp/out.mp4.partial']);

    const duckArgs = buildFfmpegArgs({
      durationSec: 6,
      fps: 24,
      width: 1080,
      height: 1920,
      cameraPath: 'C:/tmp/cam.mp4',
      cameraHasAudio: true,
      voiceoverPath: 'C:/tmp/voi.mp3',
      musicPath: 'C:/tmp/bgm.mp3',
      musicVolume: 0.3,
      hasMusic: true,
      clips: [
        { id: 'c1', track: 'camera', start: 0, duration: 6, sourceStart: 0, label: 'cam' },
        { id: 'v1', track: 'voiceover', start: 2, duration: 2, sourceStart: 0, label: 'voi' },
      ],
      outputPartialPath: 'C:/tmp/out.mp4.partial',
    });
    const duckFilter = duckArgs[duckArgs.indexOf('-filter_complex') + 1];
    expect(duckFilter).toContain('sidechaincompress=');
    expect(duckFilter).toContain('volume=0.300');
    expect(duckArgs).toContain('-stream_loop');
  });

  it('mixes timeline effects without carving gaps in camera speech', () => {
    const args = buildFfmpegArgs({
      durationSec: 3, fps: 24, width: 1920, height: 1080, cameraPath: 'camera.mp4', cameraHasAudio: true,
      voiceoverPath: 'audio.wav', hasMusic: false, musicVolume: 0, outputPartialPath: 'output.mp4.partial',
      clips: [
        { id: 'camera', track: 'camera', label: '出镜', start: 0, duration: 3 },
        { id: 'effect', track: 'voiceover', label: '音效', start: 1, duration: .52, audioEffect: true },
      ],
    });
    const filter = args[args.indexOf('-filter_complex') + 1];
    expect(filter).toContain('[1:a]atrim=start=0.000:duration=3.000');
    expect(filter).toContain('adelay=1000|1000');
    expect(filter).toContain('amix=inputs=2');
  });

  it('sanitizeDownloadFileName 防止路径穿越并确保 .mp4 后缀', () => {
    expect(sanitizeDownloadFileName('../../etc/passwd')).toBe('._._etc_passwd.mp4');
    expect(sanitizeDownloadFileName('我的作品')).toBe('我的作品.mp4');
  });

  it('buildContentDisposition 生成安全 ASCII filename 与 RFC 5987 UTF-8 filename*', () => {
    const inlineHeader = buildContentDisposition('inline', '导出测试.mp4');
    expect(inlineHeader).toBe(
      `inline; filename="export.mp4"; filename*=UTF-8''${encodeURIComponent('导出测试.mp4')}`,
    );

    const attachmentHeader = buildContentDisposition('attachment', 'demo_01.mp4');
    expect(attachmentHeader).toBe(
      `attachment; filename="demo_01.mp4"; filename*=UTF-8''demo_01.mp4`,
    );
  });

  it('sanitizeExportErrorMessage 不透传本机私人文件路径', () => {
    const msg = sanitizeExportErrorMessage(
      new Error('spawn C:\\Users\\Admin\\tools\\ffmpeg.exe ENOENT at /Users/admin/proj/out.mp4'),
    );
    expect(msg).not.toContain('C:\\Users\\Admin');
    expect(msg).not.toContain('/Users/admin');
    expect(msg).toContain('[path]');
  });
});

describe('createExportMiddleware', () => {
  const tempDirs: string[] = [];
  const servers: http.Server[] = [];

  afterEach(async () => {
    for (const s of servers) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    servers.length = 0;
    for (const d of tempDirs) {
      await fs.promises.rm(d, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  async function setupServer(
    runExportPipeline?: (ctx: ExportPipelineContext) => Promise<{ fileSize: number }>,
  ) {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'workbench-exp-'));
    tempDirs.push(root);
    const exportDir = path.join(root, 'exports');
    const recordingsDir = path.join(root, 'recordings');
    await fs.promises.mkdir(recordingsDir, { recursive: true });

    const middleware = createExportMiddleware({
      exportDir,
      recordingsDir,
      projectRoot: root,
      getEnv: () => ({
        WORKBENCH_CHROME_PATH: 'C:/chrome.exe',
        WORKBENCH_PLAYWRIGHT_PATH: 'C:/playwright',
        WORKBENCH_FFMPEG_PATH: 'C:/ffmpeg.exe',
      }),
      runExportPipeline:
        runExportPipeline ??
        (async (ctx) => {
          ctx.onProgress({ status: 'rendering', progress: 0.5, currentFrame: 12, totalFrames: 24 });
          const fakeMp4 = Buffer.from('FAKE_MP4_DATA_1234567890');
          await fs.promises.writeFile(ctx.outputPartialPath, fakeMp4);
          await fs.promises.rename(ctx.outputPartialPath, ctx.outputFinalPath);
          return { fileSize: fakeMp4.length };
        }),
    });

    const server = http.createServer((req, res) => {
      void middleware(req, res, () => {
        res.statusCode = 404;
        res.end('passthrough');
      });
    });
    servers.push(server);

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as AddressInfo).port;
    return { port, exportDir, recordingsDir };
  }

  function makeValidPayload() {
    return {
      project: sanitizeProjectForExport({
        name: '导出测试',
        assets: [
          {
            id: 'cam_1',
            role: 'camera',
            name: 'cam.mp4',
            fileName: 'cam.mp4',
            fileSize: 10,
            mimeType: 'video/mp4',
            lastModified: 1,
            duration: 5,
            waveform: [],
            relinkStatus: 'ready',
          },
        ],
        screenRecordings: [],
        clips: [
          {
            id: 'c1',
            track: 'camera',
            start: 0,
            duration: 2,
            sourceStart: 0,
            label: '开场',
            assetId: 'cam_1',
          },
        ],
        plan: null,
        messages: [],
        preApplyClips: null,
      }),
      musicVolume: 0.25,
      hasMusic: false,
    };
  }

  it('非导出路由透传给 next，且拒绝跨源请求', async () => {
    const { port } = await setupServer();
    const otherRes = await sendRequest(port, { method: 'GET', path: '/api/health' });
    expect(otherRes.status).toBe(404);
    expect(otherRes.body.toString()).toBe('passthrough');

    const badOriginRes = await sendRequest(port, {
      method: 'POST',
      path: '/api/export/jobs',
      headers: { origin: 'https://evil.example.com', 'content-type': 'application/json' },
      body: JSON.stringify(makeValidPayload()),
    });
    expect(badOriginRes.status).toBe(403);
  });

  it('完成创建任务 -> 上传媒体 -> Range 读取 -> 启动串行导出 -> 查询状态 -> 下载 MP4', async () => {
    const { port, exportDir } = await setupServer();
    const createRes = await sendRequest(port, {
      method: 'POST',
      path: '/api/export/jobs',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(makeValidPayload()),
    });
    expect(createRes.status).toBe(201);
    const { jobId } = createRes.json<{ jobId: string }>();
    expect(jobId).toMatch(/^exp_[a-f0-9]{16}$/);

    // 未上传 camera 媒体前不允许 start
    const prematureStart = await sendRequest(port, {
      method: 'POST',
      path: `/api/export/jobs/${jobId}/start`,
    });
    expect(prematureStart.status).toBe(400);

    // PUT 上传 camera 媒体
    const camPayload = Buffer.from('0123456789ABCDEF');
    const putRes = await sendRequest(port, {
      method: 'PUT',
      path: `/api/export/jobs/${jobId}/media/camera`,
      headers: { 'content-type': 'video/mp4' },
      body: camPayload,
    });
    expect(putRes.status).toBe(200);

    // 验证 /state 和 /media/camera Range 请求
    const stateRes = await sendRequest(port, {
      method: 'GET',
      path: `/api/export/jobs/${jobId}/state`,
    });
    expect(stateRes.status).toBe(200);
    const stateJson = stateRes.json<{ project: { assets: Array<{ objectUrl?: string }> } }>();
    expect(stateJson.project.assets[0].objectUrl).toBe(`/api/export/jobs/${jobId}/media/camera`);

    const rangeRes = await sendRequest(port, {
      method: 'GET',
      path: `/api/export/jobs/${jobId}/media/camera`,
      headers: { range: 'bytes=0-3' },
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.body.toString()).toBe('0123');

    // 启动导出
    const startRes = await sendRequest(port, {
      method: 'POST',
      path: `/api/export/jobs/${jobId}/start`,
    });
    expect(startRes.status).toBe(202);

    // 轮询直到完成
    let statusJson: { status: string; downloadUrl?: string } = { status: 'queued' };
    for (let i = 0; i < 30; i++) {
      const poll = await sendRequest(port, { method: 'GET', path: `/api/export/jobs/${jobId}` });
      statusJson = poll.json();
      if (statusJson.status === 'completed' || statusJson.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(statusJson.status).toBe('completed');
    expect(statusJson.downloadUrl).toBe(`/api/export/jobs/${jobId}/file`);

    const fileRes = await sendRequest(port, {
      method: 'GET',
      path: `/api/export/jobs/${jobId}/file`,
    });
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers['content-type']).toBe('video/mp4');
    expect(fileRes.headers['content-disposition']).toContain('inline; filename="export.mp4"');
    expect(fileRes.headers['content-disposition']).toContain("filename*=UTF-8''");
    expect(fileRes.body.toString()).toBe('FAKE_MP4_DATA_1234567890');

    const downloadRes = await sendRequest(port, {
      method: 'GET',
      path: `/api/export/jobs/${jobId}/file?download=1`,
    });
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers['content-disposition']).toContain('attachment; filename="export.mp4"');

    const fileRangeRes = await sendRequest(port, {
      method: 'GET',
      path: `/api/export/jobs/${jobId}/file`,
      headers: { range: 'bytes=0-3' },
    });
    expect(fileRangeRes.status).toBe(206);
    expect(fileRangeRes.body.toString()).toBe('FAKE');

    expect(fs.existsSync(path.join(exportDir, jobId, 'media'))).toBe(false);
    expect(fs.existsSync(path.join(exportDir, jobId, 'output.mp4'))).toBe(true);
  });

  it('支持取消正在执行的任务并清理 .partial 临时文件', async () => {
    let observedJobDir = '';
    const { port } = await setupServer(async (ctx) => {
      observedJobDir = ctx.jobDir;
      await fs.promises.writeFile(ctx.outputPartialPath, 'PARTIAL');
      await new Promise<void>((resolve) => {
        if (ctx.signal.aborted) {
          resolve();
          return;
        }
        ctx.signal.addEventListener('abort', () => resolve(), { once: true });
      });
      throw new Error('aborted');
    });

    const createRes = await sendRequest(port, {
      method: 'POST',
      path: '/api/export/jobs',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(makeValidPayload()),
    });
    const { jobId } = createRes.json<{ jobId: string }>();

    await sendRequest(port, {
      method: 'PUT',
      path: `/api/export/jobs/${jobId}/media/camera`,
      headers: { 'content-type': 'video/mp4' },
      body: Buffer.from('DATA'),
    });
    await sendRequest(port, { method: 'POST', path: `/api/export/jobs/${jobId}/start` });
    await vi.waitFor(
      () => {
        expect(observedJobDir).not.toBe('');
        expect(fs.existsSync(path.join(observedJobDir, 'output.mp4.partial'))).toBe(true);
      },
      { timeout: 2000, interval: 15 },
    );

    const cancelRes = await sendRequest(port, {
      method: 'POST',
      path: `/api/export/jobs/${jobId}/cancel`,
    });
    expect(cancelRes.status).toBe(200);

    await vi.waitFor(
      () => {
        expect(fs.existsSync(path.join(observedJobDir, 'output.mp4.partial'))).toBe(false);
        expect(fs.existsSync(path.join(observedJobDir, 'media'))).toBe(false);
      },
      { timeout: 2000, interval: 15 },
    );
  });

  it('导出失败时清洗错误消息中的本机私人路径', async () => {
    const { port, exportDir } = await setupServer(async () => {
      throw new Error('FFmpeg failed at C:\\Users\\Secret\\Desktop\\clip.mp4');
    });

    const createRes = await sendRequest(port, {
      method: 'POST',
      path: '/api/export/jobs',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(makeValidPayload()),
    });
    const { jobId } = createRes.json<{ jobId: string }>();

    await sendRequest(port, {
      method: 'PUT',
      path: `/api/export/jobs/${jobId}/media/camera`,
      headers: { 'content-type': 'video/mp4' },
      body: Buffer.from('DATA'),
    });
    await sendRequest(port, { method: 'POST', path: `/api/export/jobs/${jobId}/start` });

    let statusJson: { status: string; error?: string } = { status: 'queued' };
    for (let i = 0; i < 30; i++) {
      const poll = await sendRequest(port, { method: 'GET', path: `/api/export/jobs/${jobId}` });
      statusJson = poll.json();
      if (statusJson.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 20));
    }

    expect(statusJson.status).toBe('failed');
    expect(statusJson.error).not.toContain('C:\\Users\\Secret');
    expect(statusJson.error).toContain('[path]');
    expect(fs.existsSync(path.join(exportDir, jobId, 'media'))).toBe(false);
  });
});
