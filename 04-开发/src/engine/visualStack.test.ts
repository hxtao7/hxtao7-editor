import { expect, it } from 'vitest';
import { emptyProject } from './projectState';
import { activeVisualClips, getTimelineLane, insertVisualOverlay, migrateTimelineLayers } from './timelineEditing';
import type { TimelineClip } from '../types';

function clip(id: string, track: TimelineClip['track'], lane?: number): TimelineClip {
  return { id, track, lane, label: id, start: 0, duration: 4 };
}

it('composes picture and text layers in a single order according to the timeline rows', () => {
  const camera = clip('camera', 'camera', 1);
  const title = clip('title', 'packaging', 0);
  const subtitle = clip('caption', 'subtitle', 2);
  const voice = clip('voice', 'voiceover', 0);
  expect(activeVisualClips([voice, camera, title, subtitle], .5).map(item => item.id))
    .toEqual(['title', 'camera', 'caption']);
  expect(activeVisualClips([camera, { ...title, lane: 3 }, subtitle], .5).map(item => item.id))
    .toEqual(['camera', 'caption', 'title']);
});

it('moves graphics over footage in old projects once and preserves later deliberate stacking edits', () => {
  const old = { ...emptyProject(), timelineLayerOrder: undefined,
    clips: [clip('camera', 'camera', 1), clip('caption', 'subtitle', 4), clip('title', 'packaging', 5)] };
  const migrated = migrateTimelineLayers(old);
  expect(activeVisualClips(migrated.clips, 1).map(item => item.id))
    .toEqual(['caption', 'title', 'camera']);
  const changed = { ...migrated, clips: migrated.clips.map(item => item.id === 'caption' ? { ...item, lane: 8 } : item) };
  expect(activeVisualClips(migrateTimelineLayers(changed).clips, 1).at(-1)?.id).toBe('caption');
});

it('makes room above footage even when the top row is already used', () => {
  const project = { ...emptyProject(), clips: [clip('camera', 'camera', 0)] };
  const next = insertVisualOverlay(project, clip('title', 'packaging'));
  expect(next.clips.map(getTimelineLane)).toEqual([1, 0]);
});
