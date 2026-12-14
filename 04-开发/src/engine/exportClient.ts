import { normalizeCaptionStyle } from '../constants/captionStyles';
import type { ProjectState } from '../types';
import type { MediaAsset, TimelineClip } from '../types';
import { evaluateScreenGapCoverage } from './screenRecording';
import { isValidImageMotion } from './imageMotion';
import { clipPlaybackRate } from './timelineEditing';
import { pipPresetRequiresCamera, validatePipPlacement } from './pipMotion';
import { resolveVoiceoverAsset } from './voiceoverExport';

export const EXPORT_WIDTH = 1080;
export const EXPORT_HEIGHT = 1920;
export const EXPORT_FPS = 24;

export type ExportMediaRole = 'camera' | 'voiceover' | 'music' | `camera-${string}`;

export function resolveCameraAsset(assets: MediaAsset[], clip: TimelineClip): MediaAsset | undefined {
  if (clip.assetId) return assets.find((asset) => asset.role === 'camera' && asset.id === clip.assetId);
  return assets.find((asset) => asset.role === 'camera' && asset.sourceKind !== 'avatar');
}

export type ExportJobStatus =
  | 'created'
  | 'uploading'
  | 'queued'
  | 'rendering'
  | 'encoding'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ExportProjectPayload {
  name: string;
  captionStyle?: ProjectState['captionStyle'];
  aspectRatio?: '16:9' | '9:16';
  assets: ProjectState['assets'];
  screenRecordings: NonNullable<ProjectState['screenRecordings']>;
  clips: ProjectState['clips'];
  plan: null;
  messages: [];
  preApplyClips: null;
}

export interface CreateExportJobRequest {
  project: ExportProjectPayload;
  musicVolume: number;
  hasMusic: boolean;
}

export interface CreateExportJobResponse {
  jobId: string;
  status: ExportJobStatus;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  warnings: string[];
  createdAt: string;
}

export interface UploadExportMediaResponse {
  jobId: string;
  role: ExportMediaRole;
  mimeType: string;
  fileSize: number;
}

export interface StartExportJobResponse {
  jobId: string;
  status: ExportJobStatus;
  progress: number;
}

export interface ExportJobStatusResponse {
  jobId: string;
  status: ExportJobStatus;
  progress: number;
  stage?: string;
  currentFrame?: number;
  totalFrames?: number;
  error?: string;
  code?: string;
  downloadUrl?: string;
  fileName?: string;
  fileSize?: number;
  warnings?: string[];
  createdAt: string;
  updatedAt: string;
}

export type ExportPreflightResult =
  | { ok: true; warnings: string[]; durationSec: number }
  | { ok: false; error: string; code: string };

/** 剥离运行时 blob URL 与历史/对话数据，仅保留导出所需的时间轴与元数据 */
export function sanitizeProjectForExport(state: ProjectState): ExportProjectPayload {
  return {
    name: typeof state.name === 'string' ? state.name : '',
    ...(state.captionStyle ? { captionStyle: normalizeCaptionStyle(state.captionStyle) } : {}),
    ...(state.aspectRatio === '16:9' || state.aspectRatio === '9:16'
      ? { aspectRatio: state.aspectRatio }
      : {}),
    assets: (state.assets ?? []).map((asset) => {
      const { objectUrl: _omitUrl, ...rest } = asset;
      return { ...rest };
    }),
    screenRecordings: [...(state.screenRecordings ?? [])],
    clips: (state.clips ?? []).map((clip) => ({ ...clip })),
    plan: null,
    messages: [],
    preApplyClips: null,
  };
}

export interface VisualGap { start: number; end: number }

