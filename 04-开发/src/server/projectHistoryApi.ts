import crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { isSameOriginRequest } from './analysisApi';
import type { SavedFile } from '../engine/projectStorage';

const BASE = '/api/project-history';
const PROJECT_ID = /^prj_[a-f0-9]{32}$/;
const LIMIT = 8 * 1024 * 1024;

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
  res.end(JSON.stringify(body));
}

function parseSavedAtMs(value: unknown): number {
  if (typeof value !== 'string' || !value) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : NaN;
}

function readProject(raw: string, id: string): SavedFile {
  const value = JSON.parse(raw) as SavedFile;
  if (value?.app !== 'video-editing-workbench' || value.version !== 1 || value.project?.projectId !== id ||
      typeof value.savedAt !== 'string' || !Array.isArray(value.project.assets) || !Array.isArray(value.project.clips) ||
      !Array.isArray(value.project.messages)) {
    throw new Error('项目草稿格式无效。');
  }
  return value;
}

export function createProjectHistoryMiddleware(directory: string) {
  const root = path.resolve(directory);
  const writeQueues = new Map<string, Promise<void>>();
  const enqueueProjectWrite = <T>(projectId: string, task: () => Promise<T>): Promise<T> => {
    const prev = writeQueues.get(projectId) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(task);
    const tail = run.then(() => undefined, () => undefined);
    writeQueues.set(projectId, tail);
    void tail.finally(() => {
      if (writeQueues.get(projectId) === tail) {
        writeQueues.delete(projectId);
      }
    });
    return run;
  };
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = (req.url ?? '').split('?')[0];
    if (url !== BASE && !url.startsWith(BASE + '/')) { next(); return; }
    if (!isSameOriginRequest(req)) { send(res,403,{error:'仅允许同源工作台访问。'}); return; }
    try {
      if (url === BASE) {
        if (req.method !== 'GET') { send(res,405,{error:'不支持该操作。'}); return; }
        const names = await fs.readdir(root).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return [];
          throw error;
        });
        const entries = [];
        for (const name of names) {
          const id = path.basename(name,'.json');
          if (name !== id + '.json' || !PROJECT_ID.test(id)) continue;
          try {
            const value = readProject(await fs.readFile(path.join(root,name),'utf8'),id);
            entries.push({id,name:value.project.name?.trim() || '未命名项目',savedAt:value.savedAt,clipCount:value.project.clips.length});
          } catch { /* 一个坏文件不影响其他项目 */ }
        }
        entries.sort((a,b) => b.savedAt.localeCompare(a.savedAt));
        send(res,200,{entries});
        return;
      }
      const id = url.slice(BASE.length + 1);
      if (!PROJECT_ID.test(id)) { send(res,404,{error:'未找到项目。'}); return; }
      const target = path.join(root,id + '.json');
      if (req.method === 'GET') {
        const raw = await fs.readFile(target,'utf8').catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (raw === null) { send(res,404,{error:'未找到项目。'}); return; }
        send(res,200,readProject(raw,id));
        return;
      }
      if (req.method !== 'PUT') { send(res,405,{error:'不支持该操作。'}); return; }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const raw of req) {
        const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        size += chunk.length;
        if (size <= LIMIT) chunks.push(chunk);
      }
      if (size > LIMIT) { send(res,413,{error:'项目草稿超过存储上限。'}); return; }
      let project: SavedFile;
      try { project = readProject(Buffer.concat(chunks).toString('utf8'),id); }
      catch { send(res,400,{error:'项目草稿格式无效。'}); return; }
      await fs.mkdir(root,{recursive:true});
      const tmp = path.join(root,'.' + id + '-' + crypto.randomBytes(6).toString('hex') + '.tmp');
      const result = await enqueueProjectWrite(id, async () => {
        const incomingMs = parseSavedAtMs(project.savedAt);
        const savedAt = Number.isFinite(incomingMs) ? project.savedAt : new Date().toISOString();
        const effectiveMs = Number.isFinite(incomingMs) ? incomingMs : Date.parse(savedAt);

        let existingSavedAt: string | null = null;
        try {
          const existingRaw = await fs.readFile(target, 'utf8');
          const existing = JSON.parse(existingRaw) as { savedAt?: unknown };
          if (typeof existing?.savedAt === 'string') {
            existingSavedAt = existing.savedAt;
          }
        } catch {
          // Missing or corrupt target file can be replaced by the incoming snapshot.
        }

        const existingMs = parseSavedAtMs(existingSavedAt);
        if (Number.isFinite(existingMs) && effectiveMs <= existingMs) {
          return { id, savedAt: existingSavedAt!, stale: true };
        }

        try {
          await fs.writeFile(tmp, JSON.stringify({ ...project, savedAt }), { flag: 'wx' });
          await fs.rename(tmp, target);
        } finally {
          await fs.rm(tmp, { force: true });
        }
        return { id, savedAt, stale: false };
      });
      send(res, 200, result);
    } catch {
      if (!res.headersSent && !res.destroyed) send(res,500,{error:'无法读写 G 盘项目历史。'});
    }
  };
}
