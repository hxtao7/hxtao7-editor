import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { isSameOriginRequest } from './analysisApi';

export const MAX_IMAGE_UPLOAD_BYTES = 12 * 1024 * 1024; // 12 MB
const IMAGE_ID_PATH_RE = /^\/api\/images\/([a-zA-Z0-9_-]{8,64})$/;

const ALLOWED_IMAGE_MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const EXT_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export interface ImagesMiddlewareOptions {
  imagesDir: string;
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

export function detectImageMimeFromHeader(header: Buffer): string | null {
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    header.length >= 8 &&
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47 &&
    header[4] === 0x0d &&
    header[5] === 0x0a &&
    header[6] === 0x1a &&
    header[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    header.length >= 12 &&
    header.subarray(0, 4).toString('ascii') === 'RIFF' &&
    header.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

async function readFileHeader(filePath: string, length = 16): Promise<Buffer> {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

export async function findImageFile(
  resolvedDir: string,
  id: string,
): Promise<{ filePath: string; mimeType: string; size: number } | null> {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(id)) return null;
  for (const ext of Object.keys(EXT_TO_MIME)) {
    const candidate = path.resolve(resolvedDir, `${id}${ext}`);
    if (!candidate.startsWith(resolvedDir + path.sep)) continue;
    try {
      const stat = await fs.promises.stat(candidate);
      if (stat.isFile()) {
        return {
          filePath: candidate,
          mimeType: EXT_TO_MIME[ext],
          size: stat.size,
        };
      }
    } catch {
      // 文件不存在，继续检查下一个扩展名
    }
  }
  return null;
}

async function safeUnlink(filePath: string): Promise<void> {
  try {
    await fs.promises.unlink(filePath);
  } catch {
    // ignore
  }
}

export function createImagesMiddleware(options: ImagesMiddlewareOptions) {
  const resolvedDir = path.resolve(options.imagesDir);
  const maxBytes = options.maxBytes ?? MAX_IMAGE_UPLOAD_BYTES;

  return async function imagesMiddleware(
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): Promise<void> {
    const urlPath = (req.url ?? '').split('?')[0];
    if (urlPath !== '/api/images' && !urlPath.startsWith('/api/images/')) {
      next();
      return;
    }

    if (!isSameOriginRequest(req)) {
      sendJson(res, 403, { error: '仅允许同源本机请求', code: 'FORBIDDEN_ORIGIN' });
      return;
    }

    // POST /api/images：上传并持久写入图片文件
    if (urlPath === '/api/images') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Method Not Allowed' });
        return;
      }

      const baseMime = parseBaseMime(req.headers['content-type']);
      const ext = ALLOWED_IMAGE_MIME_EXT[baseMime];
      if (!ext) {
        sendJson(res, 415, {
          error: '仅支持 JPEG、PNG 或 WebP 图片格式（不支持 SVG 或其他格式）',
          code: 'UNSUPPORTED_MEDIA_TYPE',
        });
        return;
      }

      const contentLength = Number(req.headers['content-length']);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        sendJson(res, 413, { error: '图片文件超过 12MB 体积上限', code: 'PAYLOAD_TOO_LARGE' });
        return;
      }
      if (Number.isFinite(contentLength) && contentLength === 0) {
        sendJson(res, 400, { error: '图片内容为空', code: 'EMPTY_BODY' });
        return;
      }

      try {
        await fs.promises.mkdir(resolvedDir, { recursive: true });
      } catch {
        sendJson(res, 500, { error: '无法创建图片存储目录', code: 'STORAGE_DIR_ERROR' });
        return;
      }

      if (req.destroyed || req.errored) {
        return;
      }

      const id = `img_${crypto.randomBytes(8).toString('hex')}`;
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
            const header = await readFileHeader(tmpPath, 16);
            const detectedMime = detectImageMimeFromHeader(header);
            if (detectedMime !== baseMime) {
              await safeUnlink(tmpPath);
              if (!res.writableEnded && !res.destroyed) {
                sendJson(res, 415, {
                  error: '图片文件头与声明格式不匹配，仅支持真实 JPEG/PNG/WebP',
                  code: 'INVALID_IMAGE_HEADER',
                });
              }
              resolve();
              return;
            }

            await fs.promises.rename(tmpPath, finalPath);
            sendJson(res, 201, {
              id,
              mimeType: baseMime,
              fileSize: totalBytes,
              url: `/api/images/${id}`,
            });
          } catch {
            await safeUnlink(tmpPath);
            if (!res.writableEnded && !res.destroyed) {
              sendJson(res, 500, { error: '保存图片文件失败', code: 'RENAME_ERROR' });
            }
          }
          resolve();
        });

        ws.on('error', () => {
          void fail(500, '写入图片文件失败', 'WRITE_ERROR');
        });

        req.on('data', (chunk: Buffer | string) => {
          if (settled) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += buf.length;
          if (totalBytes > maxBytes) {
            req.pause();
            void fail(413, '图片文件超过 12MB 体积上限', 'PAYLOAD_TOO_LARGE');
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
            void fail(400, '图片内容为空', 'EMPTY_BODY');
            return;
          }
          ws.end();
        });

        req.on('aborted', () => {
          if (!completed) {
            void fail(499, '客户端中断上传', 'UPLOAD_ABORTED');
          }
        });

        req.on('close', () => {
          if (!completed && !settled) {
            void fail(499, '上传连接已关闭', 'UPLOAD_CLOSED');
          }
        });

        req.on('error', () => {
          void fail(400, '读取上传流失败', 'REQUEST_STREAM_ERROR');
        });
      });
      return;
    }

    // GET / HEAD /api/images/:id：按随机 ID 读取本地图片
    const match = IMAGE_ID_PATH_RE.exec(urlPath);
    if (!match) {
      sendJson(res, 404, { error: '无效的图片地址', code: 'NOT_FOUND' });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }

    const id = match[1];
    const found = await findImageFile(resolvedDir, id);
    if (!found) {
      sendJson(res, 404, { error: '图片文件不存在或已删除', code: 'IMAGE_NOT_FOUND' });
      return;
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', found.mimeType);
    res.setHeader('Content-Length', String(found.size));
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    await new Promise<void>((resolve) => {
      const rs = fs.createReadStream(found.filePath);
      rs.on('error', () => {
        if (!res.headersSent) {
          sendJson(res, 500, { error: '读取图片文件失败', code: 'READ_ERROR' });
        } else if (!res.destroyed) {
          res.destroy();
        }
        resolve();
      });
      res.on('close', () => {
        rs.destroy();
        resolve();
      });
      res.on('finish', resolve);
      rs.pipe(res);
    });
  };
}
