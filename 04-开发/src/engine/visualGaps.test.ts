import { expect, it } from 'vitest';
import type { TimelineClip } from '../types';
import { findVisualGaps, validateProjectForExport } from './exportClient';
import { motionTimeAt } from './timelineEditing';
import { canSplitTimelineClip, deleteClips, emptyProject, setClipSpeed, updateClip } from './projectState';

const camera: TimelineClip = { id:'camera', track:'camera', assetId:'video', start:0, duration:2, label:'视频' };
const asset = { id:'video', role:'camera' as const, name:'出镜视频', fileName:'video.mp4', fileSize:1,
  mimeType:'video/mp4', lastModified:0, duration:10, waveform:[], relinkStatus:'ready' as const };
const draft = {...emptyProject(), assets:[asset]};

it('omits a disabled source from export checks and coverage while keeping project duration', () => {
  const disabled = { ...camera, id: 'disabled', assetId: 'missing', start: 2, disabled: true };
  const state = { ...draft, clips: [camera, disabled] };
  expect(findVisualGaps(state)).toEqual([{ start: 2, end: 4 }]);
  expect(validateProjectForExport(state)).toMatchObject({ ok: true, durationSec: 4 });
});

it('protects locked clips from move, split, speed changes and batch deletion', () => {
  const locked = { ...camera, locked: true };
  const unlocked = { ...camera, id: 'unlocked', start: 2 };
  const state = { ...draft, clips: [locked, unlocked] };
  expect(updateClip(state, locked.id, { start: 1 })).toBe(state);
  expect(canSplitTimelineClip(locked, 1)).toBe(false);
  expect(setClipSpeed(state, locked.id, 2)).toBe(state);
  expect(deleteClips(state, [locked.id, unlocked.id]).clips).toEqual([locked]);
});

it('treats touching video edits as continuous and calls out genuine missing frames', () => {
  expect(findVisualGaps({...draft, clips:[camera,{...camera,id:'second',start:2}]})).toEqual([]);
  expect(findVisualGaps({...draft, clips:[camera,{...camera,id:'second',start:2.05}]})).toEqual([{start:2,end:2.05}]);
});

it('does not let a floating subtitle hide a gap, but counts a fullscreen motion card', () => {
  const overlay: TimelineClip = { id:'title', track:'subtitle',start:2,duration:1,label:'字幕',subtitleText:'字幕' };
  const second = {...camera,id:'second',start:3};
  expect(findVisualGaps({...draft,clips:[camera,second,overlay]})).toEqual([{start:2,end:3}]);
  const title: TimelineClip = {...overlay,track:'packaging',githubMotion:{
    source:'github-hyperframes',repo:'nutllwhy/hyperframes-motion-library',styleId:'classic-orange',
    templateId:'chapter-title',templateName:'章节标题',category:'knowledge',exportMode:'mp4',variables:{},
  }};
  expect(findVisualGaps({...draft,clips:[camera,second,title]})).toEqual([]);
});

it('maps timeline motion windows without reaching the blank template tail', () => {
  const range={start:.2,end:.9};
  expect(motionTimeAt(0,2,5,range)).toBe(1);
  expect(motionTimeAt(2,2,5,range)).toBe(4.5);
  expect(motionTimeAt(2,2,5,{start:1,end:0})).toBe(5);
});
