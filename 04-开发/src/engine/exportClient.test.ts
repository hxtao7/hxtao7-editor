import { describe, expect, it } from 'vitest';
import type { ProjectState } from '../types';
import { findVisualGaps, sanitizeProjectForExport, validateProjectForExport } from './exportClient';

function makeBaseProject(): ProjectState {
  return {
    name: '测试竖屏导出',
    assets: [
      {
        id: 'cam_1',
        role: 'camera',
        name: 'cam.mp4',
        fileName: 'cam.mp4',
        fileSize: 1024,
        mimeType: 'video/mp4',
        lastModified: 1,
        duration: 8,
        objectUrl: 'blob:http://127.0.0.1:5173/abc',
        waveform: [0.2, 0.5],
        relinkStatus: 'ready',
      },
    ],
    screenRecordings: [],
    clips: [
      {
        id: 'c1',
        track: 'camera',
        start: 0,
        duration: 5,
        sourceStart: 0,
        label: '出镜开场',
        assetId: 'cam_1',
      },
    ],
    plan: {
      id: 'p1',
      prompt: 'test',
      summary: 'sum',
      isLocalDemo: true,
      status: 'applied',
      segments: [],
      missingScreens: [],
      clips: [],
    },
    messages: [{ id: 'm1', role: 'user', text: '私人文稿不应该被导出' }],
    preApplyClips: [{ id: 'old', track: 'camera', start: 0, duration: 1, label: 'old' }],
  };
}

describe('exportClient', () => {
  it('sanitizeProjectForExport 会剥离 blob URL 与历史/对话字段', () => {
    const sanitized = sanitizeProjectForExport(makeBaseProject());
    expect(sanitized.assets[0].objectUrl).toBeUndefined();
    expect(sanitized.plan).toBeNull();
    expect(sanitized.messages).toEqual([]);
    expect(sanitized.preApplyClips).toBeNull();
    expect(sanitized.clips).toHaveLength(1);
  });

  it('validateProjectForExport 会阻止空时间轴、未关联素材与未填补录屏缺口', () => {
    const empty = makeBaseProject();
    empty.clips = [];
    expect(validateProjectForExport(empty)).toMatchObject({ ok: false, code: 'EMPTY_TIMELINE' });

    const missingCam = makeBaseProject();
    missingCam.assets = [];
    expect(validateProjectForExport(missingCam)).toMatchObject({ ok: false, code: 'MISSING_CAMERA_ASSET' });

    const unfilledGap = makeBaseProject();
    unfilledGap.clips.push({
      id: 'g1',
      track: 'screen_gap',
      start: 2,
      duration: 2,
      label: '演示界面',
    });
    expect(validateProjectForExport(unfilledGap)).toMatchObject({ ok: false, code: 'UNFILLED_SCREEN_GAP' });
  });

  it('未启用末尾片段不计入导出时长和画面空缺，中途真实空缺仍提示', () => {
    const tailDisabled = makeBaseProject();
    tailDisabled.clips.push({
      id: 'd1',
      track: 'camera',
      start: 5,
      duration: 5,
      label: '禁用尾部',
      assetId: 'cam_1',
      disabled: true,
    });
    expect(findVisualGaps(tailDisabled)).toEqual([]);
    const tailRes = validateProjectForExport(tailDisabled);
    expect(tailRes.ok).toBe(true);
    if (tailRes.ok) {
      expect(tailRes.durationSec).toBe(5);
      expect(tailRes.warnings.some((w) => w.includes('缺少主画面'))).toBe(false);
    }

    const middleGap = makeBaseProject();
    middleGap.clips.push(
      {
        id: 'c2',
        track: 'camera',
        start: 8,
        duration: 2,
        sourceStart: 0,
        label: '后段出镜',
        assetId: 'cam_1',
      },
      {
        id: 'd2',
        track: 'camera',
        start: 10,
        duration: 5,
        label: '禁用尾部',
        assetId: 'cam_1',
        disabled: true,
      },
    );
    expect(findVisualGaps(middleGap)).toEqual([{ start: 5, end: 8 }]);
    const gapRes = validateProjectForExport(middleGap);
    expect(gapRes.ok).toBe(true);
    if (gapRes.ok) {
      expect(gapRes.durationSec).toBe(10);
      expect(gapRes.warnings.some((w) => w.includes('00:05.000–00:08.000'))).toBe(true);
    }
  });

  it('validateProjectForExport 对有效项目返回正确时长并在短录屏时给出提示', () => {
    const proj = makeBaseProject();
    proj.screenRecordings = [
      {
        id: 'rec_12345678',
        name: '短录屏',
        fileName: 'rec_12345678.webm',
        mimeType: 'video/webm',
        fileSize: 512,
        duration: 1.5,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    proj.clips.push({
      id: 'g1',
      track: 'screen_gap',
      start: 2,
      duration: 3,
      label: '操作演示',
      screenRecordingId: 'rec_12345678',
    });

    const res = validateProjectForExport(proj);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.durationSec).toBe(5);
      expect(res.warnings).toHaveLength(1);
    }
  });

  it('validateProjectForExport 校验画中画运镜结构、录屏时长与出镜覆盖范围', () => {
    const validProj = makeBaseProject();
    validProj.screenRecordings = [
      {
        id: 'rec_12345678',
        name: 'PiP 录屏',
        fileName: 'rec_12345678.webm',
        mimeType: 'video/webm',
        fileSize: 512,
        duration: 6,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    validProj.clips.push({
      id: 'pip_1',
      track: 'pip',
      start: 1,
      duration: 3,
      label: '画中画',
      pictureInPicture: {
        screenRecordingId: 'rec_12345678',
        corner: 'bottom-right',
        offsetX: 5,
        offsetY: 5,
        sizePct: 28,
        borderRadius: 16,
        transitionSec: 0.45,
      },
      origin: 'manual',
    });
    expect(validateProjectForExport(validProj)).toMatchObject({ ok: true, durationSec: 5 });

    // 超出出镜段范围
    const outOfCam = makeBaseProject();
    outOfCam.screenRecordings = validProj.screenRecordings;
    outOfCam.clips.push({
      ...validProj.clips[1],
      start: 4,
      duration: 3,
    });
    expect(validateProjectForExport(outOfCam)).toMatchObject({ ok: false, code: 'PIP_CAMERA_INCOMPLETE' });

    // 录屏时长不足
    const shortRec = makeBaseProject();
    shortRec.screenRecordings = [
      { ...validProj.screenRecordings[0], duration: 2 },
    ];
    shortRec.clips.push({
      ...validProj.clips[1],
      start: 0.5,
      duration: 4,
    });
    expect(validateProjectForExport(shortRec)).toMatchObject({ ok: false, code: 'PIP_RECORDING_TOO_SHORT' });

    // 缺少 pictureInPicture 数据
    const missingData = makeBaseProject();
    missingData.clips.push({
      id: 'pip_bad',
      track: 'pip',
      start: 1,
      duration: 2,
      label: '坏画中画',
    });
    expect(validateProjectForExport(missingData)).toMatchObject({ ok: false, code: 'INVALID_PIP_CLIP' });
  });
});
