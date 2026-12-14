import type { TranscriptionResult } from '../server/transcriptionApi';

export interface TranscriptionStatusResponse {
  ready: boolean;
  error?: string;
}

const EXT_TO_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.ogv': 'video/ogg',
  '.avi': 'video/x-msvideo',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.weba': 'audio/webm',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
};

export function resolveMediaContentType(file: Pick<File, 'name' | 'type'>): string {
  const raw = (file.type ?? '').split(';')[0].trim().toLowerCase();
  if (raw && (raw.startsWith('video/') || raw.startsWith('audio/'))) {
    return raw;
  }
  const match = /\.([a-z0-9]+)$/i.exec(file.name);
  if (match) {
    const mapped = EXT_TO_MIME[`.${match[1].toLowerCase()}`];
    if (mapped) return mapped;
  }
  return 'application/octet-stream';
}

export async function fetchTranscriptionStatus(signal?: AbortSignal): Promise<TranscriptionStatusResponse> {
  const res = await fetch('/api/transcription/status', { method: 'GET', signal });
  if (!res.ok) {
    throw new Error(`无法检查本机转写模型状态（HTTP ${res.status}）`);
  }
  const data = (await res.json()) as { ready?: unknown; error?: unknown };
  return {
    ready: Boolean(data.ready),
    error: typeof data.error === 'string' ? data.error : undefined,
  };
}

export async function requestLocalTranscription(
  file: Blob | File,
  signal?: AbortSignal,
): Promise<TranscriptionResult> {
  const contentType =
    file instanceof File
      ? resolveMediaContentType(file)
      : (file.type || 'application/octet-stream').split(';')[0].trim().toLowerCase();

  const res = await fetch('/api/transcription', {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: file,
    signal,
  });

  const data = (await res.json().catch(() => ({}))) as Partial<TranscriptionResult> & {
    error?: string;
    code?: string;
  };

  if (!res.ok) {
    throw new Error(data.error || `本机转写失败（HTTP ${res.status}）`);
  }

  if (
    typeof data.formattedTranscript !== 'string' ||
    !Array.isArray(data.segments)
  ) {
    throw new Error('服务端返回的转写结果格式无效');
  }

  return {
    language: typeof data.language === 'string' ? data.language : '',
    duration: typeof data.duration === 'number' ? data.duration : 0,
    text: typeof data.text === 'string' ? data.text : '',
    formattedTranscript: data.formattedTranscript,
    segments: data.segments,
  };
}
