import { expect, it } from 'vitest';
import type { TimelineClip } from '../types';
import { duplicateTimelineClips, emptyProject } from './projectState';
import { pasteTimelinePositions } from './timelineEditing';

const first: TimelineClip = { id: 'first', track: 'camera', lane: 3, start: 2, duration: 3,
  label: '第一镜', assetId: 'video', sourceStart: 1, audioVolume: 55, locked: true };
const second: TimelineClip = { ...first, id: 'second', start: 5, locked: false, disabled: true,
  transitionIn: { id: 'side-wipe', fromId: 'first', seconds: 0.2 } };

it('preserves positions and clip settings while duplicating and reconnecting a copied cut', () => {
  const state = { ...emptyProject(), clips: [first, second] };
  const sources = [first, second];
  const positions = pasteTimelinePositions(sources, state.clips, 14);
  const result = duplicateTimelineClips(state, sources, positions);
  const [a, b] = result.clips.slice(2);
  expect(result.clips.slice(0, 2)).toEqual(state.clips);
  expect(a).toMatchObject({ start: 14, lane: 3, sourceStart: 1, audioVolume: 55, assetId: 'video', origin: 'manual' });
  expect(a.locked).toBeFalsy();
  expect(a.id).not.toBe(first.id);
  expect(b).toMatchObject({ start: 17, disabled: true, transitionIn: { fromId: a.id } });
});

it('uses a free lane when pasting on top of the source, and omits a transition whose source was not copied', () => {
  const state = { ...emptyProject(), clips: [first, second] };
  const positions = pasteTimelinePositions([second], state.clips, second.start);
  const [copy] = duplicateTimelineClips(state, [second], positions).clips.slice(2);
  expect(copy).toMatchObject({ start: 5, lane: 2 });
  expect(copy.transitionIn).toBeUndefined();
});
