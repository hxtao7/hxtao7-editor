import { readCaptionWords, type CaptionWord } from '../engine/captionTiming';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { isSameOriginRequest } from './analysisApi';

export const MAX_TRANSCRIPTION_BYTES = 512 * 1024 * 1024; // 512 MB
export const MAX_STDOUT_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_STDERR_BYTES = 16 * 1024; // 16 KB
export const DEFAULT_TRANSCRIPTION_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes

const ALLOWED_MEDIA_MIME_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-matroska': '.mkv',
  'video/ogg': '.ogv',
  'video/x-msvideo': '.avi',
  'video/mpeg': '.mpeg',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/wav': '.wav',
  'audio/wave': '.wav',
  'audio/x-wav': '.wav',
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'audio/flac': '.flac',
  'audio/aac': '.aac',
  'audio/x-aac': '.aac',
};

export interface TranscriptionSegment {
  words?: CaptionWord[];
  start: number;
  end: number;
  text: string;
}

export interface TranscriptionResult {
  language: string;
  duration: number;
  text: string;
  formattedTranscript: string;
  segments: TranscriptionSegment[];
}

export interface TranscriptionConfig {
  pythonBin: string;
  modelDir: string;
}

export type SpawnLike = (
  command: string,
  args: readonly string[],
  options: { shell: false; windowsHide: boolean },
) => ChildProcess;

