import { clipAudioGain, clipPlaybackRate, mediaTimeAt, normalizePlaybackRate } from '../engine/timelineEditing';
import { readCaptionWords } from '../engine/captionTiming';
import { normalizeCaptionStyle } from '../constants/captionStyles';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { MediaAsset, TimelineClip } from '../types';
import { getCanvasSize, normalizeAspectRatio } from '../engine/canvasFormat';
import {
  EXPORT_FPS,
  type ExportJobStatus,
  type ExportJobStatusResponse,
  type ExportMediaRole,
  type ExportProjectPayload,
  validateProjectForExport,
} from '../engine/exportClient';
import { SCREEN_RECORDING_ID_RE } from '../engine/screenRecording';
import { isSameOriginRequest } from './analysisApi';
import { findImageFile } from './imagesApi';

export const MAX_EXPORT_JSON_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_EXPORT_MEDIA_BYTES = 500 * 1024 * 1024; // 500 MB
export const DEFAULT_JOB_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes
const EXPORT_JOB_ID_RE = /^exp_[a-f0-9]{16}$/;

const ALLOWED_MEDIA_MIME_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-matroska': '.mkv',
  'video/ogg': '.ogv',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/ogg': '.ogg',
  'audio/webm': '.webm',
  'application/octet-stream': '.bin',
};

const EXT_TO_RECORDING_MIME: Record<string, string> = {
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
};

export interface ExportMediaFile {
  role: ExportMediaRole;
  filePath: string;
  mimeType: string;
  size: number;
}

export interface ExportPipelineContext {
  jobId: string;
  jobDir: string;
  baseUrl: string;
  recordingsDir: string;
  project: ExportProjectPayload;
  musicVolume: number;
  hasMusic: boolean;
  durationSec: number;
  fps: number;
  width: number;
  height: number;
  media: Partial<Record<ExportMediaRole, ExportMediaFile>>;
  outputPartialPath: string;
  outputFinalPath: string;
  chromePath: string;
  playwrightPath: string;
  ffmpegPath: string;
  signal: AbortSignal;
  onProgress: (patch: {
    status?: ExportJobStatus;
    progress?: number;
    stage?: string;
    currentFrame?: number;
    totalFrames?: number;
  }) => void;
}

export interface ExportMiddlewareOptions {
  exportDir: string;
  recordingsDir: string;
  imagesDir?: string;
  projectRoot?: string;
  getEnv?: () => Record<string, string | undefined>;
  maxProjectJsonBytes?: number;
  maxMediaBytes?: number;
  jobTimeoutMs?: number;
  fps?: number;
  width?: number;
  height?: number;
  runExportPipeline?: (ctx: ExportPipelineContext) => Promise<{ fileSize: number }>;
}

interface InternalExportJob {
  jobId: string;
  jobDir: string;
  status: ExportJobStatus;
  progress: number;
  stage?: string;
  currentFrame?: number;
  totalFrames?: number;
  error?: string;
  code?: string;
  fileName: string;
  fileSize?: number;
  warnings: string[];
  project: ExportProjectPayload;
  musicVolume: number;
  hasMusic: boolean;
  durationSec: number;
  fps: number;
  width: number;
  height: number;
  media: Partial<Record<ExportMediaRole, ExportMediaFile>>;
  activeMediaOps: number;
  baseUrl?: string;
  abortController?: AbortController;
  createdAt: string;
  updatedAt: string;
}

export interface AudioSegmentSpec {
  role: 'camera' | 'voiceover' | 'recording';
  start: number;
  duration: number;
  sourceStart: number;
  playbackRate?: number;
  gain?: number;
  assetId?: string;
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

export function sanitizeDownloadFileName(rawName: string): string {
  const cleaned = rawName
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\.+/g, '.')
    .trim()
    .slice(0, 64);
  const base = cleaned && cleaned !== '.' ? cleaned : 'export';
  return base.toLowerCase().endsWith('.mp4') ? base : `${base}.mp4`;
}

