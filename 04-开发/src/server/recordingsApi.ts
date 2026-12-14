import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { isSameOriginRequest } from './analysisApi';

export const MAX_RECORDING_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_PROJECT_MEDIA_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1 GB
const DEFAULT_BASE_PATH = '/api/recordings';
const SAFE_BASE_PATH_RE = /^\/api\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SAFE_EXT_RE = /^\.[a-z0-9]{1,10}$/;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

export const ALLOWED_VIDEO_MIME_EXT: Record<string, string> = {
  'video/webm': '.webm',
  'video/mp4': '.mp4',
  'video/x-matroska': '.mkv',
  'video/quicktime': '.mov',
  'video/ogg': '.ogv',
};

export const PROJECT_MEDIA_MIME_EXT: Record<string, string> = {
  ...ALLOWED_VIDEO_MIME_EXT,
  'video/x-msvideo': '.avi',
  'video/mpeg': '.mpeg',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/wav': '.wav',
  'audio/wave': '.wav',
  'audio/x-wav': '.wav',
  'audio/webm': '.weba',
  'audio/ogg': '.ogg',
  'audio/flac': '.flac',
  'audio/aac': '.aac',
  'audio/x-aac': '.aac',
};

export interface RecordingsMiddlewareOptions {
  recordingsDir: string;
  basePath?: string;
  mimeExtensions?: Record<string, string>;
  maxBytes?: number;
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

function normalizeBasePath(rawBasePath: string | undefined): string {
  const basePath = (rawBasePath ?? DEFAULT_BASE_PATH).trim();
  if (!SAFE_BASE_PATH_RE.test(basePath)) {
    throw new Error(`Invalid recordings middleware basePath: ${basePath}`);
  }
  return basePath;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildMimeMaps(rawMimeExtensions: Record<string, string> | undefined): {
  mimeToExt: Record<string, string>;
  extToMime: Record<string, string>;
} {
  const source = rawMimeExtensions ?? ALLOWED_VIDEO_MIME_EXT;
  const entries = Object.entries(source);
  if (entries.length === 0) {
    throw new Error('recordings middleware mimeExtensions must not be empty');
  }

  const mimeToExt: Record<string, string> = {};
  const extToMime: Record<string, string> = {};

  for (const [rawMime, rawExt] of entries) {
    const mime = rawMime.trim().toLowerCase();
    const ext = rawExt.trim().toLowerCase();
    if (!/^(?:video|audio)\/[a-z0-9.+-]+$/.test(mime)) {
      throw new Error(`Disallowed or invalid MIME type in mimeExtensions: ${rawMime}`);
    }
    if (!SAFE_EXT_RE.test(ext)) {
      throw new Error(`Invalid file extension in mimeExtensions: ${rawExt}`);
    }
    const existingMime = extToMime[ext];
    if (existingMime && existingMime.split('/')[0] !== mime.split('/')[0]) {
      throw new Error(`Conflicting media family for extension ${ext}: ${existingMime} vs ${mime}`);
    }
    mimeToExt[mime] = ext;
    if (!existingMime) {
      extToMime[ext] = mime;
    }
  }

  return { mimeToExt, extToMime };
}

async function findRecordingFile(
  resolvedDir: string,
  id: string,
  extToMime: Record<string, string>,
): Promise<{ filePath: string; mimeType: string; size: number } | null> {
  if (!SAFE_ID_RE.test(id)) return null;
  for (const ext of Object.keys(extToMime)) {
    const candidate = path.resolve(resolvedDir, `${id}${ext}`);
    if (!candidate.startsWith(resolvedDir + path.sep)) continue;
    try {
      const stat = await fs.promises.stat(candidate);
      if (stat.isFile()) {
        return {
          filePath: candidate,
          mimeType: extToMime[ext],
          size: stat.size,
        };
      }
    } catch {
      // 文件不存在，继续检查下一个扩展名
    }
  }
  return null;
}

function parseByteRange(
  rangeHeader: string,
  fileSize: number,
): { ok: true; start: number; end: number } | { ok: false } {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match || fileSize <= 0) return { ok: false };
  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return { ok: false };

  let start: number;
  let end: number;

  if (!startStr) {
    // bytes=-suffix
    const suffix = Number(endStr);
    if (!Number.isFinite(suffix) || suffix <= 0) return { ok: false };
    start = Math.max(0, fileSize - suffix);
    end = fileSize - 1;
  } else {
    start = Number(startStr);
    end = endStr ? Math.min(Number(endStr), fileSize - 1) : fileSize - 1;
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || start > end) {
    return { ok: false };
  }
  return { ok: true, start, end };
}

async function safeUnlink(filePath: string): Promise<void> {
  try {
    await fs.promises.unlink(filePath);
  } catch {
    // ignore
  }
}

export function createRecordingsMiddleware(options: RecordingsMiddlewareOptions) {
  const resolvedDir = path.resolve(options.recordingsDir);
  const basePath = normalizeBasePath(options.basePath);
  const basePathPrefix = `${basePath}/`;
  const idPathRe = new RegExp(`^${escapeRegExp(basePath)}\\/([a-zA-Z0-9_-]{8,64})$`);
  const { mimeToExt, extToMime } = buildMimeMaps(options.mimeExtensions);
  const maxBytes = options.maxBytes ?? MAX_RECORDING_UPLOAD_BYTES;
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new Error(`Invalid recordings middleware maxBytes: ${options.maxBytes}`);
  }

