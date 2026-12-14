import type { IncomingMessage, ServerResponse } from 'node:http';
import { readTimelineBatch, type TimelineBatch } from '../engine/timelineSync';
import type { TimelineClip } from '../types';

const path = '/api/timeline-sync';
const token = /^[a-f0-9-]{36}$/i;
const projectId = /^prj_[a-f0-9]{32}$/i;
const leaseMs = 85_000;
const maxBytes = 2 * 1024 * 1024;

type Result = { id: string; status: 'applied' | 'conflict'; error?: string };
type Editor = {
  id: string;
  name: string;
  projectId: string;
  clips: TimelineClip[];
  focused: boolean;
  seenAt: number;
  batches: TimelineBatch[];
  results: Result[];
};

function reply(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

async function readJson(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      req.resume();
      throw new Error('后台编辑数据过大。');
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function createTimelineSyncMiddleware() {
  const editors = new Map<string, Editor>();
  const streams = new Map<string, ServerResponse>();
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== path) return next();
    const host = req.headers.host ?? '';
    const origin = req.headers.origin;
    const local = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host) &&
      ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
    if (!local || (origin && origin !== 'http://' + host)) return reply(res, 403, { error: '仅本机工作台可使用后台编辑。' });
    const now = Date.now();
    for (const [id, editor] of editors) if (!streams.has(id) && now - editor.seenAt > leaseMs) editors.delete(id);
    const active = editors.get(url.searchParams.get('session') ?? '');
    if (req.method === 'GET') {
      const session = url.searchParams.get('events');
      if (session) {
        if (!token.test(session)) return reply(res, 400, { error: '同步标识无效。' });
        streams.get(session)?.end();
        streams.set(session, res);
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
        res.write(': connected\n\n');
        const keepAlive = setInterval(() => res.write(': connected\n\n'), 15000);
        res.on('close', () => {
          clearInterval(keepAlive);
          if (streams.get(session) === res) streams.delete(session);
        });
        return;
      }
      if (url.searchParams.has('session')) return active
        ? reply(res, 200, active)
        : reply(res, 404, { error: '找不到在线工作台。' });
      return reply(res, 200, [...editors.values()].map(({ id, name, projectId, focused, seenAt }) =>
        ({ id, name, projectId, focused, seenAt })));
    }
    if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) {
      return reply(res, 405, { error: '后台编辑请求必须使用 JSON。' });
    }
    try {
      const body = await readJson(req);
      if (body?.action === 'observe') {
        if (!token.test(body.session) || !projectId.test(body.projectId) || !Array.isArray(body.clips)) {
          return reply(res, 400, { error: '工作台快照无效。' });
        }
        const previous = editors.get(body.session);
        const editor: Editor = previous && previous.projectId === body.projectId ? previous : {
          id: body.session, name: '', projectId: body.projectId, clips: [], focused: false, seenAt: now, batches: [], results: [],
        };
        editor.name = typeof body.name === 'string' ? body.name.slice(0, 160) : '';
        editor.clips = body.clips;
        editor.focused = body.focused === true;
        editor.seenAt = now;
        for (const result of Array.isArray(body.results) ? body.results : []) {
          if (!editor.batches.some(batch => batch.id === result?.id)) continue;
          editor.batches = editor.batches.filter(batch => batch.id !== result.id);
          editor.results = [...editor.results, result].slice(-20);
        }
        editors.set(editor.id, editor);
        return reply(res, 200, { batches: editor.batches });
      }
      if (body?.action === 'enqueue') {
        if (origin || req.headers['sec-fetch-site']) return reply(res, 403, { error: '请从本机后台提交编辑。' });
        const editor = editors.get(body.session);
        if (!editor) return reply(res, 404, { error: '找不到在线工作台。' });
        const batch = readTimelineBatch(body.batch);
        if (batch.projectId !== editor.projectId) return reply(res, 409, { error: '当前项目已切换。' });
        if (editor.results.some(result => result.id === batch.id) || editor.batches.some(item => item.id === batch.id)) {
          return reply(res, 202, { id: batch.id });
        }
        if (editor.batches.length >= 8) return reply(res, 409, { error: '工作台正同步其他编辑，请稍后再提交。' });
        editor.batches.push(batch);
        streams.get(editor.id)?.write('event: edit\ndata: queued\n\n');
        return reply(res, 202, { id: batch.id });
      }
      return reply(res, 400, { error: '未知的后台编辑操作。' });
    } catch (error) {
      return reply(res, 400, { error: error instanceof Error ? error.message : '后台编辑失败。' });
    }
  };
}