/** 构造安全的 Content-Disposition 头：ASCII filename 回退 + RFC 5987 UTF-8 filename* */
export function buildContentDisposition(disposition: 'inline' | 'attachment', fileName: string): string {
  const safeName = sanitizeDownloadFileName(fileName);
  const stem = safeName.toLowerCase().endsWith('.mp4') ? safeName.slice(0, -4) : safeName;
  const asciiStem = stem
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\;]/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
  const asciiFileName = `${asciiStem || 'export'}.mp4`;
  const encodedUtf8 = encodeURIComponent(safeName).replace(/['()*]/g, (ch) =>
    `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${disposition}; filename="${asciiFileName}"; filename*=UTF-8''${encodedUtf8}`;
}

/** 清洗导出错误消息，避免向客户端透传本机私人文件路径 */
export function sanitizeExportErrorMessage(err: unknown): string {
  const raw = err instanceof Error && err.message ? err.message.trim() : '';
  if (!raw) return '导出过程中发生未知错误';
  const cleaned = raw
    .replace(/[A-Za-z]:\\[^\s'"]+/g, '[path]')
    .replace(/[A-Za-z]:\/[^\s'"]+/g, '[path]')
    .replace(/\\\\[^\s'"]+/g, '[path]')
    .replace(/(^|[\s'":(])\/(?:Users|home|tmp|var|etc|opt|mnt|Volumes|app)[^\s'")]*/g, '$1[path]');
  return cleaned || '导出过程中发生未知错误';
}

/** 校验并清洗客户端提交的媒体素材元数据，剥离运行时 objectUrl */
function sanitizeMediaAssets(rawAssets: unknown[]): MediaAsset[] {
  const result: MediaAsset[] = [];
  for (const raw of rawAssets) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const obj = raw as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const role = obj.role === 'camera' || obj.role === 'voiceover' ? obj.role : null;
    if (!id || !role) continue;

    const duration =
      typeof obj.duration === 'number' && Number.isFinite(obj.duration) && obj.duration >= 0
        ? obj.duration
        : 0;
    const fileSize =
      typeof obj.fileSize === 'number' && Number.isFinite(obj.fileSize) && obj.fileSize >= 0
        ? obj.fileSize
        : 0;
    const lastModified =
      typeof obj.lastModified === 'number' && Number.isFinite(obj.lastModified)
        ? obj.lastModified
        : 0;
    const waveform = Array.isArray(obj.waveform)
      ? obj.waveform.filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
      : [];

    result.push({
      id,
      role,
      name: typeof obj.name === 'string' ? obj.name : '',
      fileName: typeof obj.fileName === 'string' ? obj.fileName : '',
      fileSize,
      mimeType: typeof obj.mimeType === 'string' ? obj.mimeType : '',
      lastModified,
      duration,
      waveform,
      ...(Array.isArray(obj.sourceWords) ? { sourceWords: readCaptionWords(obj.sourceWords) } : {}),
      relinkStatus: obj.relinkStatus === 'missing_file' ? 'missing_file' : 'ready',
      ...(obj.sourceKind === 'avatar' || obj.sourceKind === 'microphone' || obj.sourceKind === 'sound-effect'
        ? { sourceKind: obj.sourceKind }
        : {}),
    });
  }
  return result;
}

async function safeUnlink(filePath: string): Promise<void> {
  try {
    await fs.promises.unlink(filePath);
  } catch {
    // ignore
  }
}

async function safeRmDir(dirPath: string): Promise<void> {
  try {
    await fs.promises.rm(dirPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  } catch {
    // ignore
  }
}

async function readBoundedJsonBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<{ ok: true; value: unknown } | { ok: false; status: number; code: string; error: string }> {
  const contentLength = Number(req.headers['content-length'] ?? 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', error: '请求体超过大小限制' };
  }

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        settled = true;
        req.destroy();
        resolve({ ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', error: '请求体超过大小限制' });
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ ok: true, value: JSON.parse(text) });
      } catch {
        resolve({ ok: false, status: 400, code: 'INVALID_JSON', error: '请求体不是合法的 JSON' });
      }
    });

    req.on('error', () => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, status: 400, code: 'BODY_ERROR', error: '读取请求体失败' });
    });
  });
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

async function serveFileWithRange(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  mimeType: string,
  size: number,
  extraHeaders?: Record<string, string>,
): Promise<void> {
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', mimeType);
  res.setHeader('Cache-Control', 'no-store');
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }

  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string' && rangeHeader.trim()) {
    const parsed = parseByteRange(rangeHeader, size);
    if (!parsed.ok) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${size}`);
      res.end();
      return;
    }
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${parsed.start}-${parsed.end}/${size}`);
    res.setHeader('Content-Length', String(parsed.end - parsed.start + 1));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    await new Promise<void>((resolve) => {
      const rs = fs.createReadStream(filePath, { start: parsed.start, end: parsed.end });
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
  res.setHeader('Content-Length', String(size));
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  await new Promise<void>((resolve) => {
    const rs = fs.createReadStream(filePath);
    rs.on('error', () => {
      if (!res.headersSent) res.statusCode = 500;
      res.end();
      resolve();
    });
    rs.on('end', () => resolve());
    rs.pipe(res);
  });
}

async function resolveRecordingFile(resolvedRecordingsDir: string, id: string): Promise<string | undefined> {
  if (!SCREEN_RECORDING_ID_RE.test(id)) return undefined;
  for (const ext of Object.keys(EXT_TO_RECORDING_MIME)) {
    const candidate = path.resolve(resolvedRecordingsDir, `${id}${ext}`);
    if (!candidate.startsWith(resolvedRecordingsDir + path.sep)) continue;
    try {
      const stat = await fs.promises.stat(candidate);
      if (stat.isFile() && stat.size > 0) return candidate;
    } catch {
      // try next extension
    }
  }
  return undefined;
}

/** 计算出镜原声在扣除旁白重叠区间后的实际可发声片段（旁白优先） */
export function subtractVoiceoverIntervals(
  camClips: TimelineClip[],
  voiClips: TimelineClip[],
): AudioSegmentSpec[] {
  const voiIntervals = voiClips
    .filter((c) => c.duration > 0)
    .map((c) => ({ start: c.start, end: c.start + c.duration }))
    .sort((a, b) => a.start - b.start);

  const result: AudioSegmentSpec[] = [];

  for (const cam of camClips) {
    if (cam.duration <= 0) continue;
    const rate = clipPlaybackRate(cam);
    const gain = clipAudioGain(cam);
    let remaining: Array<{ start: number; end: number }> = [
      { start: cam.start, end: cam.start + cam.duration },
    ];

    for (const v of voiIntervals) {
      const nextRemaining: Array<{ start: number; end: number }> = [];
      for (const seg of remaining) {
        if (v.end <= seg.start + 1e-6 || v.start >= seg.end - 1e-6) {
          nextRemaining.push(seg);
        } else {
          if (v.start > seg.start + 0.01) {
            nextRemaining.push({ start: seg.start, end: v.start });
          }
          if (v.end < seg.end - 0.01) {
            nextRemaining.push({ start: v.end, end: seg.end });
          }
        }
      }
      remaining = nextRemaining;
    }

    for (const seg of remaining) {
      const dur = Math.round((seg.end - seg.start) * 1000) / 1000;
      if (dur <= 0.01) continue;
      result.push({
        role: 'camera',
        start: Math.round(seg.start * 1000) / 1000,
        duration: dur,
        sourceStart: Math.max(0, Math.round(mediaTimeAt(cam, seg.start) * 1000) / 1000),
        ...(rate === 1 ? {} : { playbackRate: rate }),
        ...(gain === 1 ? {} : { gain }),
        ...(cam.assetId ? { assetId: cam.assetId } : {}),
      });
    }
  }

  return result;
}

export interface BuildFfmpegArgsOptions {
  durationSec: number;
  fps: number;
  width: number;
  height: number;
  cameraPath?: string;
  cameraHasAudio: boolean;
  cameraSources?: ReadonlyMap<string, { path: string; hasAudio: boolean }>;
  voiceoverPath?: string;
  recordingSources?: ReadonlyMap<string, { path: string; hasAudio: boolean }>;
  musicPath?: string;
  musicVolume: number;
  hasMusic: boolean;
  clips: TimelineClip[];
  outputPartialPath: string;
}

/** 构造 FFmpeg 参数数组：image2pipe MJPEG 视频 + 分轨音频（旁白优先 + 可选音乐 sidechain 压低） */
export function buildFfmpegArgs(opts: BuildFfmpegArgsOptions): string[] {
  const args: string[] = [
    '-y',
    '-f',
    'image2pipe',
    '-vcodec',
    'mjpeg',
    '-framerate',
    String(opts.fps),
    '-i',
    'pipe:0',
  ];

  let nextInputIdx = 1;
  const camInputIdx = opts.cameraPath && opts.cameraHasAudio ? nextInputIdx++ : null;
  if (camInputIdx !== null && opts.cameraPath) {
    args.push('-i', opts.cameraPath);
  }
  const cameraInputs = new Map<string, number>();
  for (const [id, source] of opts.cameraSources ?? []) {
    if (source.hasAudio) {
      cameraInputs.set(id, nextInputIdx++);
      args.push('-i', source.path);
    }
  }

  const voiClips = opts.clips.filter((c) => c.track === 'voiceover' && c.duration > 0);
  const voiInputIdx = opts.voiceoverPath && voiClips.length > 0 ? nextInputIdx++ : null;
  if (voiInputIdx !== null && opts.voiceoverPath) {
    args.push('-i', opts.voiceoverPath);
  }

  const recordingInputs = new Map<string, number>();
  for (const [id, source] of opts.recordingSources ?? []) {
    if (source.hasAudio) {
      recordingInputs.set(id, nextInputIdx++);
      args.push('-i', source.path);
    }
  }

  const useMusic = Boolean(opts.hasMusic && opts.musicPath);
  const musicInputIdx = useMusic ? nextInputIdx++ : null;
  if (musicInputIdx !== null && opts.musicPath) {
    args.push('-stream_loop', '-1', '-i', opts.musicPath);
  }

  const camClips = opts.clips.filter((c) => c.track === 'camera' && c.duration > 0);
  const camSegments = camInputIdx !== null || cameraInputs.size > 0 ? subtractVoiceoverIntervals(camClips, voiClips.filter(clip => !clip.audioEffect)) : [];
  const voiSegments: AudioSegmentSpec[] =
    voiInputIdx !== null
      ? voiClips.map((c) => ({
          role: 'voiceover',
          start: Math.max(0, c.start),
          duration: c.duration,
          sourceStart: Math.max(0, c.sourceStart ?? 0),
          playbackRate: clipPlaybackRate(c),
          gain: clipAudioGain(c),
        }))
      : [];

  const recordingSegments: AudioSegmentSpec[] = opts.clips
    .filter((clip) => clip.track === 'screen_gap' && clip.duration > 0 && clipAudioGain(clip) > 0 &&
      Boolean(clip.screenRecordingId && recordingInputs.has(clip.screenRecordingId)))
    .map((clip) => ({
      role: 'recording', assetId: clip.screenRecordingId,
      start: Math.max(0, clip.start), duration: clip.duration, sourceStart: Math.max(0, clip.sourceStart ?? 0),
      playbackRate: clipPlaybackRate(clip), gain: clipAudioGain(clip),
    }));
  const allVoiceSegments = [...camSegments, ...voiSegments, ...recordingSegments];
  const filterParts: string[] = [];
  const durStr = opts.durationSec.toFixed(3);

  const voiceLabels: string[] = [];
  allVoiceSegments.forEach((seg, idx) => {
    const inputIdx = seg.role === 'camera'
      ? (seg.assetId && opts.cameraSources?.has(seg.assetId) ? cameraInputs.get(seg.assetId) : camInputIdx)
      : seg.role === 'recording' ? recordingInputs.get(seg.assetId ?? '') : voiInputIdx;
    if (inputIdx === undefined || inputIdx === null) return;
    const label = `vseg${idx}`;
    const delayMs = Math.round(seg.start * 1000);
    const rate = normalizePlaybackRate(seg.playbackRate);
    const tempoFilter = rate === 1 ? '' :
      rate > 2 ? ',atempo=2,atempo=' + rate / 2 :
      rate < .5 ? ',atempo=0.5,atempo=' + rate * 2 :
      ',atempo=' + rate;
    const gainFilter = seg.gain === undefined || seg.gain === 1 ? '' : ',volume=' + seg.gain.toFixed(3);
    const delayFilter = delayMs > 0 ? `,adelay=${delayMs}|${delayMs}` : '';
    filterParts.push(
      `[${inputIdx}:a]atrim=start=${seg.sourceStart.toFixed(3)}:duration=${(seg.duration * rate).toFixed(3)},asetpts=PTS-STARTPTS${tempoFilter},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo${gainFilter}${delayFilter}[${label}]`,
    );
    voiceLabels.push(`[${label}]`);
  });

  const hasVoice = voiceLabels.length > 0;
  if (hasVoice) {
    if (voiceLabels.length === 1) {
      filterParts.push(
        `${voiceLabels[0]}apad=whole_dur=${durStr},atrim=0:${durStr}[voice]`,
      );
    } else {
      filterParts.push(
        `${voiceLabels.join('')}amix=inputs=${voiceLabels.length}:duration=longest:normalize=0,apad=whole_dur=${durStr},atrim=0:${durStr}[voice]`,
      );
    }
  }

  if (useMusic && musicInputIdx !== null) {
    const vol = Math.max(0, Math.min(1, opts.musicVolume));
    filterParts.push(
      `[${musicInputIdx}:a]atrim=0:${durStr},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${vol.toFixed(3)}[music_vol]`,
    );
    if (hasVoice) {
      filterParts.push(`[voice]asplit=2[voice_main][voice_sc]`);
      filterParts.push(
        `[music_vol][voice_sc]sidechaincompress=threshold=0.03:ratio=6:attack=50:release=300[music_ducked]`,
      );
      filterParts.push(
        `[voice_main][music_ducked]amix=inputs=2:duration=first:normalize=0,atrim=0:${durStr}[aout]`,
      );
    } else {
      filterParts.push(`[music_vol]atrim=0:${durStr}[aout]`);
    }
  } else if (hasVoice) {
    filterParts.push(`[voice]anull[aout]`);
  } else {
    filterParts.push(`anullsrc=r=48000:cl=stereo:d=${durStr}[aout]`);
  }

  args.push(
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    '0:v:0',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(opts.fps),
    '-s',
    `${opts.width}x${opts.height}`,
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    '-t',
    durStr,
    '-f',
    'mp4',
    opts.outputPartialPath,
  );

  return args;
}

async function probeHasAudio(ffmpegPath: string, filePath: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn(ffmpegPath, ['-hide_banner', '-i', filePath], { windowsHide: true });
    let stderr = '';
    const onAbort = () => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve(false);
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    proc.stderr?.on('data', (chunk: Buffer | string) => {
      if (stderr.length < 32_768) {
        stderr += chunk.toString();
      }
    });
    proc.on('error', () => {
      signal.removeEventListener('abort', onAbort);
      resolve(false);
    });
    proc.on('close', () => {
      signal.removeEventListener('abort', onAbort);
      resolve(/Stream #\d+:\d+.*:\s*Audio:/i.test(stderr));
    });
  });
}

async function loadPlaywrightModule(playwrightPath: string): Promise<{
  chromium: {
    launchPersistentContext: (
      userDataDir: string,
      options: Record<string, unknown>,
    ) => Promise<{
      route: (pattern: string, handler: (route: { request: () => { url: () => string }; continue: () => Promise<void>; abort: (reason?: string) => Promise<void> }) => Promise<void>) => Promise<void>;
      pages: () => Array<{
        goto: (url: string, opts?: Record<string, unknown>) => Promise<unknown>;
        waitForFunction: (fn: () => boolean, arg?: unknown, opts?: Record<string, unknown>) => Promise<unknown>;
        evaluate: <T, A>(fn: (arg: A) => T | Promise<T>, arg: A) => Promise<T>;
        screenshot: (opts: { type: 'jpeg' | 'png'; quality?: number }) => Promise<Buffer>;
      }>;
      newPage: () => Promise<{
        goto: (url: string, opts?: Record<string, unknown>) => Promise<unknown>;
        waitForFunction: (fn: () => boolean, arg?: unknown, opts?: Record<string, unknown>) => Promise<unknown>;
        evaluate: <T, A>(fn: (arg: A) => T | Promise<T>, arg: A) => Promise<T>;
        screenshot: (opts: { type: 'jpeg' | 'png'; quality?: number }) => Promise<Buffer>;
      }>;
      close: () => Promise<void>;
    }>;
  };
}> {
  const req = createRequire(import.meta.url);
  try {
    return req(playwrightPath);
  } catch (err) {
    if (err instanceof Error && (err as NodeJS.ErrnoException).code === 'ERR_REQUIRE_ESM') {
      return (await import(pathToFileURL(playwrightPath).href)) as never;
    }
    throw err;
  }
}

async function defaultRunExportPipeline(ctx: ExportPipelineContext): Promise<{ fileSize: number }> {
  const profileDir = path.join(ctx.jobDir, 'profile');
  const tmpDir = path.join(ctx.jobDir, 'tmp');
  await fs.promises.mkdir(profileDir, { recursive: true });
  await fs.promises.mkdir(tmpDir, { recursive: true });

  const cameraFile = ctx.media.camera?.filePath;
  const voiceoverFile = ctx.media.voiceover?.filePath;
  const musicFile = ctx.media.music?.filePath;

  const cameraHasAudio = cameraFile ? await probeHasAudio(ctx.ffmpegPath, cameraFile, ctx.signal) : false;
  if (ctx.signal.aborted) {
    throw new Error('导出任务已取消');
  }

  const cameraSources = new Map<string, { path: string; hasAudio: boolean }>();
  for (const [key, entry] of Object.entries(ctx.media)) {
    if (key.startsWith('camera-') && entry) {
      cameraSources.set(key.slice(7), {
        path: entry.filePath,
        hasAudio: await probeHasAudio(ctx.ffmpegPath, entry.filePath, ctx.signal),
      });
    }
  }
  if (ctx.signal.aborted) {
    throw new Error('导出任务已取消');
  }

  const recordingSources = new Map<string, { path: string; hasAudio: boolean }>();
  const recordingIds = new Set(ctx.project.clips.flatMap((clip) =>
    clip.track === 'screen_gap' && clip.screenRecordingId && clipAudioGain(clip) > 0 ? [clip.screenRecordingId] : []));
  for (const id of recordingIds) {
    const file = await resolveRecordingFile(ctx.recordingsDir, id);
    if (file) recordingSources.set(id, { path: file, hasAudio: await probeHasAudio(ctx.ffmpegPath, file, ctx.signal) });
  }
  ctx.signal.throwIfAborted();

  const ffmpegArgs = buildFfmpegArgs({
    durationSec: ctx.durationSec,
    fps: ctx.fps,
    width: ctx.width,
    height: ctx.height,
    cameraPath: cameraFile,
    cameraHasAudio,
    cameraSources,
    recordingSources,
    voiceoverPath: voiceoverFile,
    musicPath: musicFile,
    musicVolume: ctx.musicVolume,
    hasMusic: ctx.hasMusic,
    clips: ctx.project.clips,
    outputPartialPath: ctx.outputPartialPath,
  });

  const pw = await loadPlaywrightModule(ctx.playwrightPath);
  let browserContext: Awaited<ReturnType<typeof pw.chromium.launchPersistentContext>> | null = null;
  let ffmpegProc: ChildProcess | null = null;
  let ffmpegExitPromise: Promise<number> | null = null;
  let ffmpegStderr = '';

  const killFfmpeg = () => {
    if (ffmpegProc && !ffmpegProc.killed) {
      try {
        ffmpegProc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
  };

  const onAbort = () => {
    killFfmpeg();
    if (browserContext) {
      void browserContext.close().catch(() => undefined);
    }
  };
  ctx.signal.addEventListener('abort', onAbort, { once: true });

  try {
    ctx.onProgress({ status: 'rendering', progress: 0.02, stage: '正在启动无头渲染浏览器' });

    browserContext = await pw.chromium.launchPersistentContext(profileDir, {
      executablePath: ctx.chromePath,
      headless: true,
      viewport: { width: ctx.width, height: ctx.height },
      deviceScaleFactor: 1,
      args: [
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--autoplay-policy=no-user-gesture-required',
        '--mute-audio',
      ],
      env: {
        ...process.env,
        TEMP: tmpDir,
        TMP: tmpDir,
        TMPDIR: tmpDir,
      },
    });

    const allowedPrefix = `${ctx.baseUrl}/`;
    await browserContext.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.startsWith(allowedPrefix) || url.startsWith('data:') || url.startsWith('blob:')) {
        await route.continue();
      } else {
        await route.abort('blockedbyclient');
      }
    });

    const page = browserContext.pages()[0] ?? (await browserContext.newPage());
    const renderUrl = `${ctx.baseUrl}/export-render.html?jobId=${encodeURIComponent(ctx.jobId)}`;
    await page.goto(renderUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    await page.waitForFunction(
      () => {
        const w = window as unknown as { __exportRenderReady?: boolean; __exportRenderError?: string };
        if (w.__exportRenderError) throw new Error(w.__exportRenderError);
        return w.__exportRenderReady === true;
      },
      undefined,
      { timeout: 20_000 },
    );

    if (ctx.signal.aborted) throw new Error('导出任务已取消');

    ffmpegProc = spawn(ctx.ffmpegPath, ffmpegArgs, {
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    ffmpegProc.stdin?.on('error', () => {
      // ignore EPIPE when ffmpeg exits early; ffmpegExitPromise handles exit code
    });
    ffmpegProc.stderr?.on('data', (chunk: Buffer | string) => {
      if (ffmpegStderr.length < 16_384) {
        ffmpegStderr += chunk.toString();
      }
    });

    ffmpegExitPromise = new Promise<number>((resolve, reject) => {
      ffmpegProc!.on('error', reject);
      ffmpegProc!.on('close', (code) => resolve(code ?? 1));
    });

    const totalFrames = Math.max(1, Math.ceil(ctx.durationSec * ctx.fps));
    ctx.onProgress({
      status: 'rendering',
      progress: 0.05,
      stage: '正在逐帧渲染并编码',
      currentFrame: 0,
      totalFrames,
    });

    for (let frame = 0; frame < totalFrames; frame++) {
      if (ctx.signal.aborted) {
        throw new Error('导出任务已取消');
      }
      const playhead = Math.min(ctx.durationSec, frame / ctx.fps);
      await page.evaluate(async (t: number) => {
        const fn = (window as unknown as { __exportRenderFrame?: (sec: number) => Promise<void> }).__exportRenderFrame;
        if (typeof fn !== 'function') {
          throw new Error('导出渲染页未就绪');
        }
        await fn(t);
      }, playhead);

      const frameBuf = await page.screenshot({ type: 'jpeg', quality: 90 });
      if (ffmpegProc.stdin && !ffmpegProc.stdin.destroyed) {
        const ok = ffmpegProc.stdin.write(frameBuf);
        if (!ok) {
          await once(ffmpegProc.stdin, 'drain');
        }
      }

      if (frame % 6 === 0 || frame === totalFrames - 1) {
        const ratio = (frame + 1) / totalFrames;
        ctx.onProgress({
          status: 'rendering',
          progress: Math.round((0.05 + ratio * 0.85) * 1000) / 1000,
          stage: `正在渲染第 ${frame + 1}/${totalFrames} 帧`,
          currentFrame: frame + 1,
          totalFrames,
        });
      }
    }

    ctx.onProgress({ status: 'encoding', progress: 0.92, stage: '正在封装 MP4 音视频' });
    ffmpegProc.stdin?.end();
    const exitCode = await ffmpegExitPromise;
    if (exitCode !== 0) {
      throw new Error(`FFmpeg 编码失败（退出码 ${exitCode}）`);
    }

    const stat = await fs.promises.stat(ctx.outputPartialPath);
    if (!stat.isFile() || stat.size <= 0) {
      throw new Error('生成的 MP4 文件为空');
    }

    await fs.promises.rename(ctx.outputPartialPath, ctx.outputFinalPath);
    return { fileSize: stat.size };
  } finally {
    ctx.signal.removeEventListener('abort', onAbort);
    killFfmpeg();
    if (ffmpegExitPromise) {
      await Promise.race([
        ffmpegExitPromise.catch(() => 1),
        new Promise<void>((r) => setTimeout(r, 2000)),
      ]);
    }
    if (browserContext) {
      await browserContext.close().catch(() => undefined);
    }
    await safeUnlink(ctx.outputPartialPath);
    await safeRmDir(profileDir);
    await safeRmDir(tmpDir);
  }
}

function toStatusResponse(job: InternalExportJob): ExportJobStatusResponse {
  return {
    jobId: job.jobId,
    status: job.status,
    progress: job.progress,
    stage: job.stage,
    currentFrame: job.currentFrame,
    totalFrames: job.totalFrames,
    error: job.error,
    code: job.code,
    downloadUrl: job.status === 'completed' ? `/api/export/jobs/${job.jobId}/file` : undefined,
    fileName: job.status === 'completed' ? job.fileName : undefined,
    fileSize: job.fileSize,
    warnings: job.warnings,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

export function createExportMiddleware(options: ExportMiddlewareOptions) {
  const resolvedExportDir = path.resolve(options.exportDir);
  const resolvedRecordingsDir = path.resolve(options.recordingsDir);
  const resolvedImagesDir = options.imagesDir ? path.resolve(options.imagesDir) : null;
  const getEnv = options.getEnv ?? (() => process.env);
  const maxProjectJsonBytes = options.maxProjectJsonBytes ?? MAX_EXPORT_JSON_BYTES;
  const maxMediaBytes = options.maxMediaBytes ?? MAX_EXPORT_MEDIA_BYTES;
  const jobTimeoutMs = options.jobTimeoutMs ?? DEFAULT_JOB_TIMEOUT_MS;
  const fps = options.fps ?? EXPORT_FPS;
  const runPipeline = options.runExportPipeline ?? defaultRunExportPipeline;

  const jobs = new Map<string, InternalExportJob>();
  const queue: string[] = [];
  let runningJobId: string | null = null;

  const readEnvPath = (key: string): string => {
    const env = getEnv();
    return (env[key] ?? process.env[key] ?? '').trim();
  };

  const cleanupJobMediaDir = async (job: InternalExportJob): Promise<void> => {
    if (!EXPORT_JOB_ID_RE.test(job.jobId)) return;
    const expectedJobDir = path.resolve(resolvedExportDir, job.jobId);
    if (!expectedJobDir.startsWith(resolvedExportDir + path.sep)) return;
    if (path.resolve(job.jobDir) !== expectedJobDir) return;

    const expectedMediaDir = path.resolve(expectedJobDir, 'media');
    if (!expectedMediaDir.startsWith(expectedJobDir + path.sep)) return;

    const deadline = Date.now() + 500;
    while (job.activeMediaOps > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    if (job.activeMediaOps > 0) return;

    let stat: fs.Stats;
    try {
      stat = await fs.promises.lstat(expectedMediaDir);
    } catch {
      return;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) return;

    await safeRmDir(expectedMediaDir);
    job.media = {};
  };

  const pumpQueue = (): void => {
    if (runningJobId !== null) return;
    while (queue.length > 0) {
      const nextId = queue.shift()!;
      const job = jobs.get(nextId);
      if (!job || job.status !== 'queued') continue;

      runningJobId = nextId;
      const controller = new AbortController();
      job.abortController = controller;
      const timer = setTimeout(() => {
        controller.abort();
      }, jobTimeoutMs);

      const outputPartialPath = path.join(job.jobDir, 'output.mp4.partial');
      const outputFinalPath = path.join(job.jobDir, 'output.mp4');

      void (async () => {
        try {
          const result = await runPipeline({
            jobId: job.jobId,
            jobDir: job.jobDir,
            baseUrl: job.baseUrl!,
            recordingsDir: resolvedRecordingsDir,
            project: job.project,
            musicVolume: job.musicVolume,
            hasMusic: job.hasMusic,
            durationSec: job.durationSec,
            fps: job.fps,
            width: job.width,
            height: job.height,
            media: job.media,
            outputPartialPath,
            outputFinalPath,
            chromePath: readEnvPath('WORKBENCH_CHROME_PATH'),
            playwrightPath: readEnvPath('WORKBENCH_PLAYWRIGHT_PATH'),
            ffmpegPath: readEnvPath('WORKBENCH_FFMPEG_PATH'),
            signal: controller.signal,
            onProgress: (patch) => {
              if (job.status === 'cancelled') return;
              if (patch.status) job.status = patch.status;
              if (patch.progress !== undefined) job.progress = patch.progress;
              if (patch.stage !== undefined) job.stage = patch.stage;
              if (patch.currentFrame !== undefined) job.currentFrame = patch.currentFrame;
              if (patch.totalFrames !== undefined) job.totalFrames = patch.totalFrames;
              job.updatedAt = new Date().toISOString();
            },
          });

          if (controller.signal.aborted || job.status === 'cancelled') {
            await safeUnlink(outputPartialPath);
            await safeUnlink(outputFinalPath);
            await cleanupJobMediaDir(job);
            job.status = 'cancelled';
            job.stage = '已取消';
            job.updatedAt = new Date().toISOString();
          } else {
            await cleanupJobMediaDir(job);
            job.status = 'completed';
            job.progress = 1;
            job.stage = '导出完成';
            job.fileSize = result.fileSize;
            job.updatedAt = new Date().toISOString();
          }
        } catch (err) {
          await safeUnlink(outputPartialPath);
          await safeUnlink(outputFinalPath);
          await cleanupJobMediaDir(job);
          if (controller.signal.aborted && job.status === 'cancelled') {
            job.stage = '已取消';
          } else if (controller.signal.aborted) {
            job.status = 'failed';
            job.code = 'EXPORT_TIMEOUT';
            job.error = '导出超时，已中止并清理临时文件';
          } else {
            job.status = 'failed';
            job.code = 'EXPORT_FAILED';
            job.error = sanitizeExportErrorMessage(err);
          }
          job.updatedAt = new Date().toISOString();
        } finally {
          clearTimeout(timer);
          job.abortController = undefined;
          runningJobId = null;
          pumpQueue();
        }
      })();
      return;
    }
  };

  return async function exportMiddleware(
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): Promise<void> {
    const urlPath = (req.url ?? '').split('?')[0];
    if (urlPath !== '/api/export/jobs' && !urlPath.startsWith('/api/export/jobs/')) {
      next();
      return;
    }

    if (!isSameOriginRequest(req)) {
      sendJson(res, 403, { error: '仅允许同源本机请求', code: 'FORBIDDEN_ORIGIN' });
      return;
    }

    // POST /api/export/jobs
    if (urlPath === '/api/export/jobs') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Method Not Allowed' });
        return;
      }

      const ct = parseBaseMime(req.headers['content-type']);
      if (ct !== 'application/json') {
        sendJson(res, 415, { error: 'Content-Type 必须为 application/json', code: 'UNSUPPORTED_MEDIA_TYPE' });
        return;
      }

      const bodyResult = await readBoundedJsonBody(req, maxProjectJsonBytes);
      if (!bodyResult.ok) {
        sendJson(res, bodyResult.status, { error: bodyResult.error, code: bodyResult.code });
        return;
      }

      const raw = bodyResult.value as Record<string, unknown> | null;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !raw.project || typeof raw.project !== 'object') {
        sendJson(res, 400, { error: '请求缺少有效的 project 对象', code: 'INVALID_INPUT' });
        return;
      }

      const musicVolume = typeof raw.musicVolume === 'number' && Number.isFinite(raw.musicVolume)
        ? Math.max(0, Math.min(1, raw.musicVolume))
        : 0.25;
      const hasMusic = Boolean(raw.hasMusic);

      const rawProj = raw.project as Record<string, unknown>;
      const rawAssets = Array.isArray(rawProj.assets) ? rawProj.assets : [];
      for (const a of rawAssets) {
        if (a && typeof a === 'object' && typeof (a as { objectUrl?: unknown }).objectUrl === 'string' && (a as { objectUrl: string }).objectUrl.startsWith('blob:')) {
          sendJson(res, 400, { error: '提交的项目数据不应包含运行时 blob URL', code: 'BLOB_URL_FORBIDDEN' });
          return;
        }
      }

      const hasExplicitAspectRatio = rawProj.aspectRatio === '16:9' || rawProj.aspectRatio === '9:16';
      const sanitizedProject: ExportProjectPayload = {
        name: typeof rawProj.name === 'string' ? rawProj.name : '',
        aspectRatio: normalizeAspectRatio(rawProj.aspectRatio),
        ...(rawProj.captionStyle ? { captionStyle: normalizeCaptionStyle(rawProj.captionStyle) } : {}),
        assets: sanitizeMediaAssets(rawAssets),
        screenRecordings: Array.isArray(rawProj.screenRecordings)
          ? (rawProj.screenRecordings as ExportProjectPayload['screenRecordings'])
          : [],
        clips: Array.isArray(rawProj.clips) ? (rawProj.clips as TimelineClip[]) : [],
        plan: null,
        messages: [],
        preApplyClips: null,
      };
      const canvasSize = getCanvasSize(sanitizedProject.aspectRatio);
      const width = !hasExplicitAspectRatio && options.width !== undefined ? options.width : canvasSize.width;
      const height = !hasExplicitAspectRatio && options.height !== undefined ? options.height : canvasSize.height;

      const preflight = validateProjectForExport(sanitizedProject);
      if (!preflight.ok) {
        sendJson(res, 400, { error: preflight.error, code: preflight.code });
        return;
      }

      sanitizedProject.clips = sanitizedProject.clips.filter(clip => !clip.disabled);
      for (const clip of sanitizedProject.clips) {
        if (clip.track === 'screen_gap' && clip.screenRecordingId) {
          const exists = await resolveRecordingFile(resolvedRecordingsDir, clip.screenRecordingId);
          if (!exists) {
            sendJson(res, 400, {
              error: `录屏文件（${clip.label || clip.screenRecordingId}）在本地存储中不存在，请重新录制或关联后再导出。`,
              code: 'MISSING_RECORDING_FILE',
            });
            return;
          }
        }
        if (clip.pictureInPicture && clip.duration > 0) {
          const exists = await resolveRecordingFile(resolvedRecordingsDir, clip.pictureInPicture.screenRecordingId);
          if (!exists) {
            sendJson(res, 400, {
              error: `画中画关联的录屏文件（${clip.label || clip.pictureInPicture.screenRecordingId}）在本地存储中不存在，请重新录制或关联后再导出。`,
              code: 'MISSING_RECORDING_FILE',
            });
            return;
          }
        }
        if (resolvedImagesDir && clip.imageMotion && clip.duration > 0) {
          const found = await findImageFile(resolvedImagesDir, clip.imageMotion.imageId);
          if (!found) {
            sendJson(res, 400, {
              error: `图片动效（${clip.label || clip.imageMotion.displayName || clip.imageMotion.imageId}）关联的本地图片文件不存在或已删除，请重新上传后再导出。`,
              code: 'MISSING_IMAGE_FILE',
            });
            return;
          }
        }
      }

      const jobId = `exp_${crypto.randomBytes(8).toString('hex')}`;
      const jobDir = path.resolve(resolvedExportDir, jobId);
      if (!jobDir.startsWith(resolvedExportDir + path.sep)) {
        sendJson(res, 500, { error: '导出任务目录校验失败', code: 'INVALID_STORAGE_PATH' });
        return;
      }

      try {
        await fs.promises.mkdir(path.join(jobDir, 'media'), { recursive: true });
      } catch {
        sendJson(res, 500, { error: '无法创建导出任务目录', code: 'STORAGE_DIR_ERROR' });
        return;
      }

      const now = new Date().toISOString();
      const job: InternalExportJob = {
        jobId,
        jobDir,
        status: 'created',
        progress: 0,
        stage: '等待上传媒体素材',
        fileName: sanitizeDownloadFileName(
          hasExplicitAspectRatio
            ? `${sanitizedProject.name || 'export'}_${sanitizedProject.aspectRatio === '16:9' ? '16x9' : '9x16'}`
            : sanitizedProject.name || 'export',
        ),
        warnings: preflight.warnings,
        project: sanitizedProject,
        musicVolume,
        hasMusic,
        durationSec: preflight.durationSec,
        fps,
        width,
        height,
        media: {},
        activeMediaOps: 0,
        createdAt: now,
        updatedAt: now,
      };
      jobs.set(jobId, job);

      sendJson(res, 201, {
        jobId,
        status: job.status,
        width,
        height,
        fps,
        durationSec: job.durationSec,
        warnings: job.warnings,
        createdAt: now,
      });
      return;
    }

    // Parse sub-routes under /api/export/jobs/:id/...
    const rest = urlPath.slice('/api/export/jobs/'.length);
    const parts = rest.split('/');
    const jobId = parts[0] ?? '';
    if (!EXPORT_JOB_ID_RE.test(jobId)) {
      sendJson(res, 404, { error: '无效的导出任务 ID', code: 'INVALID_JOB_ID' });
      return;
    }

    const job = jobs.get(jobId);
    if (!job) {
      sendJson(res, 404, { error: '未找到对应的导出任务', code: 'JOB_NOT_FOUND' });
      return;
    }

    // /api/export/jobs/:id
    if (parts.length === 1) {
      if (req.method === 'GET') {
        sendJson(res, 200, toStatusResponse(job));
        return;
      }
      if (req.method === 'DELETE') {
        job.status = 'cancelled';
        job.stage = '已取消';
        job.updatedAt = new Date().toISOString();
        job.abortController?.abort();
        await safeRmDir(job.jobDir);
        jobs.delete(jobId);
        sendJson(res, 200, { jobId, status: 'cancelled' });
        return;
      }
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }

    // POST /api/export/jobs/:id/start
    if (parts.length === 2 && parts[1] === 'start') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Method Not Allowed' });
        return;
      }
      if (job.status !== 'created' && job.status !== 'uploading') {
        sendJson(res, 409, { error: `当前任务状态（${job.status}）不允许重复启动`, code: 'INVALID_STATE' });
        return;
      }

      const needsCamera = job.project.clips.some((c) => c.track === 'camera' && c.duration > 0);
      const needsVoiceover = job.project.clips.some((c) => c.track === 'voiceover' && c.duration > 0);
      if (
        needsCamera &&
        !job.media.camera &&
        job.project.clips.some(
          (c) =>
            c.track === 'camera' &&
            c.duration > 0 &&
            (!c.assetId || !job.media[`camera-${c.assetId}` as string as ExportMediaRole]),
        )
      ) {
        sendJson(res, 400, { error: '尚未上传出镜视频文件（camera）', code: 'MISSING_CAMERA_UPLOAD' });
        return;
      }
      if (needsVoiceover && !job.media.voiceover) {
        sendJson(res, 400, { error: '尚未上传旁白音频文件（voiceover）', code: 'MISSING_VOICEOVER_UPLOAD' });
        return;
      }
      if (job.hasMusic && !job.media.music) {
        sendJson(res, 400, { error: '已开启背景音乐但尚未上传音乐文件（music）', code: 'MISSING_MUSIC_UPLOAD' });
        return;
      }

      if (!options.runExportPipeline) {
        const missingVars: string[] = [];
        if (!readEnvPath('WORKBENCH_CHROME_PATH')) missingVars.push('WORKBENCH_CHROME_PATH');
        if (!readEnvPath('WORKBENCH_PLAYWRIGHT_PATH')) missingVars.push('WORKBENCH_PLAYWRIGHT_PATH');
        if (!readEnvPath('WORKBENCH_FFMPEG_PATH')) missingVars.push('WORKBENCH_FFMPEG_PATH');
        if (missingVars.length > 0) {
          sendJson(res, 503, {
            error: `导出服务未配置必需的本机工具路径：${missingVars.join(', ')}`,
            code: 'EXPORT_TOOLS_NOT_CONFIGURED',
          });
          return;
        }
      }

      const localPort = req.socket?.localPort;
      if (!localPort || !Number.isFinite(localPort)) {
        sendJson(res, 500, { error: '无法确定本地服务端口', code: 'PORT_UNAVAILABLE' });
        return;
      }

      job.baseUrl = `http://127.0.0.1:${localPort}`;
      job.status = 'queued';
      job.stage = runningJobId ? '排队等待前一个导出任务完成' : '准备开始渲染';
      job.updatedAt = new Date().toISOString();
      queue.push(jobId);
      pumpQueue();

      sendJson(res, 202, { jobId: job.jobId, status: job.status, progress: job.progress });
      return;
    }

    // POST /api/export/jobs/:id/cancel
    if (parts.length === 2 && parts[1] === 'cancel') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Method Not Allowed' });
        return;
      }
      if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
        sendJson(res, 200, { jobId, status: job.status });
        return;
      }
      job.status = 'cancelled';
      job.stage = '已取消';
      job.updatedAt = new Date().toISOString();
      job.abortController?.abort();
      sendJson(res, 200, { jobId, status: 'cancelled' });
      return;
    }

    // GET /api/export/jobs/:id/state (for headless render page)
    if (parts.length === 2 && parts[1] === 'state') {
      if (req.method !== 'GET') {
        sendJson(res, 405, { error: 'Method Not Allowed' });
        return;
      }
      const hydratedAssets = job.project.assets.map((asset) => {
        if (asset.role === 'camera') {
          if (job.media[`camera-${asset.id}` as string as ExportMediaRole]) {
            return { ...asset, objectUrl: `/api/export/jobs/${jobId}/media/camera-${asset.id}` };
          }
          if (job.media.camera) {
            return { ...asset, objectUrl: `/api/export/jobs/${jobId}/media/camera` };
          }
        }
        if (asset.role === 'voiceover' && job.media.voiceover) {
          return { ...asset, objectUrl: `/api/export/jobs/${jobId}/media/voiceover` };
        }
        return asset;
      });
      sendJson(res, 200, {
        jobId,
        project: {
          ...job.project,
          assets: hydratedAssets,
        },
      });
      return;
    }

    // GET / HEAD /api/export/jobs/:id/file
    if (parts.length === 2 && parts[1] === 'file') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { error: 'Method Not Allowed' });
        return;
      }
      if (job.status !== 'completed') {
        sendJson(res, 409, { error: '导出尚未完成，暂无可下载文件', code: 'NOT_READY' });
        return;
      }
      const outputPath = path.resolve(job.jobDir, 'output.mp4');
      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(outputPath);
      } catch {
        sendJson(res, 404, { error: '导出的 MP4 文件不存在', code: 'FILE_NOT_FOUND' });
        return;
      }
      if (!stat.isFile() || stat.size <= 0) {
        sendJson(res, 404, { error: '导出的 MP4 文件不存在', code: 'FILE_NOT_FOUND' });
        return;
      }
      try {
        const queryStr = (req.url ?? '').split('?')[1] ?? '';
        const isDownload = new URLSearchParams(queryStr).get('download') === '1';
        const disposition = buildContentDisposition(isDownload ? 'attachment' : 'inline', job.fileName);
        await serveFileWithRange(req, res, outputPath, 'video/mp4', stat.size, {
          'Content-Disposition': disposition,
        });
      } catch {
        if (!res.headersSent && !res.writableEnded) {
          sendJson(res, 500, { error: '读取导出文件失败', code: 'FILE_READ_ERROR' });
        } else if (!res.writableEnded) {
          res.end();
        }
      }
      return;
    }

    // PUT / GET / HEAD /api/export/jobs/:id/media/:role
    if (parts.length === 3 && parts[1] === 'media') {
      const role = parts[2] as ExportMediaRole;
      const isDynamicCameraRole =
        /^camera-[a-zA-Z0-9_-]{1,100}$/.test(parts[2] ?? '') &&
        job.project.assets.some((a) => a.role === 'camera' && a.id === (parts[2] ?? '').slice(7));
      if (role !== 'camera' && role !== 'voiceover' && role !== 'music' && !isDynamicCameraRole) {
        sendJson(res, 404, { error: '不支持的媒体角色', code: 'INVALID_MEDIA_ROLE' });
        return;
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        const media = job.media[role];
        if (!media) {
          sendJson(res, 404, { error: '未上传该角色媒体文件', code: 'MEDIA_NOT_FOUND' });
          return;
        }
        let stat: fs.Stats;
        try {
          stat = await fs.promises.stat(media.filePath);
        } catch {
          sendJson(res, 404, { error: '媒体文件读取失败', code: 'MEDIA_NOT_FOUND' });
          return;
        }
        if (!stat.isFile()) {
          sendJson(res, 404, { error: '媒体文件不存在', code: 'MEDIA_NOT_FOUND' });
          return;
        }
        job.activeMediaOps += 1;
        try {
          await serveFileWithRange(req, res, media.filePath, media.mimeType, stat.size);
        } catch {
          if (!res.headersSent && !res.writableEnded) {
            sendJson(res, 500, { error: '媒体文件读取失败', code: 'MEDIA_READ_ERROR' });
          } else if (!res.writableEnded) {
            res.end();
          }
        } finally {
          job.activeMediaOps = Math.max(0, job.activeMediaOps - 1);
        }
        return;
      }

      if (req.method !== 'PUT') {
        sendJson(res, 405, { error: 'Method Not Allowed' });
        return;
      }

      if (job.status !== 'created' && job.status !== 'uploading') {
        sendJson(res, 409, { error: '任务已开始或结束，无法继续上传媒体', code: 'INVALID_STATE' });
        return;
      }

      const baseMime = parseBaseMime(req.headers['content-type']) || 'application/octet-stream';
      const ext = ALLOWED_MEDIA_MIME_EXT[baseMime] ?? '.bin';
      const contentLength = Number(req.headers['content-length']);
      if (Number.isFinite(contentLength) && contentLength > maxMediaBytes) {
        sendJson(res, 413, { error: '媒体文件超过体积上限', code: 'PAYLOAD_TOO_LARGE' });
        return;
      }
      if (Number.isFinite(contentLength) && contentLength === 0) {
        sendJson(res, 400, { error: '媒体内容为空', code: 'EMPTY_BODY' });
        return;
      }

      const mediaDir = path.join(job.jobDir, 'media');
      const tmpPath = path.resolve(mediaDir, `.tmp-${role}-${crypto.randomBytes(4).toString('hex')}`);
      const finalPath = path.resolve(mediaDir, `${role}${ext}`);
      if (!tmpPath.startsWith(mediaDir + path.sep) || !finalPath.startsWith(mediaDir + path.sep)) {
        sendJson(res, 500, { error: '媒体存储路径校验失败', code: 'INVALID_STORAGE_PATH' });
        return;
      }

      job.status = 'uploading';
      job.updatedAt = new Date().toISOString();

      await new Promise<void>((resolve) => {
        const ws = fs.createWriteStream(tmpPath);
        let totalBytes = 0;
        let settled = false;
        let completed = false;
        let wsFinished = false;

        const closeWs = (): Promise<void> =>
          new Promise((done) => {
            if (ws.closed) {
              done();
              return;
            }
            ws.once('close', () => done());
            ws.destroy();
          });

        const fail = async (status: number, error: string, code: string) => {
          if (settled) return;
          settled = true;
          await closeWs();
          await safeUnlink(tmpPath);
          if (!res.writableEnded && !res.destroyed) {
            if (status === 413) res.setHeader('Connection', 'close');
            sendJson(res, status, { error, code });
          }
          resolve();
        };

        ws.on('finish', () => {
          wsFinished = true;
        });

        ws.on('close', async () => {
          if (settled || !wsFinished) return;
          settled = true;
          try {
            await fs.promises.rename(tmpPath, finalPath);
            job.media[role] = {
              role,
              filePath: finalPath,
              mimeType: baseMime === 'application/octet-stream' ? (role === 'camera' || role.startsWith('camera-') ? 'video/mp4' : 'audio/mpeg') : baseMime,
              size: totalBytes,
            };
            job.updatedAt = new Date().toISOString();
            sendJson(res, 200, {
              jobId,
              role,
              mimeType: job.media[role]!.mimeType,
              fileSize: totalBytes,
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
          if (totalBytes > maxMediaBytes) {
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

    sendJson(res, 404, { error: '未找到对应的导出接口路由', code: 'NOT_FOUND' });
  };
}
