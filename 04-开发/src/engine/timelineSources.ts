import type { ImageMotionClipData, MediaAsset, ProjectState, TimelineClip } from '../types';
import { uid } from './localPlanGenerator';
import { getTimelineLane, MAX_TIMELINE_LANE } from './timelineEditing';
import { clampClipStart } from './projectState';

type TimelineSource = MediaAsset | { imageMotion: ImageMotionClipData };

const DEFAULT_STILL_DURATION = 5;

export function insertTimelineSources(state: ProjectState, sources: TimelineSource[], at: number, lane?: number): ProjectState {
  let cursor = clampClipStart(at);
  const clips: TimelineClip[] = [];
  const assets: MediaAsset[] = [];
  for (const source of sources) {
    const still = 'imageMotion' in source;
    const duration = still ? DEFAULT_STILL_DURATION : Math.max(0.01, Math.floor(source.duration * 100) / 100);
    const track: TimelineClip['track'] = still ? 'packaging' : source.role;
    const preferredLane = getTimelineLane({ track, lane });
    const occupied = new Set([...state.clips, ...clips]
      .filter(clip => cursor < clip.start + clip.duration && cursor + duration > clip.start)
      .map(getTimelineLane));
    const nearbyLanes = Array.from({ length: MAX_TIMELINE_LANE + 1 }, (_, index) =>
      index <= preferredLane ? preferredLane - index : index);
    const nextLane = nearbyLanes
      .find(index => !occupied.has(index)) ?? preferredLane;
    const clip = { id: uid('source'), track, start: cursor, duration, origin: 'manual' as const, lane: nextLane };
    if (still) {
      clips.push({ ...clip, label: source.imageMotion.displayName, imageMotion: source.imageMotion });
    } else {
      clips.push({ ...clip, sourceStart: 0, label: source.name, assetId: source.id });
      assets.push(source);
    }
    cursor = clampClipStart(cursor + duration);
  }
  return { ...state, clips: [...state.clips, ...clips], assets: [...state.assets, ...assets], preApplyClips: null };
}
