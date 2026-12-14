import { expect, it } from 'vitest';
import type { MediaAsset, TimelineClip } from '../types';
import { emptyProject, isReplaceableAiClip, trimClipLeft, updateClip } from './projectState';
import { parseProjectJson, serializeProject } from './projectStorage';
import { insertTimelineSources } from './timelineSources';

it('places dropped media at the requested time on an available lane and protects it from analysis', () => {
  const existing: TimelineClip = { id: 'existing', track: 'camera', lane: 3, start: 0, duration: 20, label: '原视频' };
  const video: MediaAsset = { id: 'video', role: 'camera', name: '新视频', fileName: 'video.mp4',
    fileSize: 100, mimeType: 'video/mp4', lastModified: 0, duration: 2, waveform: [], relinkStatus: 'ready',
    sourceKind: 'timeline-import' };
  const audio: MediaAsset = { ...video, id: 'audio', role: 'voiceover', duration: 0.25, name: '新音频' };
  const state = insertTimelineSources({ ...emptyProject(), clips: [existing] }, [video, audio], 4, 3);
  expect(state.clips[0]).toBe(existing);
  expect(state.clips[1]).toMatchObject({ start: 4, lane: 2, assetId: 'video', origin: 'manual' });
  expect(state.clips[2]).toMatchObject({ start: 6, lane: 2, duration: 0.25, assetId: 'audio', origin: 'manual' });
  expect(isReplaceableAiClip(state.clips[1], null)).toBe(false);
});

it('keeps dropped stills editable after trimming both edges and reopening the project', () => {
  const imageMotion = { imageId: 'still_test_01', width: 800, height: 600, displayName: '插图.webp', focusPoints: [] };
  const initial = insertTimelineSources(emptyProject(), [{ imageMotion }], 4, 2);
  const [still] = initial.clips;
  expect(still).toMatchObject({ start: 4, duration: 5, lane: 2, imageMotion });
  expect(initial.assets).toHaveLength(0);

  const trimmed = trimClipLeft(initial, still.id, 3);
  expect(trimmed.clips[0]).toMatchObject({ start: 3, duration: 6 });
  const extended = updateClip(trimmed, still.id, { duration: 20 });
  const reopened = parseProjectJson(serializeProject(extended));
  expect(reopened.clips[0]).toMatchObject({ start: 3, duration: 20, imageMotion });
});
