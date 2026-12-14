import type { TimelineClip } from '../types';

export interface OverlayTransform {
  x: number;
  y: number;
  scale: number;
}

export const DEFAULT_OVERLAY: OverlayTransform = { x: 0, y: 0, scale: 1 };

function within(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(Math.max(min, Math.min(max, value)) * 1000) / 1000
    : fallback;
}

export function normalizeOverlayTransform(input?: unknown): OverlayTransform {
  const value = (input && typeof input === 'object' ? input : {}) as Partial<OverlayTransform>;
  return {
    x: within(value.x, -96, 96, 0),
    y: within(value.y, -96, 96, 0),
    scale: within(value.scale, .25, 3, 1),
  };
}

export function readOverlayTransform(clip: TimelineClip, ratio: '16:9' | '9:16') {
  return normalizeOverlayTransform(clip.overlayTransforms?.[ratio]);
}

export function captionColor(value?: unknown) {
  return typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value) ? value : undefined;
}
