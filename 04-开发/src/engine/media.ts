import type { MediaAsset, AssetRole } from '../types';
import { uid } from './localPlanGenerator';
import { resolveMediaContentType } from './transcriptionClient';

export function projectMediaKind(asset: Pick<MediaAsset, 'role' | 'mimeType' | 'fileName'>): 'video' | 'audio' {
  const mime = resolveMediaContentType({ name: asset.fileName, type: asset.mimeType });
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return asset.role === 'camera' ? 'video' : 'audio';
}

function probeDuration(url: string, isVideo: boolean): Promise<number> {
  return new Promise((resolve) => {
    const el = document.createElement(isVideo ? 'video' : 'audio');
    el.preload = 'metadata';
    const timer = window.setTimeout(() => finish(0), 15000);
    function finish(duration: number) {
      window.clearTimeout(timer);
      el.onloadedmetadata = null;
      el.onerror = null;
      el.removeAttribute('src');
      el.load();
      resolve(duration);
    }
    el.onloadedmetadata = () => finish(Number.isFinite(el.duration) ? el.duration : 0);
    el.onerror = () => finish(0);
    el.src = url;
  });
}

export async function readMediaWaveform(file: File, bars = 120): Promise<number[]> {
  const flat = Array.from({ length: bars }, (_, i) => 0.25 + 0.2 * Math.abs(Math.sin(i * 0.7)));
  if (file.size > 80 * 1024 * 1024) return flat;
  let ctx: AudioContext | undefined;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new Ctx();
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const data = buf.getChannelData(0);
    const step = Math.floor(data.length / bars) || 1;
    const out: number[] = [];
    for (let i = 0; i < bars; i++) {
      let max = 0;
      for (let j = i * step; j < Math.min((i + 1) * step, data.length); j += 64) max = Math.max(max, Math.abs(data[j]));
      out.push(max);
    }
    const peak = Math.max(...out, 0.001);
    return out.map((v) => Math.max(0.05, v / peak));
  } catch {
    return flat;
  } finally {
    void ctx?.close().catch(() => undefined);
  }
}

export async function readMediaMetadata(file: File, role: AssetRole, existingId?: string): Promise<MediaAsset> {
  const objectUrl = URL.createObjectURL(file);
  const duration = await probeDuration(objectUrl, file.type.startsWith('video/') || role === 'camera');
  return {
    id: existingId ?? uid('asset'),
    role,
    name: file.name.replace(/\.[^.]+$/, ''),
    fileName: file.name,
    fileSize: file.size,
    mimeType: file.type,
    lastModified: file.lastModified,
    duration,
    objectUrl,
    waveform: [],
    relinkStatus: 'ready',
  };
}

export async function readMediaFile(file: File, role: AssetRole, existingId?: string): Promise<MediaAsset> {
  const asset = await readMediaMetadata(file, role, existingId);
  return { ...asset, waveform: await readMediaWaveform(file) };
}

export function fmtTime(t: number): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const cs = Math.floor((s * 10) % 10);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${cs}`;
}

export function fmtFrameTime(seconds: number, fps: number): string {
  const frames = Math.floor(Math.max(0, seconds) * fps + 1e-7);
  const minutes = Math.floor(frames / (60 * fps));
  const wholeSeconds = Math.floor(frames / fps) % 60;
  return [minutes, wholeSeconds, frames % fps].map(part => String(part).padStart(2, '0')).join(':');
}

export function fmtSize(n: number): string {
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
}