export function findVisualGaps(state: Pick<ProjectState, 'clips' | 'assets' | 'screenRecordings'>): VisualGap[] {
  const clips = state.clips.filter((clip) => !clip.disabled && Number.isFinite(clip.start) && Number.isFinite(clip.duration) && clip.duration > 0);
  const recordings = state.screenRecordings ?? [];
  const projectEnd = clips.reduce((end, clip) => Math.max(end, clip.start + clip.duration), 0);
  const covered = clips.flatMap((clip): VisualGap[] => {
    let available = 0;
    if (clip.track === 'camera') {
      const asset = resolveCameraAsset(state.assets, clip);
      if (asset && asset.relinkStatus !== 'missing_file') {
        available = asset.duration > 0 ? (asset.duration - (clip.sourceStart ?? 0)) / clipPlaybackRate(clip) : clip.duration;
      }
    } else if (clip.track === 'screen_gap') {
      const coverage = evaluateScreenGapCoverage(clip, recordings);
      if (coverage.status === 'full' || coverage.status === 'short') available = coverage.coveredSeconds;
    } else if (clip.track === 'pip' && clip.pictureInPicture && !pipPresetRequiresCamera(clip.pictureInPicture.preset)) {
      const pip = clip.pictureInPicture;
      const recording = recordings.find((item) => item.id === pip.screenRecordingId);
      if (recording) available = recording.duration > 0 ? recording.duration - (pip.sourceStart ?? 0) : clip.duration;
    } else if (clip.track === 'packaging' && (clip.imageMotion || clip.githubMotion?.exportMode === 'mp4')) {
      available = clip.duration;
    }
    const start = Math.max(0, clip.start);
    const end = clip.start + Math.min(clip.duration, available);
    return end > start ? [{ start, end }] : [];
  }).sort((a, b) => a.start - b.start);

  const gaps: VisualGap[] = [];
  let coveredUntil = 0;
  const recordGap = (end: number) => {
    if (end - coveredUntil > .00001) gaps.push({ start: coveredUntil, end });
  };
  for (const interval of covered) {
    recordGap(interval.start);
    coveredUntil = Math.max(coveredUntil, interval.end);
  }
  recordGap(projectEnd);
  return gaps;
}

export function formatVisualGap(gap: VisualGap): string {
  const timestamp = (seconds: number) => {
    const ms = Math.round(seconds * 1000);
    return String(Math.floor(ms / 60000)).padStart(2, '0') + ':' +
      (ms % 60000 / 1000).toFixed(3).padStart(6, '0');
  };
  return timestamp(gap.start) + '–' + timestamp(gap.end);
}

/** 导出前本地预检：阻止未关联摄像/旁白或未填补录屏缺口，不修改项目草稿 */
export function validateProjectForExport(state: ProjectState): ExportPreflightResult {
  const timeline = state.clips ?? [];
  const clips = timeline.filter(clip => !clip.disabled);
  if (clips.length === 0) {
    return { ok: false, code: 'EMPTY_TIMELINE', error: '时间轴为空，请先添加素材或应用剪辑方案后再导出。' };
  }

  const durationSec = clips.reduce((maxEnd, clip) => Math.max(maxEnd, clip.start + clip.duration), 0);
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return { ok: false, code: 'INVALID_DURATION', error: '时间轴有效时长为 0，无法导出视频。' };
  }

  const assets = state.assets ?? [];
  const screenRecordings = state.screenRecordings ?? [];

  if (
    clips.some((c) => {
      if (c.track !== 'camera' || c.duration <= 0) return false;
      const camAsset = resolveCameraAsset(assets, c);
      return !camAsset || camAsset.relinkStatus === 'missing_file';
    })
  ) {
    return {
      ok: false,
      code: 'MISSING_CAMERA_ASSET',
      error: '时间轴包含出镜视频片段，但尚未关联或重新关联出镜原片。',
    };
  }

  const voiceoverClips = clips.filter((c) => c.track === 'voiceover' && c.duration > 0);
  for (const clip of voiceoverClips) {
    const voiAsset = resolveVoiceoverAsset(assets, clip);
    if (!voiAsset || voiAsset.relinkStatus === 'missing_file') {
      return {
        ok: false,
        code: 'MISSING_VOICEOVER_ASSET',
        error: '时间轴包含独立旁白片段，但尚未关联或重新关联旁白音频。',
      };
    }
  }

  const warnings: string[] = [];
  for (const clip of clips) {
    if (clip.track !== 'screen_gap' || clip.duration <= 0) continue;
    const coverage = evaluateScreenGapCoverage(clip, screenRecordings);
    if (coverage.status === 'empty') {
      return {
        ok: false,
        code: 'UNFILLED_SCREEN_GAP',
        error: `存在未填补的录屏缺口（${clip.label || '录屏缺口'}），请先录制/回填录屏或删除该缺口后再导出。`,
      };
    }
    if (coverage.status === 'missing_ref') {
      return {
        ok: false,
        code: 'MISSING_SCREEN_RECORDING',
        error: `录屏缺口（${clip.label || '录屏缺口'}）关联的录屏文件已失效，请重新关联后再导出。`,
      };
    }
    if (coverage.status === 'short') {
      warnings.push(`录屏「${clip.label || coverage.recording.name}」时长短于缺口，剩余 ${coverage.remainingGapSeconds} 秒需要其他画面补位。`);
    }
  }

  for (const clip of clips) {
    if (!clip.imageMotion || clip.duration <= 0) continue;
    if (!isValidImageMotion(clip.imageMotion)) {
      return {
        ok: false,
        code: 'INVALID_IMAGE_MOTION',
        error: `图片动效（${clip.label || '单图多焦点'}）参数无效或缺少焦点，请重新编辑后再导出。`,
      };
    }
  }

  for (const clip of clips) {
    if ((clip.track !== 'pip' && !clip.pictureInPicture) || clip.duration <= 0) continue;
    if (!clip.pictureInPicture) {
      return {
        ok: false,
        code: 'INVALID_PIP_CLIP',
        error: `画中画片段（${clip.label || '出镜缩到角落'}）缺少有效的画中画参数，请重新编辑后再导出。`,
      };
    }
    const pipRes = validatePipPlacement(
      {
        clipId: clip.id,
        start: clip.start,
        duration: clip.duration,
        data: clip.pictureInPicture,
      },
      { ...state, clips },
      { requireReadyAsset: true },
    );
    if (!pipRes.ok) {
      return {
        ok: false,
        code: pipRes.code,
        error: pipRes.error,
      };
    }
  }

  const emptyIntervals = findVisualGaps({ clips: timeline, assets, screenRecordings });
  if (emptyIntervals.length) {
    const sample = emptyIntervals.slice(0, 4).map(formatVisualGap).join('、');
    warnings.push('时间轴有 ' + emptyIntervals.length + ' 处缺少主画面，可能出现黑场。' +
      sample + (emptyIntervals.length > 4 ? ' 等。' : '。'));
  }

  return {
    ok: true,
    warnings,
    durationSec: Math.round(durationSec * 100) / 100,
  };
}

