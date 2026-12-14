import type { TimelineClip } from '../types';
import { getTimelineLane } from './timelineEditing';

export const VIDEO_TRANSITIONS = [
  { id: 'push-in', label: '短推近', seconds: .32 },
  { id: 'focus-pull', label: '失焦切换', seconds: .4 },
  { id: 'side-wipe', label: '侧向擦入', seconds: .38 },
  { id: 'light-leak', label: '暖光扫过', seconds: .42 },
] as const;

export const MIN_TRANSITION_SECONDS = .16;
export const MAX_TRANSITION_SECONDS = .8;
export const TRANSITION_STEP = .02;
export const CLIP_PIP_PRESET = { id: 'clip-pip', label: '出镜缩到角落', seconds: .76 } as const;
export type VideoTransitionId = typeof VIDEO_TRANSITIONS[number]['id'] | typeof CLIP_PIP_PRESET.id;
export interface VideoTransition {
  id: VideoTransitionId;
  fromId: string;
  seconds: number;
}

interface Cut { from: TimelineClip; to: TimelineClip; time: number }

export function transitionPreset(id: VideoTransitionId) {
  return id === CLIP_PIP_PRESET.id ? CLIP_PIP_PRESET : VIDEO_TRANSITIONS.find(preset => preset.id === id)!;
}

export function readVideoTransition(input: unknown): VideoTransition | undefined {
  const value = input as Partial<VideoTransition> | undefined;
  if (!value || (value.id !== CLIP_PIP_PRESET.id && !VIDEO_TRANSITIONS.some(item => item.id === value.id)) ||
      typeof value.fromId !== 'string' || !value.fromId || value.fromId.length > 160 ||
      typeof value.seconds !== 'number' || !Number.isFinite(value.seconds)) return;
  return { id: value.id!, fromId: value.fromId, seconds: Math.max(MIN_TRANSITION_SECONDS, Math.min(MAX_TRANSITION_SECONDS, value.seconds)) };
}

const isShot = (clip: TimelineClip) => !clip.disabled && (clip.track === 'camera' || (clip.track === 'screen_gap' && Boolean(clip.screenRecordingId)));
function isCut(from: TimelineClip, to: TimelineClip) {
  return from.id !== to.id && isShot(from) && isShot(to) &&
    Math.abs(from.start + from.duration - to.start) <= .01800001;
}

export function findVideoCut(clips: TimelineClip[], cursor: number, selectedId?: string | null): Cut | undefined {
  const shots = clips.filter(isShot);
  const cuts = shots.flatMap(to => shots.filter(from => isCut(from, to)).map(from => ({ from, to, time: to.start })));
  const near = cuts.filter(cut => Math.abs(cut.time - cursor) <= 1.8);
  const related = cuts.filter(cut => cut.from.id === selectedId || cut.to.id === selectedId);
  const choices = near.length ? near : related;
  return choices.sort((a, b) => Math.abs(a.time - cursor) - Math.abs(b.time - cursor) ||
    Number(b.from.id === selectedId || b.to.id === selectedId) - Number(a.from.id === selectedId || a.to.id === selectedId) ||
    Math.abs(getTimelineLane(a.from) - getTimelineLane(a.to)) - Math.abs(getTimelineLane(b.from) - getTimelineLane(b.to)) ||
    getTimelineLane(a.to) - getTimelineLane(b.to))[0];
}

export function transitionRanges(clips: TimelineClip[]) {
  const byId = new Map(clips.map(clip => [clip.id, clip]));
  return clips.flatMap(to => {
    const spec = to.transitionIn;
    if (!spec) return [];
    const from = byId.get(spec.fromId);
    if (!from || !isCut(from, to)) return [];
    const maxSeconds = Math.floor(Math.min(MAX_TRANSITION_SECONDS, from.duration, to.duration) * 100 + 1e-6) / 100;
    const seconds = Math.min(spec.seconds, maxSeconds);
    if (seconds < MIN_TRANSITION_SECONDS) return [];
    const anchored = spec.id === CLIP_PIP_PRESET.id;
    const start = anchored ? to.start : to.start - seconds / 2;
    return [{ from, to, spec, seconds, maxSeconds, start, end: start + seconds, anchored }];
  });
}

export type TransitionRange = ReturnType<typeof transitionRanges>[number];

export function resizeTransitionSeconds(seconds: number, maxSeconds: number) {
  return Math.min(maxSeconds, Math.max(MIN_TRANSITION_SECONDS, Math.round(seconds * 100) / 100));
}

export function transitionWindow(clips: TimelineClip[], cursor: number, preload = 0) {
  return transitionRanges(clips)
    .filter(range => cursor >= range.start - preload && cursor < range.end)
    .sort((a, b) => Math.abs(a.to.start - cursor) - Math.abs(b.to.start - cursor))
    .map(range => ({ ...range, active: cursor >= range.start, progress: clamp((cursor - range.start) / range.seconds) }))[0];
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const smooth = (n: number) => {
  const t = clamp(n);
  return t * t * (3 - 2 * t);
};

export function clipPipFrame(progress: number) {
  const shrink = smooth(progress / .56);
  const size = 1 - shrink * .75;
  return { size, x: shrink * .71, y: shrink * .7, shrink, opacity: 1 - smooth((progress - .75) / .25) };
}

// Uses the motion patterns documented in the HyperFrames transition catalog.
export function transitionFrame(id: VideoTransitionId, time: number) {
  const p = clamp(time);
  const peak = Math.sin(Math.PI * p);
  const after = smooth((p - .34) / .32);
  const frame = {
    outgoing: { scale: 1, blur: 0 },
    incoming: { scale: 1, blur: 0, opacity: after, reveal: 1 },
    light: 0,
  };
  if (id === 'push-in') {
    frame.outgoing = { scale: 1 + .13 * smooth(p / .57), blur: .8 * peak };
    frame.incoming = { ...frame.incoming, scale: 1 + .115 * (1 - smooth((p - .34) / .66)), blur: .6 * peak };
  } else if (id === 'focus-pull') {
    frame.outgoing = { scale: 1 + .045 * peak, blur: 1.55 * peak };
    frame.incoming = { ...frame.incoming, blur: 1.55 * peak, scale: 1 + .045 * peak };
  } else if (id === 'side-wipe') {
    frame.incoming = { ...frame.incoming, opacity: 1, reveal: smooth(p) };
  } else {
    frame.incoming.opacity = smooth((p - .4) / .2);
    frame.light = .79 * Math.pow(peak, 2.5);
  }
  return frame;
}
