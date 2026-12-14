import { normalizePortraitRetouch } from './portraitRetouch';
import { normalizeColorGrade } from './colorGrade';
import { readScreenFocus, readScreenFocusPoints } from './screenFocus';
import { clipAudioVolume, clipPlaybackRate, getTimelineLane, migrateTimelineLayers, normalizeMediaScale, readCameraZoomSteps } from './timelineEditing';
import type { MediaAsset, ProjectState, WholeFilmPlanSummary } from '../types';
import { normalizeAspectRatio } from './canvasFormat';
import { isGithubStyleId, isGithubTemplateId } from '../constants/githubPresets';
import { captionColor, normalizeOverlayTransform } from './overlayTransform';
import { readVideoTransition } from './videoTransitions';
import { projectMediaKind } from './media';
import { resolveMediaContentType } from './transcriptionClient';
import { readTitleStyle } from './titleStyles';
import { readReferenceMotion } from './referenceMotion';
import { isValidScreenRecording, SCREEN_RECORDING_ID_RE } from './screenRecording';
import { isValidImageMotion } from './imageMotion';
import { isValidPictureInPicture } from './pipMotion';
import { isReplaceableAiClip } from './projectState';

function sanitizeWholeFilmPlan(raw: unknown): WholeFilmPlanSummary | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const plan = raw as Partial<WholeFilmPlanSummary>;
  if (typeof plan.id !== 'string' || !plan.id.trim() || !Array.isArray(plan.themes) || !plan.coverage || typeof plan.coverage !== 'object') {
    return undefined;
  }
  const cov = plan.coverage;
  if (!Number.isFinite(cov.start) || !Number.isFinite(cov.end) || !Number.isFinite(cov.totalDuration) || !Number.isFinite(cov.ratio)) {
    return undefined;
  }
  return plan as WholeFilmPlanSummary;
}

export const DRAFT_KEY = 'video-workbench-draft-v1';
export const PROJECT_ID_RE = /^prj_[a-f0-9]{32}$/;

export function cleanLegacyDemo(project: ProjectState): ProjectState {
  const messages = Array.isArray(project.messages)
    ? project.messages.filter((m, idx, arr) => {
        if (m.role === 'agent' && typeof m.text === 'string' && m.text.startsWith('【本地演示】')) return false;
        const next = arr[idx + 1];
        if (m.role === 'user' && next?.role === 'agent' && typeof next.text === 'string' && next.text.startsWith('【本地演示】')) {
          return false;
        }
        return true;
      })
    : [];

  const rawClips = Array.isArray(project.clips) ? project.clips : [];

  if (project.plan?.isLocalDemo !== true) {
    return { ...project, clips: rawClips, messages };
  }

  const demoPlan = project.plan;
  const demoPlanClips = Array.isArray(demoPlan.clips) ? demoPlan.clips : [];
  const demoClipIds = new Set(demoPlanClips.map((c) => c.id));
  const normalizedDemoPlan = { ...demoPlan, clips: demoPlanClips };

  const clips = rawClips.filter((clip) => {
    if (clip.origin === 'manual') return true;
    if (typeof clip.planId === 'string' && clip.planId.length > 0) {
      return clip.planId !== demoPlan.id;
    }
    if (!demoClipIds.has(clip.id)) return true;
    if (clip.origin === 'ai') return false;
    return !isReplaceableAiClip(clip, normalizedDemoPlan);
  });

  return {
    ...project,
    plan: null,
    preApplyClips: null,
    clips,
    messages,
  };
}

export interface SavedFile {
  app: 'video-editing-workbench';
  version: 1;
  savedAt: string;
  note: string;
  project: ProjectState;
}

function stripRuntime(state: ProjectState): ProjectState {
  const { projectId: rawProjectId, ...restState } = state;
  const validProjectId =
    typeof rawProjectId === 'string' && PROJECT_ID_RE.test(rawProjectId) ? rawProjectId : undefined;
  return {
    ...restState,
    ...(validProjectId ? { projectId: validProjectId } : {}),
    screenRecordings: (state.screenRecordings ?? []).filter(isValidScreenRecording),
    assets: state.assets.map((a) => {
      const { objectUrl: _u, ...rest } = a;
      return { ...rest, relinkStatus: 'ready' as const };
    }),
  };
}

const STABLE_COMPARE_SAVED_AT = '1970-01-01T00:00:00.000Z';
let lastMonotonicSavedAtMs = 0;

export function parseSavedAtMs(savedAt?: string | null): number {
  if (typeof savedAt !== 'string' || !savedAt) return 0;
  const ms = Date.parse(savedAt);
  return Number.isFinite(ms) ? ms : 0;
}