export function getExportDownloadUrl(jobId: string): string {
  return `/api/export/jobs/${encodeURIComponent(jobId)}/file`;
}

async function parseErrorResponse(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown };
    if (typeof data?.error === 'string' && data.error.trim()) {
      return data.error.trim();
    }
  } catch {
    // ignore non-json error body
  }
  return `${fallback}（HTTP ${res.status}）`;
}

export async function createExportJob(
  payload: CreateExportJobRequest,
  signal?: AbortSignal,
): Promise<CreateExportJobResponse> {
  const res = await fetch('/api/export/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res, '创建导出任务失败'));
  }
  return (await res.json()) as CreateExportJobResponse;
}

export async function uploadExportMedia(
  jobId: string,
  role: ExportMediaRole,
  file: Blob,
  signal?: AbortSignal,
): Promise<UploadExportMediaResponse> {
  const res = await fetch(`/api/export/jobs/${encodeURIComponent(jobId)}/media/${role}`, {
    method: 'PUT',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
    signal,
  });
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res, `上传 ${role} 媒体失败`));
  }
  return (await res.json()) as UploadExportMediaResponse;
}

export async function startExportJob(
  jobId: string,
  signal?: AbortSignal,
): Promise<StartExportJobResponse> {
  const res = await fetch(`/api/export/jobs/${encodeURIComponent(jobId)}/start`, {
    method: 'POST',
    signal,
  });
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res, '启动导出任务失败'));
  }
  return (await res.json()) as StartExportJobResponse;
}

export async function getExportJobStatus(
  jobId: string,
  signal?: AbortSignal,
): Promise<ExportJobStatusResponse> {
  const res = await fetch(`/api/export/jobs/${encodeURIComponent(jobId)}`, {
    method: 'GET',
    signal,
  });
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res, '查询导出进度失败'));
  }
  return (await res.json()) as ExportJobStatusResponse;
}

export async function cancelExportJob(jobId: string): Promise<void> {
  await fetch(`/api/export/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST',
  });
}