  return async function recordingsMiddleware(
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): Promise<void> {
    const urlPath = (req.url ?? '').split('?')[0];
    if (urlPath !== basePath && !urlPath.startsWith(basePathPrefix)) {
      next();
      return;
    }

    if (!isSameOriginRequest(req)) {
      sendJson(res, 403, { error: '仅允许同源本机请求', code: 'FORBIDDEN_ORIGIN' });
      return;
    }

    // POST <basePath>：上传并持久写入媒体文件
    if (urlPath === basePath) {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Method Not Allowed' });
        return;
      }

      const baseMime = parseBaseMime(req.headers['content-type']);
      const ext = mimeToExt[baseMime];
      if (!ext) {
        sendJson(res, 415, {
          error: '不支持的媒体格式上传',
          code: 'UNSUPPORTED_MEDIA_TYPE',
        });
        return;
      }

      const contentLength = Number(req.headers['content-length']);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        sendJson(res, 413, { error: '媒体文件超过体积上限', code: 'PAYLOAD_TOO_LARGE' });
        return;
      }
      if (Number.isFinite(contentLength) && contentLength === 0) {
        sendJson(res, 400, { error: '媒体内容为空', code: 'EMPTY_BODY' });
        return;
      }

      try {
        await fs.promises.mkdir(resolvedDir, { recursive: true });
      } catch {
        sendJson(res, 500, { error: '无法创建媒体存储目录', code: 'STORAGE_DIR_ERROR' });
        return;
      }

      if (req.destroyed || req.errored) {
        return;
      }

      const id = `rec_${crypto.randomBytes(8).toString('hex')}`;
      const tmpPath = path.resolve(resolvedDir, `.tmp-${id}-${crypto.randomBytes(4).toString('hex')}`);
      const finalPath = path.resolve(resolvedDir, `${id}${ext}`);
      if (!tmpPath.startsWith(resolvedDir + path.sep) || !finalPath.startsWith(resolvedDir + path.sep)) {
        sendJson(res, 500, { error: '存储路径校验失败', code: 'INVALID_STORAGE_PATH' });
        return;
      }