export function createMonotonicSavedAt(afterIso?: string | null): string {
  const floorMs = Math.max(lastMonotonicSavedAtMs, parseSavedAtMs(afterIso));
  const nextMs = Math.max(Date.now(), floorMs + 1);
  lastMonotonicSavedAtMs = nextMs;
  return new Date(nextMs).toISOString();
}

export function serializeProject(state: ProjectState, savedAt?: string): string {
  const resolvedSavedAt = typeof savedAt === 'string' && savedAt ? savedAt : createMonotonicSavedAt();
  const file: SavedFile = {
    app: 'video-editing-workbench',
    version: 1,
    savedAt: resolvedSavedAt,
    note: '仅保存项目元数据与引用，不含媒体文件本体；已缓存素材同机自动恢复，其余素材重开后需重新关联本地媒体。',
    project: stripRuntime(state),
  };
  return JSON.stringify(file, null, 2);
}

export function projectContentKey(state: ProjectState): string {
  return serializeProject(state, STABLE_COMPARE_SAVED_AT);
}

export function parseProjectJson(raw: string): ProjectState {
  const file = JSON.parse(raw) as SavedFile;
  if (file.app !== 'video-editing-workbench' || !file.project) throw new Error('不是有效的工作台项目文件');
  const p = cleanLegacyDemo(file.project);
  const { projectId: rawProjectId, wholeFilmPlan: rawWholeFilmPlan, ...restProject } = p;
  const validProjectId =
    typeof rawProjectId === 'string' && PROJECT_ID_RE.test(rawProjectId) ? rawProjectId : undefined;
  const wholeFilmPlan = sanitizeWholeFilmPlan(rawWholeFilmPlan);
  const screenRecordings = Array.isArray(p.screenRecordings)
    ? p.screenRecordings.filter(isValidScreenRecording)
    : [];
  return migrateTimelineLayers({
    ...restProject,
    ...(validProjectId ? { projectId: validProjectId } : {}),
    ...(wholeFilmPlan ? { wholeFilmPlan } : {}),
    aspectRatio: normalizeAspectRatio(p.aspectRatio),
    screenRecordings,
    // 旧项目没有 githubMotion/screenRecordings，保持兼容；校验非法 ID 则忽略
    clips: p.clips.map((c) => {
      let next = c;
      if (next.lane !== undefined) next = { ...next, lane: getTimelineLane(next) };
      if (next.playbackRate !== undefined) next = { ...next, playbackRate: clipPlaybackRate(next) };
      if (next.audioVolume !== undefined) next = { ...next, audioVolume: clipAudioVolume(next) };
      if (next.colorGrade !== undefined) next = { ...next, colorGrade: normalizeColorGrade(next.colorGrade) };
      if (next.portraitRetouch !== undefined) next = { ...next, portraitRetouch: normalizePortraitRetouch(next.portraitRetouch) };
      if (next.mediaScale !== undefined) next = { ...next, mediaScale: normalizeMediaScale(next.mediaScale) };
      if (next.cameraZoomSteps !== undefined) next = {
        ...next, cameraZoomSteps: next.track === 'camera' ? readCameraZoomSteps(next.cameraZoomSteps) : undefined,
      };
      if (next.mediaFrame !== undefined && next.mediaFrame !== 'circle' && next.mediaFrame !== 'right-inset') {
        const { mediaFrame: _frame, ...rest } = next;
        next = rest;
      }
      if (next.screenFocusPoints !== undefined) {
        next = { ...next, screenFocusPoints: readScreenFocusPoints(next.screenFocusPoints) };
      }
      if (next.screenFocus !== undefined) next = { ...next, screenFocus: readScreenFocus(next.screenFocus) };
      if (next.origin === 'ai' && !next.planId && next.id.startsWith('source-') &&
          p.assets.some(asset => asset.id === next.assetId && asset.sourceKind === 'timeline-import')) {
        next = { ...next, origin: 'manual' };
      }
      if (next.origin !== 'ai' && next.origin !== 'manual') {
        const { origin: _or, ...rest } = next;
        next = rest;
      }
      if (typeof next.screenRecordingId === 'string' && !SCREEN_RECORDING_ID_RE.test(next.screenRecordingId)) {
        const { screenRecordingId: _sr, ...rest } = next;
        next = rest;
      }
      if (next.imageMotion && !isValidImageMotion(next.imageMotion)) {
        const { imageMotion: _im, ...rest } = next;
        next = rest;
      }
      if (next.pictureInPicture && !isValidPictureInPicture(next.pictureInPicture)) {
        const { pictureInPicture: _pip, ...rest } = next;
        next = rest;
      }
      if (next.overlayTransforms) next = { ...next, overlayTransforms: Object.fromEntries(
        (['16:9', '9:16'] as const).flatMap(ratio => next.overlayTransforms?.[ratio]
          ? [[ratio, normalizeOverlayTransform(next.overlayTransforms[ratio])]] : []),
      ) };
      if (next.subtitleColor) next = { ...next, subtitleColor: captionColor(next.subtitleColor) };
      if (next.transitionIn) next = { ...next, transitionIn: readVideoTransition(next.transitionIn) };
      if (next.titleStyle) next = { ...next, titleStyle: readTitleStyle(next.titleStyle) };
      if (next.referenceMotion) next = {...next,referenceMotion:readReferenceMotion(next.referenceMotion)};
      if (!next.githubMotion) return next;
      const g = next.githubMotion;
      if (!isGithubTemplateId(g.templateId) || !isGithubStyleId(g.styleId)) {
        const { githubMotion: _g, ...rest } = next;
        return rest;
      }
      return { ...next, githubMotion: { ...g, exportMode: g.exportMode === 'transparent' ? 'transparent' : 'mp4', variables: { ...(g.variables ?? {}) } } };
    }),
    assets: p.assets.map((a) => ({ ...a, objectUrl: undefined, relinkStatus: 'missing_file' as const })),
  });
}

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export function saveDraft(state: ProjectState, storage: StorageLike | null | undefined): boolean {
  if (!storage) return false;
  try {
    storage.setItem(DRAFT_KEY, serializeProject(state));
    return true;
  } catch {
    return false;
  }
}

