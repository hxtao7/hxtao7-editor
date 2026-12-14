import { describe, expect, it } from 'vitest';
import { applyTimelineBatch, readTimelineBatch } from './timelineSync';
import { emptyProject } from './projectState';
import type { TimelineClip } from '../types';

describe('background timeline edits', () => {
  const projectId = 'prj_11111111111111111111111111111111';
  const caption: TimelineClip = { id: 'sub-1', label: '字幕', track: 'subtitle', start: 1, duration: 2, subtitleText: '原稿' };
  const existing = { ...emptyProject(), projectId, clips: [caption] };

  it('accepts new overlays and preserves independently edited clips', () => {
    const clip = { ...caption, id: 'sub-2', subtitleText: '下一句' };
    const next = applyTimelineBatch(existing, readTimelineBatch({ id: 'job', projectId, changes: [{ before: null, clip }] }));
    expect(next.clips[0]).toBe(caption);
    expect(next.clips[1].subtitleText).toBe('下一句');
  });

  it('syncs a local sound effect without replacing the overlapping camera clip', () => {
    const camera: TimelineClip = { id: 'camera', label: '出镜', track: 'camera', start: 0, duration: 3 };
    const effect: TimelineClip = { id: 'sfx-1', label: '转场音效', track: 'voiceover', audioEffect: true,
      assetId: 'sfx-asset', start: 1, duration: .52, lane: 7, sourceStart: .3 };
    const source = { id: 'sfx-asset', localMediaId: 'rec_0123456789abcdef', role: 'voiceover',
      sourceKind: 'sound-effect', mimeType: 'audio/wav', name: '音效', fileSize: 2080, duration: 2 };
    const input = { id: 'sound-effect', projectId, soundEffects: [source], changes: [{ before: null, clip: effect }] };
    const next = applyTimelineBatch({ ...existing, clips: [camera] }, readTimelineBatch(input));
    expect(next.clips[0]).toBe(camera);
    expect(next.clips[1]).toMatchObject(effect);
    expect(next.assets[0].objectUrl).toBe('/api/project-media/' + source.localMediaId);
    expect(() => readTimelineBatch({ ...input, soundEffects: [] })).toThrow();
  });

  it('rejects an entire batch if the user changed one of its targets', () => {
    const changed = { ...existing, clips: [{ ...caption, subtitleText: '手动改稿' }] };
    const batch = readTimelineBatch({
      id: 'job', projectId, changes: [
        { before: null, clip: { ...caption, id: 'sub-2' } },
        { before: JSON.stringify(caption), clip: { ...caption, subtitleText: '后台改稿' } },
      ],
    });
    expect(() => applyTimelineBatch(changed, batch)).toThrow('已变动');
    expect(changed.clips).toHaveLength(1);
  });

  it('removes a video transition without changing the shots', () => {
    const first: TimelineClip = { id: 'first', label: '开场', track: 'camera', start: 0, duration: 4.62, origin: 'manual' };
    const second: TimelineClip = { ...first, id: 'second', label: '动画', start: 4.62 };
    const before: TimelineClip = { ...second, transitionIn: { id: 'clip-pip', fromId: first.id, seconds: 0.76 } };
    const state = { ...existing, clips: [first, before] };
    const batch = readTimelineBatch({ id: 'remove-transition', projectId, changes: [{ before: JSON.stringify(before), clip: second }] });
    const next = applyTimelineBatch(state, batch);
    expect(next.clips[0]).toBe(first);
    expect(next.clips[1].transitionIn).toBeUndefined();
    expect(next.clips[1]).toMatchObject(second);
    expect(() => readTimelineBatch({ ...batch, changes: [{ before: JSON.stringify(before), clip: { ...second, start: 5 } }] })).toThrow('后台只可修改');
  });

  it('registers an edited recording and keeps the original video disabled in the same batch', () => {
    const original: TimelineClip = { id: 'source-video', label: '原录屏', track: 'camera', start: 4, duration: 3, origin: 'manual' };
    const recording = { id: 'rec_1234567890abcdef', name: '合成录屏', fileName: 'joined.mp4', mimeType: 'video/mp4',
      fileSize: 100, duration: 3, createdAt: '2026-12-06T00:00:00.000Z' };
    const pip: TimelineClip = { id: 'window', label: '浏览器窗口', track: 'pip', start: 4, duration: 3,
      pictureInPicture: { preset: 'browser-window', screenRecordingId: recording.id, corner: 'bottom-right',
        offsetX: 5, offsetY: 5, sizePct: 28, borderRadius: 16, transitionSec: 0.3 } };
    const batch = readTimelineBatch({ id: 'window-edit', projectId, recordings: [recording], changes: [
      { before: JSON.stringify(original), clip: { ...original, disabled: true } }, { before: null, clip: pip },
    ] });
    const next = applyTimelineBatch({ ...existing, clips: [original] }, batch);
    expect(next.clips[0]).toMatchObject({ ...original, disabled: true });
    expect(next.clips[1].pictureInPicture?.screenRecordingId).toBe(recording.id);
    expect(next.screenRecordings).toEqual([recording]);
  });

  it('replaces a comparison recording at the same timeline position', () => {
    const original: TimelineClip = { id: 'compare', label: '原对照', track: 'screen_gap', start: 4, duration: 6,
      sourceStart: 0, lane: 5, audioVolume: 0, disabled: true, screenRecordingId: 'rec_0000000000000000' };
    const recording = { id: 'rec_1234567890abcdef', name: '新对照', fileName: 'compare.mp4', mimeType: 'video/mp4',
      fileSize: 100, duration: 5, createdAt: '2026-12-06T00:00:00.000Z' };
    const clip = { ...original, label: '新对照', screenRecordingId: recording.id, duration: 5, disabled: false };
    const batch = readTimelineBatch({ id: 'comparison', projectId, recordings: [recording],
      changes: [{ before: JSON.stringify(original), clip }] });
    const next = applyTimelineBatch({ ...existing, clips: [original] }, batch);
    expect(next.clips).toEqual([clip]);
    expect(() => applyTimelineBatch({ ...existing, clips: [original] }, { ...batch, recordings: [] })).toThrow('时长不足');
    expect(() => readTimelineBatch({ ...batch, changes: [{ before: JSON.stringify(original), clip: { ...clip, start: 8 } }] })).toThrow('后台只可修改');
  });
});
