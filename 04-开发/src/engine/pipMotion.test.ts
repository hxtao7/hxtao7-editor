import { describe, expect, it } from 'vitest';
import type { EditingPlan, PictureInPictureClipData, ProjectState } from '../types';
import {
  consumePendingPipPreset,
  createDefaultPipClipData,
  DEFAULT_PIP_LAYOUT,
  describePipClipData,
  evaluatePipMotionAt,
  getAvailablePipPresets,
  getCameraCoverageAt,
  hasPersonFootage,
  isValidPictureInPicture,
  loadPipLayoutPreset,
  NEUTRAL_SCREEN_FOCUS,
  PIP_PRESET_CATALOG,
  PIP_PRESET_STORAGE_KEY,
  savePipLayoutPreset,
  setPendingPipPreset,
  validatePipPlacement,
} from './pipMotion';
import { applyIncomingPlan, emptyProject, insertPipMotion, updatePipMotion } from './projectState';
import { parseProjectJson, serializeProject } from './projectStorage';
import { validateProjectForExport } from './exportClient';
import { detachProjectRecordings } from './agentEditingCommands';

const SAMPLE_PIP: PictureInPictureClipData = {
  screenRecordingId: 'rec_12345678',
  corner: 'bottom-right',
  offsetX: 5,
  offsetY: 5,
  sizePct: 28,
  borderRadius: 16,
  transitionSec: 0.5,
  sourceStart: 0,
};

