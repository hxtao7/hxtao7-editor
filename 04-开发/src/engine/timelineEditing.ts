import { TRACKS, type MotionPlaybackRange, type ProjectState, type TimelineClip, type TrackId } from '../types';

export const MAX_TIMELINE_LANE = 63;
export const DEFAULT_TIMELINE_LANES = TRACKS.length;

export function normalizeTimelineLane(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(MAX_TIMELINE_LANE, Math.round(value))) : 0;
}

const defaultTrackLanes: Record<TrackId, number> = {
  subtitle: 0, packaging: 1, pip: 2, camera: 3, screen_gap: 4, voiceover: 5,
};

export function getTimelineLane(clip: Pick<TimelineClip, 'lane' | 'track'>): number {
  return clip.lane !== undefined && Number.isFinite(clip.lane)
    ? normalizeTimelineLane(clip.lane)
    : defaultTrackLanes[clip.track] ?? 0;
}

export function clampLaneMove(lanes: number[], delta: number, lastLane: number): number {
  if (!lanes.length) return 0;
  return Math.max(-Math.min(...lanes), Math.min(lastLane - Math.max(...lanes), Math.round(delta)));
}

export type TimelinePositions = ReadonlyMap<string, { start: number; lane: number }>;

export function pasteTimelinePositions(sources: readonly TimelineClip[], existing: readonly TimelineClip[], playhead: number): TimelinePositions {
  if (!sources.length) return new Map();
  const firstStart = Math.min(...sources.map(clip => clip.start));
  const positions = sources.map(clip => ({
    clip, start: Math.max(0, playhead) + clip.start - firstStart, lane: getTimelineLane(clip),
  }));
  const fits = (delta: number) => positions.every(({ clip, start, lane }) => {
    const targetLane = lane + delta;
    return targetLane >= 0 && targetLane <= MAX_TIMELINE_LANE &&
      !existing.some(other => getTimelineLane(other) === targetLane &&
        Math.min(start + clip.duration, other.start + other.duration) - Math.max(start, other.start) > 1e-6);
  });
  let laneOffset = 0;
  if (!fits(0)) {
    for (let distance = 1; distance <= MAX_TIMELINE_LANE; distance++) {
      if (fits(-distance)) { laneOffset = -distance; break; }
      if (fits(distance)) { laneOffset = distance; break; }
    }
  }
  return new Map(positions.map(({ clip, start, lane }) => [clip.id, { start, lane: lane + laneOffset }]));
}

export const MAX_AUDIO_VOLUME = 200;

export function clipAudioVolume(clip: TimelineClip): number {
  const value = clip.audioVolume;
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(MAX_AUDIO_VOLUME, Math.max(0, Math.round(value)))
    : clip.track === 'screen_gap' ? 0 : 100;
}

export function clipAudioGain(clip: TimelineClip): number {
  return canChangeClipSpeed(clip) ? clipAudioVolume(clip) / 100 : 0;
}

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;
export const MIN_MEDIA_SCALE = 25;
export const MAX_MEDIA_SCALE = 300;

export function normalizePlaybackRate(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(MIN_SPEED, Math.min(MAX_SPEED, value))
    : 1;
}

export function normalizeMediaScale(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(MIN_MEDIA_SCALE, Math.min(MAX_MEDIA_SCALE, Math.round(value)))
    : 100;
}

export function canChangeClipSpeed(clip: TimelineClip): boolean {
  return clip.track === 'camera' || clip.track === 'voiceover' ||
    (clip.track === 'screen_gap' && Boolean(clip.screenRecordingId));
}

export function canScaleClip(clip: TimelineClip): boolean {
  return clip.track === 'camera' || (clip.track === 'screen_gap' && Boolean(clip.screenRecordingId));
}

export function clipPlaybackRate(clip: TimelineClip): number {
  return canChangeClipSpeed(clip) ? normalizePlaybackRate(clip.playbackRate) : 1;
}

/** Maps timeline time to the time of an original media frame, including the trim offset. */
export function mediaTimeAt(clip: TimelineClip, timelineTime: number): number {
  return (clip.sourceStart ?? 0) + (timelineTime - clip.start) * clipPlaybackRate(clip);
}

export interface CameraZoomStep {
  start: number;
  duration: number;
  scale: number;
}

export function readCameraZoomSteps(value: unknown): CameraZoomStep[] | undefined {
  if (!Array.isArray(value) || !value.length) return;
  const steps = value as CameraZoomStep[];
  if (!steps.every((step, index) => {
    const previous = steps[index - 1];
    return step && Number.isFinite(step.start) && step.start >= 0 &&
      Number.isFinite(step.duration) && step.duration > 0 &&
      Number.isFinite(step.scale) && step.scale > (previous?.scale ?? 100) &&
      step.start >= (previous ? previous.start + previous.duration : 0);
  })) return;
  return steps.map(({ start, duration, scale }) => ({ start, duration, scale }));
}

export function cameraZoomAt(clip: TimelineClip | undefined, timelineTime: number): number {
  if (clip?.track !== 'camera' || !clip.cameraZoomSteps?.length) return 1;
  const sourceTime = mediaTimeAt(clip, timelineTime);
  let scale = 1;
  for (const step of clip.cameraZoomSteps) {
    if (sourceTime < step.start) break;
    const target = step.scale / 100;
    if (sourceTime < step.start + step.duration) {
      const progress = (sourceTime - step.start) / step.duration;
      const ease = progress ** 3 * (10 + progress * (-15 + 6 * progress));
      return scale + (target - scale) * ease;
    }
    scale = target;
  }
  return scale;
}

