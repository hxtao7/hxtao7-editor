import { clipPlaybackRate } from './timelineEditing';
import type { TimelineClip } from '../types';

export interface ScreenFocusPreset {
  zoom: number;
  lead: number;
  hold: number;
  release: number;
  ripple: boolean;
}

export interface ScreenFocus extends ScreenFocusPreset {
  x: number;
  y: number;
  sourceTime: number;
}

export const DEFAULT_SCREEN_FOCUS: ScreenFocusPreset = {
  zoom: 1.42, lead: .45, hold: 1.3, release: .62, ripple: true,
};

const bound = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const smooth = (value: number) => value * value * (3 - 2 * value);

export function readScreenFocus(value: unknown): ScreenFocus | undefined {
  if (!value || typeof value !== 'object') return;
  const data = value as ScreenFocus;
  if (![data.x, data.y, data.sourceTime, data.zoom, data.lead, data.hold, data.release].every(Number.isFinite)) return;
  return {
    x: bound(data.x, 0, 1), y: bound(data.y, 0, 1), sourceTime: Math.max(0, data.sourceTime),
    zoom: bound(data.zoom, 1, 2.5), lead: bound(data.lead, .1, 2),
    hold: bound(data.hold, 0, 6), release: bound(data.release, .1, 2), ripple: data.ripple !== false,
  };
}

export function readScreenFocusPoints(value: unknown): ScreenFocus[] | undefined {
  if (!Array.isArray(value)) return;
  const points = value.map(readScreenFocus).filter((point): point is ScreenFocus => point !== undefined);
  return points.length ? points.sort((a, b) => a.sourceTime - b.sourceTime) : undefined;
}

export function screenFocusPoints(clip: TimelineClip): ScreenFocus[] {
  return clip.screenFocusPoints?.length ? clip.screenFocusPoints : clip.screenFocus ? [clip.screenFocus] : [];
}

export function screenFocusCue(clip: TimelineClip, focus: ScreenFocus): number | undefined {
  const offset = (focus.sourceTime - (clip.sourceStart ?? 0)) / clipPlaybackRate(clip);
  return offset >= 0 && offset < clip.duration ? clip.start + offset : undefined;
}

export function containedVideoBox(viewAspect: number, videoAspect: number) {
  const width = Math.min(1, videoAspect / viewAspect);
  const height = Math.min(1, viewAspect / videoAspect);
  return { x: (1 - width) / 2, y: (1 - height) / 2, width, height };
}

/** A camera transform on one wrapper keeps the recorded click and ripple together. */
export function evaluateScreenFocus(clip: TimelineClip, time: number, viewAspect: number, videoAspect: number, mediaScale = 1) {
  if (time < clip.start || time >= clip.start + clip.duration) return;
  const active = screenFocusPoints(clip).map(readScreenFocus).reverse().find(point => {
    if (!point) return false;
    const cue = screenFocusCue(clip, point);
    return cue !== undefined && time >= cue - point.lead && time < cue + point.hold + point.release;
  });
  if (!active) return;
  const focus = active;
  const cue = clip.start + (focus.sourceTime - (clip.sourceStart ?? 0)) / clipPlaybackRate(clip);
  const start = Math.max(clip.start, cue - focus.lead);

  const amount = time < cue
    ? (time - start) / (cue - start)
    : 1 - Math.max(0, (time - cue - focus.hold) / focus.release);
  const scale = 1 + (focus.zoom - 1) * smooth(bound(amount, 0, 1));
  const box = containedVideoBox(viewAspect, videoAspect);
  const x = .5 + (box.x + box.width * focus.x - .5) * mediaScale;
  const y = .5 + (box.y + box.height * focus.y - .5) * mediaScale;
  const translateX = bound(.55 - x * scale, 1 - scale, 0);
  const translateY = bound(.58 - y * scale, 1 - scale, 0);
  const rings = focus.ripple ? [0, .06].flatMap((delay, index) => {
    const phase = (time - cue - delay) / .34;
    return phase >= 0 && phase < 1
      ? [{ scale: 1 + 2.55 * (1 - (1 - phase) ** 2), opacity: (index ? .55 : .95) * (1 - phase ** 2) }]
      : [];
  }) : [];
  return { transform: `translate(${100 * translateX}%, ${100 * translateY}%) scale(${scale})`, x, y, rings };
}
