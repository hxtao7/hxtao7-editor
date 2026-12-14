import { describe, expect, it } from 'vitest';
import type { ProjectState, ScreenRecording, TimelineClip } from '../types';
import { emptyProject } from './projectState';
import { parseProjectJson, serializeProject } from './projectStorage';
import {
  backfillScreenGap,
  evaluateScreenGapCoverage,
  insertScreenRecordingClip,
  upsertScreenRecording,
} from './screenRecording';

const REC_SHORT: ScreenRecording = {
  id: 'rec_1111222233334444',
  name: '短录屏',
  fileName: 'rec_1111222233334444.webm',
  mimeType: 'video/webm',
  fileSize: 2048,
  duration: 3.5,
  createdAt: '2026-12-05T01:00:00.000Z',
};

const REC_LONG: ScreenRecording = {
  id: 'rec_aaaabbbbccccdddd',
  name: '长录屏',
  fileName: 'rec_aaaabbbbccccdddd.webm',
  mimeType: 'video/webm',
  fileSize: 8192,
  duration: 12,
  createdAt: '2026-12-05T01:01:00.000Z',
};

function sampleProjectWithGap(): ProjectState {
  const cam: TimelineClip = { id: 'cam-1', track: 'camera', start: 0, duration: 5, label: '出镜', sourceStart: 0 };
  const voi: TimelineClip = { id: 'voi-1', track: 'voiceover', start: 5, duration: 6, label: '旁白', sourceStart: 0 };
  const gap: TimelineClip = {
    id: 'gap-1',
    track: 'screen_gap',
    start: 5,
    duration: 6,
    label: '缺录屏 · 演示操作',
    gapInfo: { what: '录制演示', focus: '按钮位置', suggestedSeconds: 6 },
  };
  const sub: TimelineClip = { id: 'sub-1', track: 'subtitle', start: 5, duration: 6, label: '字幕', subtitleText: '看这里' };
  return {
    ...emptyProject(),
    name: '录屏测试项目',
    clips: [cam, voi, gap, sub],
  };
}

describe('screenRecording coverage & backfill', () => {
  it('evaluates empty, short, full/trimmed, and missing_ref coverage accurately', () => {
    const gap: TimelineClip = { id: 'g1', track: 'screen_gap', start: 5, duration: 6, label: '缺口' };
    expect(evaluateScreenGapCoverage(gap, [REC_SHORT, REC_LONG]).status).toBe('empty');

    const shortCov = evaluateScreenGapCoverage({ ...gap, screenRecordingId: REC_SHORT.id }, [REC_SHORT]);
    expect(shortCov).toMatchObject({
      status: 'short',
      coveredSeconds: 3.5,
      remainingGapSeconds: 2.5,
      isTrimmed: false,
    });

    const longCov = evaluateScreenGapCoverage({ ...gap, screenRecordingId: REC_LONG.id }, [REC_LONG]);
    expect(longCov).toMatchObject({
      status: 'full',
      coveredSeconds: 6,
      remainingGapSeconds: 0,
      isTrimmed: true,
    });

    const missingCov = evaluateScreenGapCoverage({ ...gap, screenRecordingId: 'rec_9999888877776666' }, [REC_SHORT]);
    expect(missingCov).toEqual({ status: 'missing_ref', recordingId: 'rec_9999888877776666' });
  });

  it('backfills target gap synchronously without modifying other tracks or gap timing', () => {
    const base = upsertScreenRecording(sampleProjectWithGap(), REC_LONG);
    const res = backfillScreenGap(base, 'gap-1', REC_LONG.id);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const updatedGap = res.state.clips.find((c) => c.id === 'gap-1')!;
    expect(updatedGap.screenRecordingId).toBe(REC_LONG.id);
    expect(updatedGap.start).toBe(5);
    expect(updatedGap.duration).toBe(6);

    // Other tracks remain completely untouched
    expect(res.state.clips.find((c) => c.id === 'cam-1')).toEqual(base.clips.find((c) => c.id === 'cam-1'));
    expect(res.state.clips.find((c) => c.id === 'voi-1')).toEqual(base.clips.find((c) => c.id === 'voi-1'));
    expect(res.state.clips.find((c) => c.id === 'sub-1')).toEqual(base.clips.find((c) => c.id === 'sub-1'));

    // Cross-project / unknown recordingId fails cleanly
    const crossErr = backfillScreenGap(base, 'gap-1', 'rec_0000000000000000');
    expect(crossErr.ok).toBe(false);
  });

  it('inserts recording at playhead and preserves metadata across save/reopen and old projects', () => {
    let state = upsertScreenRecording(sampleProjectWithGap(), REC_SHORT);
    state = insertScreenRecordingClip(state, REC_SHORT, 11.25, 'scr-inserted');

    const inserted = state.clips.find((c) => c.id === 'scr-inserted')!;
    expect(inserted).toMatchObject({
      track: 'screen_gap',
      start: 11.25,
      duration: 3.5,
      screenRecordingId: REC_SHORT.id,
    });

    const json = serializeProject(state);
    const reopened = parseProjectJson(json);
    expect(reopened.screenRecordings).toEqual([REC_SHORT]);
    expect(reopened.clips.find((c) => c.id === 'scr-inserted')?.screenRecordingId).toBe(REC_SHORT.id);

    // Old project without screenRecordings field
    const rawObj = JSON.parse(json) as { project: Record<string, unknown> };
    delete rawObj.project.screenRecordings;
    const migrated = parseProjectJson(JSON.stringify(rawObj));
    expect(migrated.screenRecordings).toEqual([]);
  });
});