export interface TranscriptionMiddlewareOptions {
  scriptPath: string;
  defaultModelDir: string;
  tempRootDir: string;
  getEnv?: () => Record<string, string | undefined>;
  maxBytes?: number;
  maxStdoutBytes?: number;
  timeoutMs?: number;
  maxConcurrent?: number;
  spawnImpl?: SpawnLike;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function parseBaseMime(contentTypeHeader: string | string[] | undefined): string {
  const raw = Array.isArray(contentTypeHeader) ? contentTypeHeader[0] : contentTypeHeader;
  return String(raw ?? '').split(';')[0].trim().toLowerCase();
}

export function readTranscriptionConfig(
  env: Record<string, string | undefined>,
  defaultModelDir: string,
): TranscriptionConfig {
  const pythonBin = (env.WORKBENCH_TRANSCRIBE_PYTHON ?? '').trim() || 'python';
  const modelDir = (env.WORKBENCH_TRANSCRIBE_MODEL ?? '').trim() || defaultModelDir;
  return { pythonBin, modelDir: path.resolve(modelDir) };
}

export async function isLocalModelReady(modelDir: string): Promise<boolean> {
  try {
    const dirStat = await fs.promises.stat(modelDir);
    if (!dirStat.isDirectory()) return false;
    const binStat = await fs.promises.stat(path.join(modelDir, 'model.bin'));
    return binStat.isFile();
  } catch {
    return false;
  }
}

export function formatTranscriptTimestamp(seconds: number): string {
  const s = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalTenths = Math.round(s * 10);
  const tenths = totalTenths % 10;
  const totalSec = Math.floor(totalTenths / 10);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hr = Math.floor(totalMin / 60);

  if (hr > 0) {
    return `${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${tenths}`;
  }
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${tenths}`;
}

export function formatTimestampedTranscript(segments: TranscriptionSegment[]): string {
  return segments
    .filter((seg) => seg.text.trim().length > 0)
    .map((seg) => `[${formatTranscriptTimestamp(seg.start)}–${formatTranscriptTimestamp(seg.end)}] ${seg.text.trim()}`)
    .join('\n');
}

export function validateTranscriptionOutput(
  rawStdout: string,
): { ok: true; result: TranscriptionResult } | { ok: false; error: string; code: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawStdout);
  } catch {
    return { ok: false, error: '转写脚本输出不是合法 JSON', code: 'INVALID_TRANSCRIPTION_JSON' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '转写脚本输出结构无效', code: 'INVALID_TRANSCRIPTION_OUTPUT' };
  }

  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.segments)) {
    return { ok: false, error: '转写结果缺少 segments 数组', code: 'INVALID_TRANSCRIPTION_OUTPUT' };
  }

  const segments: TranscriptionSegment[] = [];
  for (const item of obj.segments) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: '转写片段格式无效', code: 'INVALID_TRANSCRIPTION_SEGMENT' };
    }
    const seg = item as Record<string, unknown>;
    if (
      typeof seg.start !== 'number' ||
      !Number.isFinite(seg.start) ||
      seg.start < 0 ||
      typeof seg.end !== 'number' ||
      !Number.isFinite(seg.end) ||
      seg.end < seg.start ||
      typeof seg.text !== 'string'
    ) {
      return { ok: false, error: '转写片段时间戳或文本无效', code: 'INVALID_TRANSCRIPTION_SEGMENT' };
    }
    const text = seg.text.trim();
    if (!text) continue;
    const words = readCaptionWords(seg.words);
    segments.push({
      ...(words.length ? { words } : {}),
      start: Math.round(seg.start * 100) / 100,
      end: Math.round(seg.end * 100) / 100,
      text,
    });
  }

  const language = typeof obj.language === 'string' ? obj.language.trim() : '';
  const duration =
    typeof obj.duration === 'number' && Number.isFinite(obj.duration) && obj.duration >= 0
      ? Math.round(obj.duration * 100) / 100
      : 0;
  const text =
    typeof obj.text === 'string' && obj.text.trim()
      ? obj.text.trim()
      : segments.map((s) => s.text).join('\n');

  return {
    ok: true,
    result: {
      language,
      duration,
      text,
      formattedTranscript: formatTimestampedTranscript(segments),
      segments,
    },
  };
}

function mapScriptError(stderrText: string): { status: number; code: string; error: string } {
  const code = stderrText.trim().split(/[\r\n:]/)[0] ?? '';
  switch (code) {
    case 'MODEL_NOT_READY':
      return {
        status: 503,
        code: 'MODEL_NOT_READY',
        error: '本机转写模型未就绪，请检查本地模型目录（不影响素材导入）',
      };
    case 'NO_AUDIO_STREAM':
      return {
        status: 422,
        code: 'NO_AUDIO_STREAM',
        error: '该媒体文件未检测到可用音轨，无法自动转写',
      };
    case 'AUDIO_DECODE_FAILED':
      return {
        status: 422,
        code: 'AUDIO_DECODE_FAILED',
        error: '无法解码该媒体文件的音轨，请手动填写文稿或更换文件',
      };
    default:
      return {
        status: 500,
        code: 'TRANSCRIPTION_FAILED',
        error: '本机自动转写失败，请稍后重试或手动填写文稿',
      };
  }
}

async function safeRemoveDir(dirPath: string): Promise<void> {
  if (!dirPath) return;
  try {
    await fs.promises.rm(dirPath, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    });
  } catch {
    // ignore cleanup errors
  }
}

function killProcessTree(child: ChildProcess): void {
  try {
    child.kill('SIGTERM');
  } catch {
    return;
  }
  const forceTimer = setTimeout(() => {
    try {
      if (!child.killed && child.exitCode === null) {
        child.kill('SIGKILL');
      }
    } catch {
      // ignore
    }
  }, 500);
  forceTimer.unref?.();
}

export function createTranscriptionMiddleware(options: TranscriptionMiddlewareOptions) {
  const getEnv = options.getEnv ?? (() => process.env);
  const maxBytes = options.maxBytes ?? MAX_TRANSCRIPTION_BYTES;
  const maxStdoutBytes = options.maxStdoutBytes ?? MAX_STDOUT_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TRANSCRIPTION_TIMEOUT_MS;
  const maxConcurrent = Math.max(1, options.maxConcurrent ?? 1);
  const spawnImpl: SpawnLike =
    options.spawnImpl ??
    ((cmd, args, opts) => spawn(cmd, [...args], { shell: opts.shell, windowsHide: opts.windowsHide }));
  const resolvedScriptPath = path.resolve(options.scriptPath);
  const resolvedDefaultModelDir = path.resolve(options.defaultModelDir);
  const resolvedTempRoot = path.resolve(options.tempRootDir);

  let activeCount = 0;
  const waitQueue: Array<{
    run: () => void;
    cancel: () => void;
  }> = [];

  const pumpQueue = () => {
    while (activeCount < maxConcurrent && waitQueue.length > 0) {
      const nextTask = waitQueue.shift()!;
      activeCount += 1;
      nextTask.run();
    }
  };

  return async function transcriptionMiddleware(
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): Promise<void> {
    const urlPath = (req.url ?? '').split('?')[0];
    if (urlPath !== '/api/transcription' && urlPath !== '/api/transcription/status') {
      next();
      return;
    }

    if (!isSameOriginRequest(req)) {
      sendJson(res, 403, { error: '仅允许同源本机请求', code: 'FORBIDDEN_ORIGIN' });
      return;
    }

    const config = readTranscriptionConfig(getEnv(), resolvedDefaultModelDir);

    if (urlPath === '/api/transcription/status') {
      if (req.method !== 'GET') {
        sendJson(res, 405, { error: 'Method Not Allowed' });
        return;
      }
      const ready = await isLocalModelReady(config.modelDir);
      sendJson(
        res,
        200,
        ready
          ? { ready: true }
          : { ready: false, error: '本机转写模型未就绪，请检查本地模型目录（不影响素材导入）' },
      );
      return;
    }

    // POST /api/transcription
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }

    const baseMime = parseBaseMime(req.headers['content-type']);
    const ext = ALLOWED_MEDIA_MIME_EXT[baseMime];
    if (!ext) {
      sendJson(res, 415, {
        error: '不支持的音视频格式，无法进行本机转写',
        code: 'UNSUPPORTED_MEDIA_TYPE',
      });
      return;
    }

    const contentLength = Number(req.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      sendJson(res, 413, { error: '媒体文件超过 512MB 转写上限', code: 'PAYLOAD_TOO_LARGE' });
      return;
    }
    if (Number.isFinite(contentLength) && contentLength === 0) {
      sendJson(res, 400, { error: '上传的媒体内容为空', code: 'EMPTY_BODY' });
      return;
    }

    const modelReady = await isLocalModelReady(config.modelDir);
    if (!modelReady) {
      sendJson(res, 503, {
        error: '本机转写模型未就绪，请检查本地模型目录（不影响素材导入）',
        code: 'MODEL_NOT_READY',
      });
      return;
    }

    let jobDir = '';
    try {
      await fs.promises.mkdir(resolvedTempRoot, { recursive: true });
      jobDir = await fs.promises.mkdtemp(path.join(resolvedTempRoot, 'job-'));
    } catch {
      sendJson(res, 500, { error: '无法创建转写临时工作目录', code: 'TEMP_DIR_ERROR' });
      return;
    }

    const inputPath = path.join(jobDir, `input${ext}`);
    if (!inputPath.startsWith(jobDir + path.sep)) {
      await safeRemoveDir(jobDir);
      sendJson(res, 500, { error: '临时文件路径校验失败', code: 'INVALID_TEMP_PATH' });
      return;
    }

    type UploadOutcome =
      | { ok: true }
      | { ok: false; error?: { status: number; error: string; code: string } };

    let clientAborted = false;
    const uploadOutcome = await new Promise<UploadOutcome>((resolve) => {
      const ws = fs.createWriteStream(inputPath);
      let totalBytes = 0;
      let settled = false;
      let completed = false;
      let wsFinished = false;
      let wsClosed = false;

      const finishWithError = (status: number, error: string, code: string) => {
        if (settled) return;
        settled = true;
        const done = () => resolve({ ok: false, error: { status, error, code } });
        if (wsClosed || ws.closed) {
          done();
          return;
        }
        const closeTimer = setTimeout(done, 1000);
        closeTimer.unref?.();
        ws.once('close', () => {
          clearTimeout(closeTimer);
          done();
        });
        ws.destroy();
      };

      ws.on('finish', () => {
        wsFinished = true;
      });

      ws.on('close', () => {
        wsClosed = true;
        if (settled || !wsFinished) return;
        settled = true;
        resolve({ ok: true });
      });

      ws.on('error', () => {
        finishWithError(500, '写入临时媒体文件失败', 'WRITE_ERROR');
      });

      req.on('data', (chunk: Buffer | string) => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > maxBytes) {
          req.pause();
          finishWithError(413, '媒体文件超过 512MB 转写上限', 'PAYLOAD_TOO_LARGE');
          return;
        }
        if (!ws.write(buf)) {
          req.pause();
          ws.once('drain', () => {
            if (!settled) req.resume();
          });
        }
      });

      req.on('end', () => {
        if (settled) return;
        completed = true;
        if (totalBytes === 0) {
          finishWithError(400, '上传的媒体内容为空', 'EMPTY_BODY');
          return;
        }
        ws.end();
      });

      req.on('error', () => {
        finishWithError(400, '媒体上传中断或读取失败', 'UPLOAD_ERROR');
      });

      req.on('close', () => {
        if (!completed && !settled) {
          clientAborted = true;
          finishWithError(499, '客户端取消转写请求', 'CLIENT_CLOSED');
        }
      });
    });

    if (!uploadOutcome.ok || clientAborted) {
      await safeRemoveDir(jobDir);
      if (!uploadOutcome.ok && uploadOutcome.error && !clientAborted && !res.writableEnded && !res.destroyed) {
        if (uploadOutcome.error.status === 413) res.setHeader('Connection', 'close');
        sendJson(res, uploadOutcome.error.status, {
          error: uploadOutcome.error.error,
          code: uploadOutcome.error.code,
        });
      }
      return;
    }

    type PendingResponse = { status: number; body: unknown } | null;
    let pendingResponse: PendingResponse = null;
    try {
      pendingResponse = await new Promise<PendingResponse>((resolve) => {
        let settled = false;
        let activeChild: ChildProcess | null = null;
        let timeoutTimer: NodeJS.Timeout | null = null;
        let queueItem: { run: () => void; cancel: () => void } | null = null;

        const finish = (response: PendingResponse = null) => {
          if (settled) return;
          settled = true;
          if (timeoutTimer) {
            clearTimeout(timeoutTimer);
            timeoutTimer = null;
          }
          res.off('close', onClientDisconnect);
          resolve(response);
        };

        const onClientDisconnect = () => {
          if (settled || res.writableEnded) return;
          if (queueItem) {
            const idx = waitQueue.indexOf(queueItem);
            if (idx >= 0) {
              waitQueue.splice(idx, 1);
              queueItem.cancel();
              return;
            }
          }
          if (activeChild) {
            killProcessTree(activeChild);
          }
          finish();
        };

        res.on('close', onClientDisconnect);

        const startChild = () => {
          if (settled || res.destroyed) {
            activeCount = Math.max(0, activeCount - 1);
            pumpQueue();
            finish();
            return;
          }

          let child: ChildProcess;
          try {
            child = spawnImpl(
              config.pythonBin,
              [resolvedScriptPath, '--input', inputPath, '--model', config.modelDir],
              { shell: false, windowsHide: true },
            );
          } catch {
            activeCount = Math.max(0, activeCount - 1);
            pumpQueue();
            if (!res.writableEnded && !res.destroyed) {
              finish({ status: 500, body: { error: '无法启动本机转写进程，请检查 Python 配置', code: 'SPAWN_ERROR' } });
            } else {
              finish();
            }
            return;
          }

          activeChild = child;
          const stdoutChunks: Buffer[] = [];
          const stderrChunks: Buffer[] = [];
          let stdoutBytes = 0;
          let stderrBytes = 0;
          let stdoutOverflow = false;
          let timedOut = false;

          timeoutTimer = setTimeout(() => {
            timedOut = true;
            killProcessTree(child);
          }, timeoutMs);
          timeoutTimer.unref?.();

          child.stdout?.on('data', (chunk: Buffer | string) => {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            stdoutBytes += buf.length;
            if (stdoutBytes > maxStdoutBytes) {
              stdoutOverflow = true;
              killProcessTree(child);
              return;
            }
            stdoutChunks.push(buf);
          });

          child.stderr?.on('data', (chunk: Buffer | string) => {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            if (stderrBytes >= MAX_STDERR_BYTES) return;
            const remaining = MAX_STDERR_BYTES - stderrBytes;
            const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
            stderrBytes += slice.length;
            stderrChunks.push(slice);
          });

          child.on('error', () => {
            activeCount = Math.max(0, activeCount - 1);
            pumpQueue();
            if (!settled && !res.writableEnded && !res.destroyed) {
              finish({ status: 500, body: { error: '本机转写进程启动失败，请检查 Python 环境', code: 'SPAWN_ERROR' } });
            } else {
              finish();
            }
          });

          child.on('close', (code) => {
            activeCount = Math.max(0, activeCount - 1);
            pumpQueue();

            if (settled || res.writableEnded || res.destroyed) {
              finish();
              return;
            }

            if (timedOut) {
              finish({ status: 504, body: { error: '本机转写超时，请稍后重试', code: 'TRANSCRIPTION_TIMEOUT' } });
              return;
            }

            if (stdoutOverflow) {
              finish({ status: 502, body: { error: '转写输出超出大小限制', code: 'STDOUT_TOO_LARGE' } });
              return;
            }

            if (code !== 0) {
              const stderrText = Buffer.concat(stderrChunks).toString('utf8');
              const mapped = mapScriptError(stderrText);
              finish({ status: mapped.status, body: { error: mapped.error, code: mapped.code } });
              return;
            }

            const stdoutText = Buffer.concat(stdoutChunks).toString('utf8');
            const validated = validateTranscriptionOutput(stdoutText);
            if (!validated.ok) {
              finish({ status: 502, body: { error: validated.error, code: validated.code } });
              return;
            }

            finish({ status: 200, body: validated.result });
          });
        };

        if (activeCount < maxConcurrent) {
          activeCount += 1;
          startChild();
        } else {
          queueItem = {
            run: () => {
              queueItem = null;
              startChild();
            },
            cancel: () => {
              queueItem = null;
              finish();
            },
          };
          waitQueue.push(queueItem);
        }
      });
    } finally {
      await safeRemoveDir(jobDir);
    }

    if (pendingResponse && !res.writableEnded && !res.destroyed) {
      sendJson(res, pendingResponse.status, pendingResponse.body);
    }
  };
}
