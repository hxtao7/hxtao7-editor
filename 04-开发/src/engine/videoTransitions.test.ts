import { expect, it } from 'vitest';
import { findVideoCut, transitionFrame, transitionWindow, VIDEO_TRANSITIONS } from './videoTransitions';
import { emptyProject, splitTimelineClip } from './projectState';
import type { TimelineClip } from '../types';

const from: TimelineClip = { id: 'a', label: 'A', track: 'camera', start: 0, duration: 2 };
const to: TimelineClip = { id: 'b', label: 'B', track: 'camera', start: 2, duration: 3,
  transitionIn: { id: 'push-in', fromId: 'a', seconds: .4 } };

it('anchors a transition to a real cut and keeps it anchored after a split', () => {
  expect(findVideoCut([from, to], 2.1)?.time).toBe(2);
  expect(transitionWindow([from, to], 1.65, .5)).toMatchObject({ active: false, progress: 0 });
  expect(transitionWindow([from, to], 2)?.progress).toBeCloseTo(.5);
  expect(transitionWindow([from, { ...to, start: 2.04 }], 2)).toBeUndefined();
  const split = splitTimelineClip({ ...emptyProject(), clips: [from, to] }, 'a', 1, 'a-tail');
  expect(transitionWindow(split.clips, 2)?.from.id).toBe('a-tail');
  const splitIncoming = splitTimelineClip({ ...emptyProject(), clips: [from, to] }, 'b', 3, 'b-tail');
  expect(splitIncoming.clips.find(clip => clip.id === 'b-tail')?.transitionIn).toBeUndefined();
});

it('starts with the outgoing shot and ends with a clear incoming shot for all four motions', () => {
  for (const { id } of VIDEO_TRANSITIONS) {
    const start = transitionFrame(id, 0);
    expect(start.incoming.opacity * start.incoming.reveal).toBe(0);
    const end = transitionFrame(id, 1);
    expect(end.incoming.opacity * end.incoming.reveal).toBe(1);
    expect(end.incoming.scale).toBe(1);
    expect(end.incoming.blur).toBeCloseTo(0);
  }
  expect(transitionFrame('push-in', .5).outgoing.scale).toBeGreaterThan(1);
  expect(transitionFrame('focus-pull', .5).incoming.blur).toBeGreaterThan(1);
  expect(transitionFrame('side-wipe', .5).incoming.reveal).toBe(.5);
  expect(transitionFrame('light-leak', .5).light).toBeGreaterThan(.5);
});