      await new Promise<void>((resolve) => {
        const ws = fs.createWriteStream(tmpPath);
        let totalBytes = 0;
        let settled = false;
        let completed = false;
        let wsFinished = false;
        let wsClosed = false;

        const closeWriteStream = (): Promise<void> =>
          new Promise((done) => {
            if (wsClosed || ws.closed) {
              done();
              return;
            }
            ws.once('close', () => done());
            ws.destroy();
          });

        const fail = async (status: number, error: string, code: string) => {
          if (settled) return;
          settled = true;
          await closeWriteStream();
          await safeUnlink(tmpPath);
          if (!res.writableEnded && !res.destroyed) {
            if (status === 413) {
              res.setHeader('Connection', 'close');
            }
            sendJson(res, status, { error, code });
          }
          resolve();
        };

        ws.on('finish', () => {
          wsFinished = true;
        });

        ws.on('close', async () => {
          wsClosed = true;
          if (settled || !wsFinished) return;
          settled = true;
          try {
            await fs.promises.rename(tmpPath, finalPath);
            sendJson(res, 201, {
              id,
              fileName: `${id}${ext}`,
              mimeType: baseMime,
              fileSize: totalBytes,
              url: `${basePath}/${id}`,
            });
          } catch {
            await safeUnlink(tmpPath);
            if (!res.writableEnded && !res.destroyed) {
              sendJson(res, 500, { error: '保存媒体文件失败', code: 'RENAME_ERROR' });
            }
          }
          resolve();
        });

        ws.on('error', () => {
          void fail(500, '写入媒体文件失败', 'WRITE_ERROR');
        });

        req.on('data', (chunk: Buffer | string) => {
          if (settled) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += buf.length;
          if (totalBytes > maxBytes) {
            req.pause();
            void fail(413, '媒体文件超过体积上限', 'PAYLOAD_TOO_LARGE');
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
            void fail(400, '媒体内容为空', 'EMPTY_BODY');
            return;
          }
          ws.end();
        });

        req.on('error', () => {
          void fail(400, '上传中断或读取请求失败', 'UPLOAD_ERROR');
        });

        req.on('close', () => {
          if (!completed && !settled) {
            void fail(499, '客户端提前关闭连接，已清理未完成文件', 'CLIENT_CLOSED');
          }
        });
      });
      return;
    }

    // GET / HEAD <basePath>/:id
    const match = idPathRe.exec(urlPath);
    if (!match) {
      sendJson(res, 404, { error: '无效的媒体 ID', code: 'INVALID_RECORDING_ID' });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }

    const found = await findRecordingFile(resolvedDir, match[1], extToMime);
    if (!found) {
      sendJson(res, 404, { error: '未找到对应的媒体文件', code: 'NOT_FOUND' });
      return;
    }

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', found.mimeType);
    res.setHeader('Cache-Control', 'no-store');

    const rangeHeader = req.headers.range;
    if (typeof rangeHeader === 'string' && rangeHeader.trim()) {
      const parsed = parseByteRange(rangeHeader, found.size);
      if (!parsed.ok) {
        res.statusCode = 416;
        res.setHeader('Content-Range', `bytes */${found.size}`);
        res.end();
        return;
      }
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${parsed.start}-${parsed.end}/${found.size}`);
      res.setHeader('Content-Length', String(parsed.end - parsed.start + 1));
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      await new Promise<void>((resolve) => {
        const rs = fs.createReadStream(found.filePath, { start: parsed.start, end: parsed.end });
        rs.on('error', () => {
          if (!res.headersSent) res.statusCode = 500;
          res.end();
          resolve();
        });
        rs.on('end', () => resolve());
        rs.pipe(res);
      });
      return;
    }

    res.statusCode = 200;
    res.setHeader('Content-Length', String(found.size));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    await new Promise<void>((resolve) => {
      const rs = fs.createReadStream(found.filePath);
      rs.on('error', () => {
        if (!res.headersSent) res.statusCode = 500;
        res.end();
        resolve();
      });
      rs.on('end', () => resolve());
      rs.pipe(res);
    });
  };
}