function makeProjectWithCameraAndRec(): ProjectState {
  return {
    ...emptyProject(),
    name: '画中画测试',
    assets: [
      {
        id: 'cam_1',
        role: 'camera',
        name: 'cam.mp4',
        fileName: 'cam.mp4',
        fileSize: 2048,
        mimeType: 'video/mp4',
        lastModified: 1,
        duration: 12,
        waveform: [0.3, 0.6],
        relinkStatus: 'ready',
      },
    ],
    screenRecordings: [
      {
        id: 'rec_12345678',
        name: '演示录屏',
        fileName: 'rec_12345678.webm',
        mimeType: 'video/webm',
        fileSize: 1024,
        duration: 8,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    clips: [
      {
        id: 'cam_clip_1',
        track: 'camera',
        start: 0,
        duration: 10,
        sourceStart: 0,
        label: '出镜主段',
        assetId: 'cam_1',
      },
    ],
  };
}

describe('pipMotion engine', () => {
  it('evaluates full-screen intro, smooth corner hold, full-screen outro, and idle outside range', () => {
    const dur = 5;

    const before = evaluatePipMotionAt(SAMPLE_PIP, -0.1, dur);
    expect(before.active).toBe(false);
    expect(before.phase).toBe('idle');
    expect(before.screenOpacity).toBe(0);

    const start = evaluatePipMotionAt(SAMPLE_PIP, 0, dur);
    expect(start.active).toBe(true);
    expect(start.phase).toBe('enter');
    expect(start.progress).toBe(0);
    expect(start.leftPct).toBe(0);
    expect(start.topPct).toBe(0);
    expect(start.widthPct).toBe(100);
    expect(start.heightPct).toBe(100);
    expect(start.screenOpacity).toBe(0);

    const midEnter = evaluatePipMotionAt(SAMPLE_PIP, 0.25, dur);
    expect(midEnter.phase).toBe('enter');
    expect(midEnter.progress).toBeCloseTo(0.5, 4);
    expect(midEnter.screenOpacity).toBe(1);

    const hold = evaluatePipMotionAt(SAMPLE_PIP, 2.5, dur);
    expect(hold.active).toBe(true);
    expect(hold.phase).toBe('hold');
    expect(hold.progress).toBe(1);
    expect(hold.widthPct).toBe(28);
    expect(hold.heightPct).toBe(28);
    expect(hold.leftPct).toBe(67);
    expect(hold.topPct).toBe(67);
    expect(hold.borderRadiusPx).toBe(16);
    expect(hold.screenOpacity).toBe(1);

    const exit = evaluatePipMotionAt(SAMPLE_PIP, 4.75, dur);
    expect(exit.phase).toBe('exit');
    expect(exit.progress).toBeCloseTo(0.5, 4);

    const after = evaluatePipMotionAt(SAMPLE_PIP, dur, dur);
    expect(after.active).toBe(false);
    expect(after.phase).toBe('idle');
    expect(after.screenOpacity).toBe(0);
  });

  it('computes all four corner targets and caps transition duration on short clips', () => {
    const corners: Array<{ corner: PictureInPictureClipData['corner']; left: number; top: number }> = [
      { corner: 'top-left', left: 5, top: 5 },
      { corner: 'top-right', left: 67, top: 5 },
      { corner: 'bottom-left', left: 5, top: 67 },
      { corner: 'bottom-right', left: 67, top: 67 },
    ];
    for (const c of corners) {
      const f = evaluatePipMotionAt({ ...SAMPLE_PIP, corner: c.corner }, 2, 4);
      expect(f.leftPct).toBe(c.left);
      expect(f.topPct).toBe(c.top);
    }

    // 短片段（1.0s）自动压缩过渡时长至 <= 0.45s，保证中段有 hold
    const shortHold = evaluatePipMotionAt({ ...SAMPLE_PIP, transitionSec: 1.5 }, 0.5, 1.0);
    expect(shortHold.phase).toBe('hold');
    expect(shortHold.progress).toBe(1);
  });

  it('saves and loads only layout parameters in localStorage preset', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    expect(loadPipLayoutPreset(storage)).toEqual(DEFAULT_PIP_LAYOUT);

    savePipLayoutPreset(
      {
        corner: 'top-left',
        offsetX: 8,
        offsetY: 10,
        sizePct: 32,
        borderRadius: 20,
        transitionSec: 0.6,
      },
      storage,
    );

    const raw = store.get(PIP_PRESET_STORAGE_KEY) ?? '';
    expect(raw).not.toContain('screenRecordingId');
    expect(raw).not.toContain('fileName');
    expect(loadPipLayoutPreset(storage)).toEqual({
      corner: 'top-left',
      offsetX: 8,
      offsetY: 10,
      sizePct: 32,
      borderRadius: 20,
      transitionSec: 0.6,
    });
  });

  it('validates PiP placement for camera coverage, recording length, and overlaps', () => {
    const proj = makeProjectWithCameraAndRec();

    expect(getCameraCoverageAt(2, proj.clips)?.remainingSeconds).toBe(8);
    expect(getCameraCoverageAt(11, proj.clips)).toBeNull();

    const okRes = validatePipPlacement(
      { start: 2, duration: 5, data: SAMPLE_PIP },
      proj,
      { requireReadyAsset: true },
    );
    expect(okRes.ok).toBe(true);

    // 超出出镜片段覆盖范围
    const exceedCam = validatePipPlacement(
      { start: 7, duration: 5, data: SAMPLE_PIP },
      proj,
      { requireReadyAsset: true },
    );
    expect(exceedCam).toMatchObject({ ok: false, code: 'PIP_CAMERA_INCOMPLETE' });

    // 录屏时长不足（录屏 8s，要求 9s）
    const shortRec = validatePipPlacement(
      { start: 0.5, duration: 9, data: SAMPLE_PIP },
      proj,
      { requireReadyAsset: true },
    );
    expect(shortRec).toMatchObject({ ok: false, code: 'PIP_RECORDING_TOO_SHORT' });

    // 录屏 ID 不存在
    const missingRec = validatePipPlacement(
      { start: 1, duration: 3, data: { ...SAMPLE_PIP, screenRecordingId: 'rec_missing_999' } },
      proj,
      { requireReadyAsset: true },
    );
    expect(missingRec).toMatchObject({ ok: false, code: 'MISSING_PIP_RECORDING' });

    // 两个 PiP 片段重叠
    const withExisting = insertPipMotion(proj, SAMPLE_PIP, 1, 4, 'pip_1');
    const overlapRes = validatePipPlacement(
      { clipId: 'pip_2', start: 3, duration: 3, data: SAMPLE_PIP },
      withExisting,
      { requireReadyAsset: true },
    );
    expect(overlapRes).toMatchObject({ ok: false, code: 'PIP_OVERLAP' });
  });

  it('protects manual PiP clips during AI re-analysis and preserves save/reopen & legacy compatibility', () => {
    const base = makeProjectWithCameraAndRec();
    const withPip = insertPipMotion(base, SAMPLE_PIP, 2, 4, 'pip_manual_1');
    expect(withPip.clips.find((c) => c.id === 'pip_manual_1')?.origin).toBe('manual');

    const updated = updatePipMotion(withPip, 'pip_manual_1', { ...SAMPLE_PIP, corner: 'top-right' }, 4.5);
    expect(updated.clips.find((c) => c.id === 'pip_manual_1')?.pictureInPicture?.corner).toBe('top-right');
    expect(updated.clips.find((c) => c.id === 'pip_manual_1')?.duration).toBe(4.5);

    const plan: EditingPlan = {
      id: 'plan_next',
      prompt: '重新分析',
      summary: '新方案',
      isLocalDemo: true,
      status: 'pending',
      segments: [],
      missingScreens: [],
      clips: [
        {
          id: 'ai_cam',
          track: 'camera',
          start: 0,
          duration: 10,
          label: 'AI 出镜',
          assetId: 'cam_1',
        },
      ],
    };
    const reapplied = applyIncomingPlan(updated, plan);
    const preserved = reapplied.clips.find((c) => c.id === 'pip_manual_1');
    expect(preserved).toBeDefined();
    expect(preserved?.pictureInPicture?.corner).toBe('top-right');

    // 保存与重开
    const saved = serializeProject(reapplied);
    const reopened = parseProjectJson(saved);
    expect(reopened.clips.find((c) => c.id === 'pip_manual_1')?.pictureInPicture).toEqual({
      ...SAMPLE_PIP,
      corner: 'top-right',
    });

    // 非法 pictureInPicture 结构校验
    expect(isValidPictureInPicture({ ...SAMPLE_PIP, screenRecordingId: '../bad' })).toBe(false);
    expect(isValidPictureInPicture({ ...SAMPLE_PIP, sizePct: 80 })).toBe(false);

    // 旧项目无 pictureInPicture 字段
    const legacyRaw = JSON.stringify({
      app: 'video-editing-workbench',
      version: 1,
      savedAt: new Date().toISOString(),
      note: 'legacy',
      project: {
        name: '旧项目',
        assets: [],
        clips: [
          {
            id: 'pkg_1',
            track: 'packaging',
            start: 1,
            duration: 3,
            label: '旧卡片',
          },
        ],
        plan: null,
        messages: [],
        preApplyClips: null,
      },
    });
    const parsedLegacy = parseProjectJson(legacyRaw);
    expect(parsedLegacy.clips).toHaveLength(1);
    expect(parsedLegacy.clips[0].pictureInPicture).toBeUndefined();
  });

  it('gates person-split preset on person footage availability and supports pending preset handoff', () => {
    const voiceOnly = {
      ...emptyProject(),
      assets: [
        {
          id: 'voi_1',
          role: 'voiceover' as const,
          name: 'voice.wav',
          fileName: 'voice.wav',
          fileSize: 1024,
          mimeType: 'audio/wav',
          lastModified: 1,
          duration: 10,
          waveform: [0.4],
          relinkStatus: 'ready' as const,
        },
      ],
    };
    expect(PIP_PRESET_CATALOG).toHaveLength(4);
    expect(hasPersonFootage(voiceOnly.assets)).toBe(false);
    expect(getAvailablePipPresets(voiceOnly.assets).map((p) => p.id)).toEqual([
      'corner-shrink',
      'browser-window',
      'screen-focus',
    ]);

    const withCam = makeProjectWithCameraAndRec();
    expect(hasPersonFootage(withCam.assets)).toBe(true);
    expect(getAvailablePipPresets(withCam.assets).map((p) => p.id)).toEqual([
      'corner-shrink',
      'browser-window',
      'person-split',
      'screen-focus',
    ]);

    setPendingPipPreset('browser-window');
    expect(consumePendingPipPreset()).toBe('browser-window');
    expect(consumePendingPipPreset()).toBeNull();
  });

  it('evaluates browser-window preset before, during, and after across 16:9 and 9:16 with caption clearance', () => {
    const data = createDefaultPipClipData('browser-window', 'rec_12345678', {
      browserUrl: 'app.hxtao7.local/workspace',
      browserTitle: '流程演示',
      framePaddingPct: 8,
      transitionSec: 0.6,
    });
    const dur = 5;

    expect(evaluatePipMotionAt(data, -0.05, dur, '16:9').active).toBe(false);
    expect(evaluatePipMotionAt(data, dur, dur, '16:9').active).toBe(false);

    for (const ratio of ['16:9', '9:16'] as const) {
      const enterStart = evaluatePipMotionAt(data, 0, dur, ratio);
      expect(enterStart.active).toBe(true);
      expect(enterStart.phase).toBe('enter');
      expect(enterStart.showCamera).toBe(false);
      expect(enterStart.browserFrame?.opacity).toBe(1);
      expect(enterStart.browserFrame?.scale).toBeLessThan(1);

      const enterMid = evaluatePipMotionAt(data, 0.3, dur, ratio);
      expect(enterMid.phase).toBe('enter');
      expect(enterMid.progress).toBeGreaterThan(0.5); // easeOutCubic gentle entrance

      const hold = evaluatePipMotionAt(data, 2.5, dur, ratio);
      expect(hold.phase).toBe('hold');
      expect(hold.progress).toBe(1);
      expect(hold.browserFrame?.scale).toBe(1);
      expect(hold.browserFrame?.translateYPct).toBe(0);
      expect(hold.browserFrame?.opacity).toBe(1);
      expect(hold.browserFrame?.urlText).toBe('app.hxtao7.local/workspace');
      expect(hold.browserFrame?.titleText).toBe('流程演示');
      // 底部保留字幕安全带（16:9 >= 11%, 9:16 >= 15%）
      const bottomMargin = 100 - (hold.browserFrame!.topPct + hold.browserFrame!.heightPct);
      expect(bottomMargin).toBeGreaterThanOrEqual(ratio === '16:9' ? 11 : 15);

      const exitMid = evaluatePipMotionAt(data, 4.7, dur, ratio);
      expect(exitMid.phase).toBe('exit');
      expect(exitMid.browserFrame?.opacity).toBe(1);
      expect(exitMid.browserFrame?.scale).toBeLessThan(1);
    }
  });

  it('evaluates person-split preset as horizontal sidebar in 16:9 and vertical stack in 9:16', () => {
    const data = createDefaultPipClipData('person-split', 'rec_12345678', {
      splitRatioPct: 32,
      splitSide: 'right',
      transitionSec: 0.5,
    });
    const dur = 5;

    // 16:9 横版侧栏，互不重叠且底部留字幕空间
    const landHold = evaluatePipMotionAt(data, 2.5, dur, '16:9');
    expect(landHold.active).toBe(true);
    expect(landHold.splitLayout).toBe('horizontal');
    expect(landHold.showCamera).toBe(true);
    expect(landHold.screenRect.leftPct + landHold.screenRect.widthPct).toBeLessThan(landHold.leftPct);
    expect(landHold.topPct + landHold.heightPct).toBeLessThanOrEqual(89);

    // 9:16 竖版上下布局，录屏在上人物在下且位于字幕安全区上方
    const portHold = evaluatePipMotionAt(data, 2.5, dur, '9:16');
    expect(portHold.active).toBe(true);
    expect(portHold.splitLayout).toBe('vertical');
    expect(portHold.showCamera).toBe(true);
    expect(portHold.screenRect.topPct + portHold.screenRect.heightPct).toBeLessThan(portHold.topPct);
    expect(portHold.topPct + portHold.heightPct).toBeLessThanOrEqual(87);

    // 翻转侧栏/上下顺序
    const flipped = evaluatePipMotionAt({ ...data, splitSide: 'left' }, 2.5, dur, '9:16');
    expect(flipped.topPct + flipped.heightPct).toBeLessThan(flipped.screenRect.topPct);

    // 进场前与退场后状态
    expect(evaluatePipMotionAt(data, -0.01, dur, '16:9').active).toBe(false);
    expect(evaluatePipMotionAt(data, 0, dur, '16:9').widthPct).toBe(100);
    expect(evaluatePipMotionAt(data, 4.75, dur, '16:9').phase).toBe('exit');
    expect(evaluatePipMotionAt(data, dur, dur, '16:9').active).toBe(false);
  });

  it('evaluates screen-focus preset with smooth push-in/pull-back, neutral fallback, and edge clamping', () => {
    const dur = 5;

    // 缺省目标 -> 中立设置
    const neutralData = createDefaultPipClipData('screen-focus', 'rec_12345678', {
      transitionSec: 0.6,
    });
    expect(neutralData.focusX).toBeUndefined();
    expect(neutralData.focusY).toBeUndefined();
    expect(neutralData.focusScale).toBeUndefined();

    const start = evaluatePipMotionAt(neutralData, 0, dur, '16:9');
    expect(start.active).toBe(true);
    expect(start.phase).toBe('enter');
    expect(start.screenFocus?.scale).toBe(1);
    expect(start.screenFocus?.translateXPct).toBe(0);
    expect(start.screenFocus?.translateYPct).toBe(0);
    expect(start.screenFocus?.isNeutral).toBe(true);

    const hold = evaluatePipMotionAt(neutralData, 2.5, dur, '16:9');
    expect(hold.phase).toBe('hold');
    expect(hold.screenFocus?.scale).toBeCloseTo(NEUTRAL_SCREEN_FOCUS.focusScale, 3);
    expect(hold.screenFocus?.targetX).toBe(NEUTRAL_SCREEN_FOCUS.focusX);
    expect(hold.screenFocus?.targetY).toBe(NEUTRAL_SCREEN_FOCUS.focusY);

    const exitMid = evaluatePipMotionAt(neutralData, 4.7, dur, '16:9');
    expect(exitMid.phase).toBe('exit');
    expect(exitMid.screenFocus!.scale).toBeGreaterThan(1);
    expect(exitMid.screenFocus!.scale).toBeLessThan(NEUTRAL_SCREEN_FOCUS.focusScale);

    expect(evaluatePipMotionAt(neutralData, dur, dur, '16:9').active).toBe(false);

    // 极端边角目标 (0, 0) 与 (1, 1)：平移量必须被钳位在 [-50*(S-1), +50*(S-1)] 内，防止露黑边与截断
    const cornerData = createDefaultPipClipData('screen-focus', 'rec_12345678', {
      focusX: 0,
      focusY: 0,
      focusScale: 2.0,
      transitionSec: 0.5,
    });
    const cornerHold = evaluatePipMotionAt(cornerData, 2.5, dur, '9:16');
    expect(cornerHold.screenFocus?.isNeutral).toBe(false);
    expect(cornerHold.screenFocus?.scale).toBe(2);
    expect(cornerHold.screenFocus?.translateXPct).toBeLessThanOrEqual(50);
    expect(cornerHold.screenFocus?.translateXPct).toBeGreaterThanOrEqual(-50);
    expect(cornerHold.screenFocus?.translateYPct).toBeLessThanOrEqual(50);
    expect(cornerHold.screenFocus?.translateYPct).toBeGreaterThanOrEqual(-50);
  });

  it('allows narration-only placement/export for browser-window and screen-focus, preserves recording refs and save/reopen', () => {
    const voiceOnlyProj: ProjectState = {
      ...emptyProject(),
      name: '纯旁白演示',
      aspectRatio: '16:9',
      assets: [
        {
          id: 'voi_1',
          role: 'voiceover',
          name: 'narration.wav',
          fileName: 'narration.wav',
          fileSize: 4096,
          mimeType: 'audio/wav',
          lastModified: 1,
          duration: 12,
          objectUrl: 'blob:voiceover',
          waveform: [0.5],
          relinkStatus: 'ready',
        },
      ],
      screenRecordings: [
        {
          id: 'rec_12345678',
          name: '主界面录屏',
          fileName: 'rec_12345678.webm',
          mimeType: 'video/webm',
          fileSize: 2048,
          duration: 10,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      clips: [
        {
          id: 'voi_clip_1',
          track: 'voiceover',
          start: 0,
          duration: 12,
          sourceStart: 0,
          label: '旁白段',
          assetId: 'voi_1',
        },
      ],
    };

    const browserData = createDefaultPipClipData('browser-window', 'rec_12345678', {
      browserUrl: 'app.hxtao7.local/overview',
      framePaddingPct: 6,
    });
    const focusData = createDefaultPipClipData('screen-focus', 'rec_12345678', {
      focusX: 0.72,
      focusY: 0.34,
      focusScale: 1.8,
    });
    const splitData = createDefaultPipClipData('person-split', 'rec_12345678');

    // 无人物时 browser-window 与 screen-focus 可直接校验通过，person-split 仍需人物素材
    expect(validatePipPlacement({ start: 0.5, duration: 4, data: browserData }, voiceOnlyProj, { requireReadyAsset: true }).ok).toBe(true);
    expect(validatePipPlacement({ start: 5.5, duration: 4, data: focusData }, voiceOnlyProj, { requireReadyAsset: true }).ok).toBe(true);
    expect(validatePipPlacement({ start: 0.5, duration: 4, data: splitData }, voiceOnlyProj, { requireReadyAsset: true })).toMatchObject({
      ok: false,
      code: 'MISSING_CAMERA_ASSET',
    });

    // 插入两段共享同一录屏引用的不同预设，验证导出预检、录屏引用保护、存档重开
    let next = insertPipMotion(voiceOnlyProj, browserData, 0.5, 4, 'pip_browser_1');
    next = insertPipMotion(next, focusData, 5.5, 4, 'pip_focus_1');

    expect(next.clips.find((c) => c.id === 'pip_browser_1')?.label).toContain('浏览器窗口');
    expect(next.clips.find((c) => c.id === 'pip_focus_1')?.label).toContain('局部聚焦');
    expect(describePipClipData(browserData)).toContain('浏览器窗口展开');
    expect(describePipClipData(focusData)).toContain('录屏局部聚焦');

    const exportCheck = validateProjectForExport(next);
    expect(exportCheck.ok).toBe(true);

    // 清空录屏素材命令会保留被画中画引用的录屏
    const detached = detachProjectRecordings(next);
    expect(detached.removed).toBe(0);
    expect(detached.kept).toBe(1);

    // 存档与重开完整保留新字段
    const reopened = parseProjectJson(serializeProject(next));
    expect(reopened.clips.find((c) => c.id === 'pip_browser_1')?.pictureInPicture).toEqual(browserData);
    expect(reopened.clips.find((c) => c.id === 'pip_focus_1')?.pictureInPicture).toEqual(focusData);

    // 非法扩展字段被拒绝
    expect(isValidPictureInPicture({ ...browserData, preset: 'unknown-preset' })).toBe(false);
    expect(isValidPictureInPicture({ ...browserData, framePaddingPct: 40 })).toBe(false);
    expect(isValidPictureInPicture({ ...focusData, focusScale: 5 })).toBe(false);
    expect(isValidPictureInPicture({ ...splitData, splitRatioPct: 80 })).toBe(false);
  });
});