/** All distances are compared in display pixels, so snapping feels the same at any zoom. */
export function findTimelineSnap(edges: number[], targets: number[], pixelsPerSecond: number) {
  const threshold = 8 / pixelsPerSecond;
  let best: { delta: number; target: number } | null = null;
  for (const edge of edges) {
    for (const target of targets) {
      const delta = target - edge;
      if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) {
        best = { delta, target };
      }
    }
  }
  return best;
}

export function scaleFromCornerDrag(scale: number, cornerX: number, cornerY: number, dx: number, dy: number): number {
  const squaredLength = cornerX ** 2 + cornerY ** 2;
  if (squaredLength < 1) return normalizeMediaScale(scale);
  return normalizeMediaScale(scale + 100 * (dx * cornerX + dy * cornerY) / squaredLength);
}

export function terminalFadeOutSeconds(clip: TimelineClip): number {
  if (clip.githubMotion?.templateId !== 'shot-terminal-sequence') return 0;
  const seconds = Number(clip.githubMotion.variables.terminalFadeOut);
  return Number.isFinite(seconds) ? Math.max(0, Math.min(clip.duration, seconds)) : 0;
}

export function motionTimeAt(localTime: number, clipDuration: number, templateDuration: number, range?: MotionPlaybackRange): number {
  const validRange = range && Number.isFinite(range.start) && Number.isFinite(range.end) &&
    range.start >= 0 && range.end <= 1 && range.end >= range.start;
  const from = validRange ? range.start : 0;
  const until = validRange ? range.end : 1;
  const progress = Math.max(0, Math.min(1, localTime / Math.max(.04, clipDuration)));
  return templateDuration * (from + (until - from) * progress);
}

function isGraphic(clip: TimelineClip) {
  return clip.track === 'subtitle' || clip.track === 'packaging';
}

function overlaps(a: TimelineClip, b: TimelineClip) {
  return a.start < b.start + b.duration && b.start < a.start + a.duration;
}

function isLegacyOverlay(clip: TimelineClip) {
  return isGraphic(clip) || clip.track === 'pip';
}

function legacyLane(clip: TimelineClip) {
  return clip.lane !== undefined ? normalizeTimelineLane(clip.lane) : Math.max(0, TRACKS.findIndex(track => track.id === clip.track));
}

function graphicPriority(clip: TimelineClip) {
  return clip.titleStyle ? 0 : clip.track === 'subtitle' ? 1 : clip.track === 'pip' ? 3 : 2;
}

function migrateLegacyClips(clips: TimelineClip[]) {
  const backgrounds = clips.filter(clip => clip.track === 'camera' ||
    (clip.track === 'screen_gap' && clip.screenRecordingId));
  const graphics = clips.filter(isLegacyOverlay);
  const needsMove = graphics.some(clip => backgrounds.some(background =>
    overlaps(clip, background) && legacyLane(clip) >= legacyLane(background)));
  if (!needsMove) return clips.map(clip => ({ ...clip, lane: legacyLane(clip) }));

  const graphicLanes = new Map<string, number>();
  for (const clip of [...graphics].sort((a, b) => graphicPriority(a) - graphicPriority(b) || legacyLane(a) - legacyLane(b))) {
    const key = graphicPriority(clip) + ':' + legacyLane(clip);
    if (!graphicLanes.has(key)) graphicLanes.set(key, graphicLanes.size);
  }
  return clips.map(clip => {
    const graphic = graphicLanes.get(graphicPriority(clip) + ':' + legacyLane(clip));
    return { ...clip, lane: normalizeTimelineLane(isLegacyOverlay(clip) && graphic !== undefined
      ? graphic : legacyLane(clip) + graphicLanes.size) };
  });
}

export function migrateTimelineLayers(project: ProjectState): ProjectState {
  if (project.timelineLayerOrder === 2) return project;
  return {
    ...project, timelineLayerOrder: 2,
    clips: migrateLegacyClips(project.clips),
    plan: project.plan ? { ...project.plan, clips: migrateLegacyClips(project.plan.clips) } : null,
    preApplyClips: project.preApplyClips ? migrateLegacyClips(project.preApplyClips) : null,
  };
}

export function activeVisualClips(clips: TimelineClip[], time: number): TimelineClip[] {
  return clips.filter(clip => !clip.disabled && clip.track !== 'voiceover' && time >= clip.start && time < clip.start + clip.duration)
    .sort((a, b) => getTimelineLane(a) - getTimelineLane(b));
}

export function insertVisualOverlay(project: ProjectState, clip: TimelineClip): ProjectState {
  if (clip.lane !== undefined) return { ...project, clips: [...project.clips, clip], preApplyClips: null };
  const overlapping = project.clips.filter(existing => existing.track !== 'voiceover' && overlaps(existing, clip));
  const occupied = new Set(overlapping.map(getTimelineLane));
  const topMedia = Math.min(MAX_TIMELINE_LANE + 1, ...overlapping.filter(existing => !isGraphic(existing)).map(getTimelineLane));
  const preferred = Math.min(getTimelineLane(clip), topMedia - 1);
  const lanes = Array.from({ length: topMedia }, (_, lane) => lane)
    .sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred));
  const available = lanes.find(lane => !occupied.has(lane));
  if (available !== undefined) return { ...project, clips: [...project.clips, { ...clip, lane: available }], preApplyClips: null };
  const shifted = project.clips.map(item => ({ ...item, lane: normalizeTimelineLane(getTimelineLane(item) + 1) }));
  return { ...project, clips: [...shifted, { ...clip, lane: 0 }], preApplyClips: null };
}

export function activeVideoClips(clips: TimelineClip[], time: number): TimelineClip[] {
  return clips
    .filter((clip) => (clip.track === 'camera' || clip.track === 'screen_gap') &&
      time >= clip.start && time < clip.start + clip.duration)
    .sort((a, b) => getTimelineLane(a) - getTimelineLane(b));
}
