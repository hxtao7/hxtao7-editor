import type { ScreenRecording } from '../types';

export const MAX_CAPTURE_DURATION_SEC = 180;
export const MAX_CAPTURE_BYTES = 95 * 1024 * 1024; // 95 MB，低于服务端 100 MB 上限

const PREFERRED_MIME_TYPES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4',
];

export function isScreenCaptureSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function pickSupportedRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  for (const mime of PREFERRED_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

export function describeDisplayCaptureError(err: unknown): string {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  switch (name) {
    case 'NotAllowedError':
      return '已取消屏幕共享，或浏览器/系统未授予录屏权限。';
    case 'AbortError':
      return '录屏共享选择已取消。';
    case 'NotFoundError':
      return '未找到可用的屏幕、窗口或标签页共享源。';
    case 'NotSupportedError':
      return '当前浏览器或运行环境不支持屏幕录制，可使用左侧「导入本地录屏」。';
    case 'NotReadableError':
      return '无法读取所选共享画面，可能受系统权限限制或正在被占用。';
    default:
      return `录屏启动失败：${err instanceof Error ? err.message : String(err)}`;
  }
}

export function probeVideoBlobDuration(blob: Blob, fallbackSeconds = 0): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.preload = 'metadata';
    let done = false;

    const finish = (dur: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.ontimeupdate = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      if (Number.isFinite(dur) && dur > 0) {
        resolve(Math.round(dur * 100) / 100);
      } else {
        resolve(Math.max(0, Math.round(fallbackSeconds * 100) / 100));
      }
    };

    const timer = window.setTimeout(() => finish(fallbackSeconds), 2500);

    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        finish(video.duration);
        return;
      }
      // Chrome MediaRecorder 生成的 WebM 可能暂报 Infinity，触发一次 seek 以解析真实时长
      if (video.duration === Infinity) {
        video.ontimeupdate = () => {
          video.ontimeupdate = null;
          finish(video.duration);
        };
        try {
          video.currentTime = 1e10;
        } catch {
          finish(fallbackSeconds);
        }
      } else {
        finish(fallbackSeconds);
      }
    };

    video.onerror = () => finish(fallbackSeconds);
    video.src = url;
  });
}

function inferVideoMimeFromFile(file: File): string {
  if (file.type && file.type.startsWith('video/')) {
    return file.type.split(';')[0].trim().toLowerCase();
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.ogv')) return 'video/ogg';
  return '';
}

export async function uploadScreenRecording(
  blob: Blob,
  options: { name: string; duration: number; mimeType?: string; signal?: AbortSignal },
): Promise<ScreenRecording> {
  const mimeType = (options.mimeType || blob.type || 'video/webm').split(';')[0].trim().toLowerCase();
  const res = await fetch('/api/recordings', {
    method: 'POST',
    headers: {
      'Content-Type': mimeType,
    },
    body: blob,
    signal: options.signal,
  });

  let data: {
    id?: string;
    fileName?: string;
    mimeType?: string;
    fileSize?: number;
    error?: string;
  } = {};
  try {
    data = (await res.json()) as typeof data;
  } catch {
    // ignore non-JSON
  }

  if (!res.ok || !data.id || !data.fileName) {
    throw new Error(data.error || `保存录屏失败（HTTP ${res.status}）`);
  }

  return {
    id: data.id,
    name: options.name,
    fileName: data.fileName,
    mimeType: data.mimeType || mimeType,
    fileSize: typeof data.fileSize === 'number' ? data.fileSize : blob.size,
    duration: Math.max(0, Math.round(options.duration * 100) / 100),
    createdAt: new Date().toISOString(),
  };
}

export async function importLocalScreenFile(file: File, signal?: AbortSignal): Promise<ScreenRecording> {
  const mimeType = inferVideoMimeFromFile(file);
  if (!mimeType) {
    throw new Error('仅支持导入视频文件（webm / mp4 / mkv / mov / ogv）。');
  }
  if (file.size <= 0) {
    throw new Error('所选视频文件为空，无法导入。');
  }
  if (file.size > 100 * 1024 * 1024) {
    throw new Error('本地录屏文件超过 100 MB 上限，请先裁剪后再导入。');
  }
  const duration = await probeVideoBlobDuration(file, 0);
  const baseName = file.name.replace(/\.[^.]+$/, '') || '本地录屏';
  return uploadScreenRecording(file, {
    name: baseName,
    duration,
    mimeType,
    signal,
  });
}
