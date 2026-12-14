import type { ImageMotionClipData, ImageMotionFocusPoint } from '../types';

export const IMAGE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
export const MAX_IMAGE_CLIENT_BYTES = 12 * 1024 * 1024; // 12 MB
export const DEFAULT_IMAGE_MOTION_DURATION = 6;
export const DEFAULT_FOCUS_ZOOM = 2.0;
export const DEFAULT_FOCUS_HOLD_SEC = 1.2;

const ALLOWED_CLIENT_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const IMAGE_FILE_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export function resolveImageContentType(file: Pick<File, 'type' | 'name'>): string | undefined {
  const mime = file.type.split(';')[0].trim().toLowerCase();
  if (ALLOWED_CLIENT_MIME.has(mime)) return mime;
  if (mime && mime !== 'application/octet-stream') return undefined;
  return IMAGE_FILE_TYPES[file.name.match(/\.([a-z]+)$/i)?.[1].toLowerCase() ?? ''];
}

const INTRO_HOLD_SEC = 0.45;
const MOVE_SEC = 0.65;
const OUTRO_MOVE_SEC = 0.65;
const OUTRO_HOLD_SEC = 0.35;

export function getImageUrl(id: string): string {
  return `/api/images/${encodeURIComponent(id)}`;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeInOutCubic(t: number): number {
  const u = clamp(t, 0, 1);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

export function isValidFocusPoint(pt: unknown): pt is ImageMotionFocusPoint {
  if (!pt || typeof pt !== 'object' || Array.isArray(pt)) return false;
  const o = pt as Record<string, unknown>;
  if (typeof o.id !== 'string' || !o.id.trim()) return false;
  if (typeof o.x !== 'number' || !Number.isFinite(o.x) || o.x < 0 || o.x > 1) return false;
  if (typeof o.y !== 'number' || !Number.isFinite(o.y) || o.y < 0 || o.y > 1) return false;
  if (typeof o.label !== 'string') return false;
  if (o.zoom !== undefined && (typeof o.zoom !== 'number' || !Number.isFinite(o.zoom) || o.zoom < 1 || o.zoom > 5)) {
    return false;
  }
  if (
    o.holdSec !== undefined &&
    (typeof o.holdSec !== 'number' || !Number.isFinite(o.holdSec) || o.holdSec < 0.1 || o.holdSec > 20)
  ) {
    return false;
  }
  return true;
}

export function isValidImageMotion(data: unknown): data is ImageMotionClipData {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const o = data as Record<string, unknown>;
  if (typeof o.imageId !== 'string' || !IMAGE_ID_RE.test(o.imageId)) return false;
  if (typeof o.width !== 'number' || !Number.isFinite(o.width) || o.width <= 0) return false;
  if (typeof o.height !== 'number' || !Number.isFinite(o.height) || o.height <= 0) return false;
  if (typeof o.displayName !== 'string') return false;
  if (!Array.isArray(o.focusPoints) || o.focusPoints.length > 3) return false;
  return o.focusPoints.every(isValidFocusPoint);
}

export function computeImageMotionDuration(focusPoints: ImageMotionFocusPoint[]): number {
  if (focusPoints.length === 0) return DEFAULT_IMAGE_MOTION_DURATION;
  let total = INTRO_HOLD_SEC + OUTRO_MOVE_SEC + OUTRO_HOLD_SEC;
  for (const pt of focusPoints) {
    const hold = clamp(pt.holdSec ?? DEFAULT_FOCUS_HOLD_SEC, 0.3, 6);
    total += MOVE_SEC + hold;
  }
  return Math.max(2, Math.round(total * 100) / 100);
}

export interface ImageMotionFrameState {
  centerX: number;
  centerY: number;
  zoom: number;
  activeIndex: number | null;
  activePoint: ImageMotionFocusPoint | null;
  annotationOpacity: number;
  phase: 'intro' | 'move' | 'hold' | 'outro';
}

interface MotionSegment {
  phase: 'intro' | 'move' | 'hold' | 'outro';
  dur: number;
  fromX: number;
  fromY: number;
  fromZoom: number;
  toX: number;
  toY: number;
  toZoom: number;
  idx: number | null;
}

/** 确定性时间函数：单片段预览与无头导出共用 */
export function evaluateImageMotionAt(
  data: ImageMotionClipData,
  localTime: number,
  clipDuration: number,
): ImageMotionFrameState {
  const points = data.focusPoints ?? [];
  if (points.length === 0) {
    return {
      centerX: 0.5,
      centerY: 0.5,
      zoom: 1,
      activeIndex: null,
      activePoint: null,
      annotationOpacity: 0,
      phase: 'intro',
    };
  }

  const segments: MotionSegment[] = [
    {
      phase: 'intro',
      dur: INTRO_HOLD_SEC,
      fromX: 0.5,
      fromY: 0.5,
      fromZoom: 1,
      toX: 0.5,
      toY: 0.5,
      toZoom: 1,
      idx: null,
    },
  ];

  let prevX = 0.5;
  let prevY = 0.5;
  let prevZoom = 1;

  points.forEach((pt, idx) => {
    const targetX = clamp(pt.x, 0, 1);
    const targetY = clamp(pt.y, 0, 1);
    const targetZoom = clamp(pt.zoom ?? DEFAULT_FOCUS_ZOOM, 1.2, 3.5);
    const holdSec = clamp(pt.holdSec ?? DEFAULT_FOCUS_HOLD_SEC, 0.3, 6);

    segments.push({
      phase: 'move',
      dur: MOVE_SEC,
      fromX: prevX,
      fromY: prevY,
      fromZoom: prevZoom,
      toX: targetX,
      toY: targetY,
      toZoom: targetZoom,
      idx,
    });
    segments.push({
      phase: 'hold',
      dur: holdSec,
      fromX: targetX,
      fromY: targetY,
      fromZoom: targetZoom,
      toX: targetX,
      toY: targetY,
      toZoom: targetZoom,
      idx,
    });

    prevX = targetX;
    prevY = targetY;
    prevZoom = targetZoom;
  });

  segments.push({
    phase: 'outro',
    dur: OUTRO_MOVE_SEC,
    fromX: prevX,
    fromY: prevY,
    fromZoom: prevZoom,
    toX: 0.5,
    toY: 0.5,
    toZoom: 1,
    idx: null,
  });
  segments.push({
    phase: 'outro',
    dur: OUTRO_HOLD_SEC,
    fromX: 0.5,
    fromY: 0.5,
    fromZoom: 1,
    toX: 0.5,
    toY: 0.5,
    toZoom: 1,
    idx: null,
  });

  const nominalTotal = segments.reduce((sum, s) => sum + s.dur, 0);
  const safeClipDur = Math.max(0.1, Number.isFinite(clipDuration) ? clipDuration : nominalTotal);
  const clampedLocal = clamp(localTime, 0, safeClipDur);
  const nominalTime = (clampedLocal / safeClipDur) * nominalTotal;

  let acc = 0;
  let current = segments[segments.length - 1];
  let segProgress = 1;

  for (const seg of segments) {
    if (nominalTime <= acc + seg.dur || seg === segments[segments.length - 1]) {
      current = seg;
      segProgress = seg.dur > 0 ? clamp((nominalTime - acc) / seg.dur, 0, 1) : 1;
      break;
    }
    acc += seg.dur;
  }

  const eased = easeInOutCubic(segProgress);
  const centerX = lerp(current.fromX, current.toX, eased);
  const centerY = lerp(current.fromY, current.toY, eased);
  const zoom = lerp(current.fromZoom, current.toZoom, eased);

  let annotationOpacity = 0;
  if (current.phase === 'hold') {
    annotationOpacity = 1;
  } else if (current.phase === 'move') {
    annotationOpacity = segProgress > 0.7 ? (segProgress - 0.7) / 0.3 : 0;
  }

  const activePoint = current.idx !== null ? points[current.idx] ?? null : null;

  return {
    centerX,
    centerY,
    zoom,
    activeIndex: current.idx,
    activePoint,
    annotationOpacity,
    phase: current.phase,
  };
}

export async function probeImageDimensions(file: File): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          resolve({ width: img.naturalWidth, height: img.naturalHeight });
        } else {
          reject(new Error('无法读取图片有效宽高'));
        }
      };
      img.onerror = () => reject(new Error('图片解码失败，请确认文件未损坏'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function uploadImageFile(
  file: File,
  signal?: AbortSignal,
): Promise<{
  id: string;
  mimeType: string;
  fileSize: number;
  width: number;
  height: number;
  displayName: string;
}> {
  const mime = (file.type || '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_CLIENT_MIME.has(mime)) {
    throw new Error('仅支持 JPEG、PNG 或 WebP 格式图片（不支持 SVG）');
  }
  if (file.size <= 0) {
    throw new Error('图片文件为空');
  }
  if (file.size > MAX_IMAGE_CLIENT_BYTES) {
    throw new Error('图片文件超过 12MB 体积上限');
  }

  const { width, height } = await probeImageDimensions(file);
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const res = await fetch('/api/images', {
    method: 'POST',
    headers: { 'Content-Type': mime },
    body: file,
    signal,
  });

  if (!res.ok) {
    let errMsg = `上传图片失败（HTTP ${res.status}）`;
    try {
      const data = (await res.json()) as { error?: unknown };
      if (typeof data?.error === 'string' && data.error.trim()) {
        errMsg = data.error.trim();
      }
    } catch {
      // ignore
    }
    throw new Error(errMsg);
  }

  const data = (await res.json()) as { id: string; mimeType: string; fileSize: number };
  if (!data?.id || !IMAGE_ID_RE.test(data.id)) {
    throw new Error('服务端返回的图片 ID 无效');
  }

  return {
    id: data.id,
    mimeType: data.mimeType || mime,
    fileSize: data.fileSize || file.size,
    width,
    height,
    displayName: file.name || '未命名图片',
  };
}
