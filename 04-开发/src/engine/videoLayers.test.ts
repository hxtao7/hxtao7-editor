import { expect, it } from 'vitest';
import type { TimelineClip } from '../types';
import { activeVideoClips } from './timelineEditing';

function clip(id: string, track: TimelineClip['track'], lane: number, start = 0, duration = 4): TimelineClip {
  return { id, track, lane, start, duration, label: id };
}

it('orders all overlapping plain videos from the highest to the lowest track', () => {
  const a = clip('camera-a', 'camera', 4);
  const b = clip('camera-b', 'camera', 1, 1, 2);
  const screen = clip('screen', 'screen_gap', 2);
  const text = clip('caption', 'subtitle', 0);
  expect(activeVideoClips([a, b, screen, text], 2).map(item => item.id)).toEqual(['camera-b', 'screen', 'camera-a']);
  expect(activeVideoClips([a, b, screen, text], 3).map(item => item.id)).toEqual(['screen', 'camera-a']);
  expect(activeVideoClips([a, { ...b, lane: 5 }, screen, text], 2).map(item => item.id)).toEqual(['screen', 'camera-a', 'camera-b']);
});

it('keeps the prior order on the same lane with the new default picture lanes', () => {
  const camera = { ...clip('first', 'camera', 0), lane: undefined };
  const recording = { ...clip('recording', 'screen_gap', 2), lane: undefined };
  const sameLane = clip('second', 'camera', 3);
  expect(activeVideoClips([recording, camera, sameLane], 0).map(item => item.id)).toEqual(['first', 'second', 'recording']);
  expect(activeVideoClips([camera, recording], 4)).toEqual([]);
});
