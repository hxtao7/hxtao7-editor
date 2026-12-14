import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { isSameOriginRequest, readBoundedBody, sendJson } from './analysisApi';
import { PROJECT_MEDIA_MIME_EXT } from './recordingsApi';

const mediaIdPattern = /^rec_[a-f0-9]{16}$/;
const supportedMedia = Object.entries(PROJECT_MEDIA_MIME_EXT);
interface PersonalMedia {
  id: string;
  name: string;
  addedAt: string;
  kind?: 'audio' | 'video';
}

export function createPersonalMediaMiddleware(libraryDir: string, projectMediaDir: string) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if ((req.url ?? '').split('?')[0] !== '/api/personal-media') return next();
    if (!isSameOriginRequest(req)) return sendJson(res, 403, { error: '仅支持同源访问。' });
    try {
      await mkdir(libraryDir, { recursive: true });
      if (req.method === 'GET') {
        const files = (await readdir(libraryDir)).filter(file => mediaIdPattern.test(path.parse(file).name) && file.endsWith('.json'));
        const items = await Promise.all(files.map(async file => {
          try {
            return JSON.parse(await readFile(path.join(libraryDir, file), 'utf8')) as PersonalMedia;
          } catch {
            return null;
          }
        }));
        return sendJson(res, 200, items.filter(item => item && mediaIdPattern.test(item.id) && typeof item.name === 'string' && typeof item.addedAt === 'string')
          .sort((a, b) => (b?.addedAt ?? '').localeCompare(a?.addedAt ?? '')));
      }
      if (req.method !== 'POST') return sendJson(res, 405, { error: '不支持此操作。' });
      if (!String(req.headers['content-type']).toLowerCase().includes('application/json')) return sendJson(res, 415, { error: '需要 JSON 请求。' });
      const body = await readBoundedBody(req, 4096);
      if (!body.ok) return sendJson(res, body.status, { error: body.error });
      let input: unknown;
      try {
        input = JSON.parse(body.text);
      } catch {
        return sendJson(res, 400, { error: '素材信息格式无效。' });
      }
      const { id, name } = (input ?? {}) as Partial<PersonalMedia>;
      if (typeof id !== 'string' || !mediaIdPattern.test(id) || typeof name !== 'string' || !name.trim() || name.length > 255 || /[\\/\u0000-\u001f]/.test(name)) {
        return sendJson(res, 400, { error: '素材编号或文件名无效。' });
      }
      const media = (await Promise.all(supportedMedia.map(async ([mime, ext]) => {
        const file = await stat(path.join(projectMediaDir, id + ext)).catch(() => null);
        return file?.isFile() ? mime : null;
      }))).find(Boolean);
      if (!media) return sendJson(res, 404, { error: '未找到上传的音视频文件。' });
      const record: PersonalMedia = { id, name: name.trim(), addedAt: new Date().toISOString(),
        kind: media.startsWith('audio/') ? 'audio' : 'video' };
      const entry = path.join(libraryDir, id + '.json');
      try {
        await writeFile(entry, JSON.stringify(record), { encoding: 'utf8', flag: 'wx' });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        return sendJson(res, 200, JSON.parse(await readFile(entry, 'utf8')));
      }
      return sendJson(res, 201, record);
    } catch {
      return sendJson(res, 500, { error: '暂时无法读写个人素材。' });
    }
  };
}
