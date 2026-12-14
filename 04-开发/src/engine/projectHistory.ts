import type { ProjectState } from '../types';
import { cleanLegacyDemo, createMonotonicSavedAt, parseProjectJson, parseSavedAtMs, PROJECT_ID_RE, serializeProject } from './projectStorage';

const HISTORY_BASE = '/api/project-history';
const KEEPALIVE_MAX_BYTES = 60 * 1024;

export interface SaveProjectHistoryOptions {
  signal?: AbortSignal;
  savedAt?: string;
  keepalive?: boolean;
}

export interface SaveProjectHistoryResult {
  id: string;
  savedAt: string;
  stale: boolean;
}

export class ProjectHistoryHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ProjectHistoryHttpError';
    this.status = status;
  }
}

export interface ProjectHistoryEntry {
  id: string;
  name: string;
  savedAt: string;
  clipCount: number;
}

export { PROJECT_ID_RE };

export function createProjectId(): string {
  return 'prj_' + crypto.randomUUID().replace(/-/g, '').toLowerCase();
}

export function hasProjectWork(snapshot: ProjectState): boolean {
  const clean = cleanLegacyDemo(snapshot);
  if (typeof clean.name === 'string' && clean.name.trim().length > 0) return true;
  if (Array.isArray(clean.clips) && clean.clips.length > 0) return true;
  if (Array.isArray(clean.assets) && clean.assets.length > 0) return true;
  if (Array.isArray(clean.screenRecordings) && clean.screenRecordings.length > 0) return true;
  const cameraTranscript = clean.transcripts?.camera;
  if (typeof cameraTranscript === 'string' && cameraTranscript.trim().length > 0) return true;
  const voiceoverTranscript = clean.transcripts?.voiceover;
  if (typeof voiceoverTranscript === 'string' && voiceoverTranscript.trim().length > 0) return true;
  if (Array.isArray(clean.messages) && clean.messages.some((m) => typeof m?.text === 'string' && m.text.trim().length > 0)) {
    return true;
  }
  return false;
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const raw = await res.text();
    if (!raw.trim()) return `${fallback}（HTTP ${res.status}）`;
    const parsed = JSON.parse(raw) as { error?: unknown };
    if (typeof parsed?.error === 'string' && parsed.error.trim()) {
      return parsed.error.trim();
    }
    return `${fallback}（HTTP ${res.status}）`;
  } catch {
    return `${fallback}（HTTP ${res.status}）`;
  }
}

export async function saveProjectToHistory(
  snapshot: ProjectState,
  signalOrOptions?: AbortSignal | SaveProjectHistoryOptions,
): Promise<SaveProjectHistoryResult> {
  const id = snapshot.projectId;
  if (typeof id !== 'string' || !PROJECT_ID_RE.test(id)) {
    throw new Error('项目历史标识无效。');
  }

  const opts: SaveProjectHistoryOptions =
    signalOrOptions && typeof AbortSignal !== 'undefined' && signalOrOptions instanceof AbortSignal
      ? { signal: signalOrOptions }
      : (signalOrOptions as SaveProjectHistoryOptions | undefined) ?? {};
  const savedAt = opts.savedAt && parseSavedAtMs(opts.savedAt) > 0 ? opts.savedAt : createMonotonicSavedAt();

  const res = await fetch(`${HISTORY_BASE}/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: serializeProject(snapshot, savedAt),
    signal: opts.signal,
    ...(opts.keepalive ? { keepalive: true } : {}),
  });

  if (!res.ok) {
    throw new ProjectHistoryHttpError(await readErrorMessage(res, '保存项目历史失败'), res.status);
  }

  const data = (await res.json().catch(() => null)) as { id?: unknown; savedAt?: unknown; stale?: unknown; error?: unknown } | null;
  if (!data || data.id !== id) {
    const msg = typeof data?.error === 'string' && data.error.trim() ? data.error.trim() : '服务端返回的项目历史保存结果无效。';
    throw new Error(msg);
  }

  return {
    id,
    savedAt: typeof data.savedAt === 'string' && parseSavedAtMs(data.savedAt) > 0 ? data.savedAt : savedAt,
    stale: data.stale === true,
  };
}

export function saveProjectToHistoryKeepalive(
  snapshot: ProjectState,
  savedAt: string,
  maxBytes = KEEPALIVE_MAX_BYTES,
): boolean {
  const id = snapshot.projectId;
  if (typeof id !== 'string' || !PROJECT_ID_RE.test(id)) return false;

  const body = serializeProject(snapshot, savedAt);
  const byteLength = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(body).byteLength : body.length * 2;
  if (byteLength > maxBytes) return false;

  try {
    void fetch(`${HISTORY_BASE}/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export async function fetchProjectHistorySnapshot(
  id: string,
  signal?: AbortSignal,
): Promise<{ project: ProjectState; savedAt: string } | null> {
  if (typeof id !== 'string' || !PROJECT_ID_RE.test(id)) return null;

  const res = await fetch(`${HISTORY_BASE}/${id}`, { signal });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new ProjectHistoryHttpError(await readErrorMessage(res, '读取项目历史失败'), res.status);
  }

  const text = await res.text();
  let savedAt = '';
  try {
    const raw = JSON.parse(text) as { savedAt?: unknown };
    if (typeof raw?.savedAt === 'string' && parseSavedAtMs(raw.savedAt) > 0) {
      savedAt = raw.savedAt;
    }
  } catch {
    // parseProjectJson below will throw if JSON is invalid.
  }

  const project = cleanLegacyDemo(parseProjectJson(text));
  return {
    project: { ...project, projectId: project.projectId ?? id },
    savedAt,
  };
}

export async function listProjectHistory(signal?: AbortSignal): Promise<ProjectHistoryEntry[]> {
  const res = await fetch(HISTORY_BASE, { method: 'GET', signal });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, '获取项目历史列表失败'));
  }

  const data = (await res.json().catch(() => null)) as { entries?: unknown; error?: unknown } | null;
  if (!data || !Array.isArray(data.entries)) {
    const msg = typeof data?.error === 'string' && data.error.trim() ? data.error.trim() : '服务端返回的项目历史列表格式无效。';
    throw new Error(msg);
  }

  const entries: ProjectHistoryEntry[] = [];
  for (const item of data.entries) {
    const entry = item as { id?: unknown; name?: unknown; savedAt?: unknown; clipCount?: unknown };
    if (typeof entry?.id !== 'string' || !PROJECT_ID_RE.test(entry.id)) continue;
    if (typeof entry.savedAt !== 'string' || !entry.savedAt.trim()) continue;
    const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : '未命名项目';
    const clipCount =
      typeof entry.clipCount === 'number' && Number.isFinite(entry.clipCount) && entry.clipCount >= 0
        ? Math.floor(entry.clipCount)
        : 0;
    entries.push({
      id: entry.id,
      name,
      savedAt: entry.savedAt,
      clipCount,
    });
  }

  return entries;
}

export async function loadProjectFromHistory(id: string, signal?: AbortSignal): Promise<ProjectState> {
  if (typeof id !== 'string' || !PROJECT_ID_RE.test(id)) {
    throw new Error('项目历史标识无效。');
  }

  const res = await fetch(`${HISTORY_BASE}/${id}`, { method: 'GET', signal });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, '读取历史项目失败'));
  }

  return parseProjectJson(await res.text());
}