export function loadDraft(storage: StorageLike | null | undefined): ProjectState | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(DRAFT_KEY);
    if (!raw) return null;
    return parseProjectJson(raw);
  } catch {
    return null;
  }
}

export interface FileInfo {
  name: string;
  type: string;
}

/** 将所选文件匹配到待关联素材：先按文件名，再按类型兜底。返回 assetId → 文件下标 */
export function matchFilesToAssets(assets: MediaAsset[], files: FileInfo[]): Record<string, number> {
  const result: Record<string, number> = {};
  const used = new Set<number>();
  const missing = assets.filter((a) => a.relinkStatus === 'missing_file');
  for (const a of missing) {
    const i = files.findIndex((f, idx) => !used.has(idx) && f.name === a.fileName);
    if (i >= 0) {
      result[a.id] = i;
      used.add(i);
    }
  }
  for (const a of missing) {
    if (a.id in result) continue;
    const i = files.findIndex((f, idx) => {
      if (used.has(idx)) return false;
      return resolveMediaContentType(f).startsWith(projectMediaKind(a) + '/');
    });
    if (i >= 0) {
      result[a.id] = i;
      used.add(i);
    }
  }
  return result;
}

const LOCAL_MEDIA_ID = /^rec_[a-f0-9]{16}$/;
const MIME_BY_EXTENSION: Record<string, string> = { wav:'audio/wav', mp3:'audio/mpeg', m4a:'audio/mp4', aac:'audio/aac', flac:'audio/flac', ogg:'audio/ogg', oga:'audio/ogg', weba:'audio/webm', mp4:'video/mp4', mov:'video/quicktime', mkv:'video/x-matroska', webm:'video/webm', ogv:'video/ogg' };
export function projectMediaUrl(id: string): string {
  if (!LOCAL_MEDIA_ID.test(id)) throw new Error('本地素材标识无效。');
  return '/api/project-media/' + id;
}
export async function cacheProjectMedia(file: File, signal?: AbortSignal): Promise<string> {
  const rawMime = file.type.split(';')[0].toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mime = /^(audio|video)\//.test(rawMime) ? rawMime : MIME_BY_EXTENSION[ext] ?? 'application/octet-stream';
  const res = await fetch('/api/project-media', {method:'POST', headers:{'Content-Type':mime}, body:file, signal});
  const value = await res.json().catch(() => ({})) as {id?: string; error?: string};
  if (!res.ok || typeof value.id !== 'string' || !LOCAL_MEDIA_ID.test(value.id)) {
    throw new Error(value.error || '暂时无法保存项目媒体。');
  }
  return value.id;
}
export async function restoreProjectMedia(state: ProjectState, signal?: AbortSignal): Promise<ProjectState> {
  const assets = await Promise.all(state.assets.map(async (asset): Promise<MediaAsset> => {
    if (!asset.localMediaId || !LOCAL_MEDIA_ID.test(asset.localMediaId) || asset.objectUrl) return asset;
    try {
      const url = projectMediaUrl(asset.localMediaId);
      const res = await fetch(url, {method:'HEAD', signal});
      if (res.ok) return {...asset, objectUrl:url, relinkStatus:'ready'};
    } catch { /* 文件不可用时保留重新关联入口 */ }
    return asset;
  }));
  return {...state, assets};
}
