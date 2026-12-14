import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { isSameOriginRequest } from './analysisApi';

export const DEFAULT_CARD_MATTE_TIMEOUT_MS = 3 * 60 * 1000; // 3 minutes
export const MAX_MATTE_STDERR_BYTES = 16 * 1024; // 16 KB
const CARD_MATTE_PATH_RE = /^\/api\/card-matte\/(?:(project)\/)?([a-zA-Z0-9_-]{8,64})$/;
const ALLOWED_SOURCE_EXTS = ['.mp4', '.webm'] as const;

export type SpawnLike = (
  command: string,
  args: readonly string[],
  options: { shell: false; windowsHide: boolean },
) => ChildProcess;

export interface CardMatteMiddlewareOptions {
  recordingsDir: string;
  projectMediaDir?: string;
  modelPath: string;
  scriptPath: string;
  getFfmpegPath?: () => string | undefined;
  pythonPath?: string;
  timeoutMs?: number;
  spawnImpl?: SpawnLike;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function safeUnlink(filePath: string): Promise<void> {
  try {
    await fs.promises.unlink(filePath);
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

async function findMatteSourceFile(
  resolvedDir: string,
  recordingId: string,
): Promise<{ filePath: string } | null> {
  for (const ext of ALLOWED_SOURCE_EXTS) {
    const candidate = path.resolve(resolvedDir, `${recordingId}${ext}`);
    if (!candidate.startsWith(resolvedDir + path.sep)) continue;
    try {
      const stat = await fs.promises.stat(candidate);
      if (stat.isFile() && stat.size > 0) {
        return { filePath: candidate };
      }
    } catch {
      // try next extension
    }
  }
  return null;
}

async function isRegularFile(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.promises.stat(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

function mapMatteScriptError(stderrText: string): { status: number; code: string; error: string } {
  const text = stderrText.trim();
  if (text.includes('MODEL_NOT_READY') || text.includes('MODEL_LOAD_FAILED')) {
    return { status: 503, code: 'MODEL_NOT_READY', error: '人物抠像模型未就绪，请检查本机模型文件' };
  }
  if (text.includes('INPUT_NOT_FOUND')) {
    return { status: 404, code: 'RECORDING_NOT_FOUND', error: '未找到对应的录屏源文件' };
  }
  if (text.includes('MISSING_DEPENDENCY')) {
    return { status: 503, code: 'MISSING_DEPENDENCY', error: '本机缺少人物抠像所需 Python 依赖（onnxruntime / numpy）' };
  }
  if (text.includes('FFMPEG_NOT_FOUND')) {
    return { status: 503, code: 'FFMPEG_NOT_FOUND', error: '未找到可用的 ffmpeg 可执行文件' };
  }
  if (text.includes('FFMPEG_PROBE_FAILED') || text.includes('INVALID_VIDEO_DIMENSIONS')) {
    return { status: 422, code: 'INVALID_SOURCE_VIDEO', error: '无法读取源视频画面信息' };
  }
  return { status: 500, code: 'MATTE_PROCESS_FAILED', error: '人物抠像处理失败' };
}

export function createCardMatteMiddleware(options: CardMatteMiddlewareOptions) {
  const resolvedRecordingsDir = path.resolve(options.recordingsDir);
  const resolvedModelPath = path.resolve(options.modelPath);
  const resolvedScriptPath = path.resolve(options.scriptPath);
  const pythonBin = options.pythonPath?.trim() || 'python';
  const timeoutMs = options.timeoutMs ?? DEFAULT_CARD_MATTE_TIMEOUT_MS;
  const spawnImpl: SpawnLike =
    options.spawnImpl ??
    ((cmd, args, opts) => spawn(cmd, [...args], { shell: opts.shell, windowsHide: opts.windowsHide }));

  let isBusy = false;

  return async function cardMatteMiddleware(
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const urlPath = url.pathname;
    if (urlPath !== '/api/card-matte' && !urlPath.startsWith('/api/card-matte/')) {
      next();
      return;
    }

    if (!isSameOriginRequest(req)) {
      sendJson(res, 403, { error: '仅允许同源本机请求', code: 'FORBIDDEN_ORIGIN' });
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }

    const match = CARD_MATTE_PATH_RE.exec(urlPath);
    if (!match) {
      sendJson(res, 400, { error: '无效的录屏 ID', code: 'INVALID_RECORDING_ID' });
      return;
    }
    const projectSource = Boolean(match[1]);
    const recordingId = match[2];
    const start = Number(url.searchParams.get('start'));
    const duration = Number(url.searchParams.get('duration'));
    if (projectSource && (!options.projectMediaDir || !Number.isFinite(start) || start < 0 ||
      !Number.isFinite(duration) || duration < .1 || duration > 30)) {
      sendJson(res, 400, { error: '人物遮罩取样范围无效', code: 'INVALID_RANGE' });
      return;
    }

    if (isBusy) {
      sendJson(res, 409, { error: '人物抠像任务正在进行中，请稍后再试', code: 'MATTE_BUSY' });
      return;
    }

    isBusy = true;
    let tmpPath = '';

    try {
      const [modelReady, scriptReady, sourceFile] = await Promise.all([
        isRegularFile(resolvedModelPath),
        isRegularFile(resolvedScriptPath),
        findMatteSourceFile(projectSource ? path.resolve(options.projectMediaDir!) : resolvedRecordingsDir, recordingId),
      ]);

      if (!modelReady) {
        sendJson(res, 503, { error: '人物抠像模型未就绪，请检查本机模型文件', code: 'MODEL_NOT_READY' });
        return;
      }

      if (!scriptReady) {
        sendJson(res, 500, { error: '人物抠像脚本缺失', code: 'SCRIPT_NOT_FOUND' });
        return;
      }

      if (!sourceFile) {
        sendJson(res, 404, { error: '未找到对应的录屏源文件', code: 'RECORDING_NOT_FOUND' });
        return;
      }

      const outputId = `rec_${crypto.randomBytes(8).toString('hex')}`;
      const finalPath = path.resolve(resolvedRecordingsDir, `${outputId}.webm`);
      tmpPath = path.resolve(
        resolvedRecordingsDir,
        `.tmp-${outputId}-${crypto.randomBytes(4).toString('hex')}.webm`,
      );

      if (
        !finalPath.startsWith(resolvedRecordingsDir + path.sep) ||
        !tmpPath.startsWith(resolvedRecordingsDir + path.sep)
      ) {
        sendJson(res, 500, { error: '存储路径校验失败', code: 'INVALID_STORAGE_PATH' });
        return;
      }

      const ffmpegBin = options.getFfmpegPath?.()?.trim() || 'ffmpeg';
      const args = [
        resolvedScriptPath,
        '--input',
        sourceFile.filePath,
        '--output',
        tmpPath,
        '--model',
        resolvedModelPath,
        '--ffmpeg',
        ffmpegBin,
        ...(projectSource ? ['--start', String(start), '--max-seconds', String(duration)] : []),
      ];

      const outcome = await new Promise<{ status: number; body: unknown } | null>((resolve) => {
        let settled = false;
        let child: ChildProcess | null = null;
        let timeoutTimer: NodeJS.Timeout | null = null;
        let timedOut = false;

        const finish = (response: { status: number; body: unknown } | null) => {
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
          if (child) {
            killProcessTree(child);
          }
          finish(null);
        };

        res.on('close', onClientDisconnect);

        try {
          child = spawnImpl(pythonBin, args, { shell: false, windowsHide: true });
        } catch {
          finish({
            status: 500,
            body: { error: '无法启动人物抠像进程，请检查 Python 配置', code: 'SPAWN_ERROR' },
          });
          return;
        }

        const stderrChunks: Buffer[] = [];
        let stderrBytes = 0;

        timeoutTimer = setTimeout(() => {
          timedOut = true;
          if (child) killProcessTree(child);
        }, timeoutMs);
        timeoutTimer.unref?.();

        child.stderr?.on('data', (chunk: Buffer | string) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (stderrBytes >= MAX_MATTE_STDERR_BYTES) return;
          const remaining = MAX_MATTE_STDERR_BYTES - stderrBytes;
          const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
          stderrBytes += slice.length;
          stderrChunks.push(slice);
        });

        child.on('error', () => {
          finish({
            status: 500,
            body: { error: '人物抠像进程启动失败，请检查 Python 环境', code: 'SPAWN_ERROR' },
          });
        });

        child.on('close', (code) => {
          if (settled || res.writableEnded || res.destroyed) {
            finish(null);
            return;
          }
          if (timedOut) {
            finish({
              status: 504,
              body: { error: '人物抠像处理超时，请稍后重试', code: 'MATTE_TIMEOUT' },
            });
            return;
          }
          if (code !== 0) {
            const stderrText = Buffer.concat(stderrChunks).toString('utf8');
            const mapped = mapMatteScriptError(stderrText);
            finish({ status: mapped.status, body: { error: mapped.error, code: mapped.code } });
            return;
          }
          finish({ status: 200, body: { ok: true } });
        });
      });

      if (!outcome || res.writableEnded || res.destroyed) {
        return;
      }

      if (outcome.status !== 200) {
        sendJson(res, outcome.status, outcome.body);
        return;
      }

      try {
        const tmpStat = await fs.promises.stat(tmpPath);
        if (!tmpStat.isFile() || tmpStat.size === 0) {
          sendJson(res, 500, { error: '人物抠像输出文件无效', code: 'EMPTY_MATTE_OUTPUT' });
          return;
        }
        await fs.promises.rename(tmpPath, finalPath);
        tmpPath = '';
      } catch {
        sendJson(res, 500, { error: '保存人物抠像文件失败', code: 'RENAME_ERROR' });
        return;
      }

      sendJson(res, 200, { url: `/api/recordings/${outputId}` });
    } finally {
      if (tmpPath) {
        await safeUnlink(tmpPath);
      }
      isBusy = false;
    }
  };
}
