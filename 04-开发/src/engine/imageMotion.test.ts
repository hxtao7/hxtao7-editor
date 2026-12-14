import { describe, expect, it } from 'vitest';
import type { EditingPlan, ImageMotionClipData } from '../types';
import {
  computeImageMotionDuration,
  evaluateImageMotionAt,
  isValidImageMotion,
} from './imageMotion';
import {
  applyIncomingPlan,
  emptyProject,
  insertImageMotion,
  updateImageMotion,
} from './projectState';
import { parseProjectJson, serializeProject } from './projectStorage';

const SAMPLE_IMAGE_MOTION: ImageMotionClipData = {
  imageId: 'img_0123456789abcdef',
  width: 1600,
  height: 900,
  displayName: '架构图.png',
  focusPoints: [
    { id: 'fp_1', x: 0.25, y: 0.3, label: '接入层', zoom: 2.2, holdSec: 1.0 },
    { id: 'fp_2', x: 0.78, y: 0.65, label: '存储层', zoom: 2.4, holdSec: 1.4 },
  ],
};

describe('imageMotion engine', () => {
  it('evaluates intro full view, sequential holds, and outro full view deterministically', () => {
    const dur = computeImageMotionDuration(SAMPLE_IMAGE_MOTION.focusPoints);
    const startFrame = evaluateImageMotionAt(SAMPLE_IMAGE_MOTION, 0, dur);
    expect(startFrame.phase).toBe('intro');
    expect(startFrame.zoom).toBe(1);
    expect(startFrame.centerX).toBeCloseTo(0.5, 4);
    expect(startFrame.centerY).toBeCloseTo(0.5, 4);
    expect(startFrame.annotationOpacity).toBe(0);

    const endFrame = evaluateImageMotionAt(SAMPLE_IMAGE_MOTION, dur, dur);
    expect(endFrame.phase).toBe('outro');
    expect(endFrame.zoom).toBe(1);
    expect(endFrame.centerX).toBeCloseTo(0.5, 4);
    expect(endFrame.centerY).toBeCloseTo(0.5, 4);

    // 采样全片序列，确认依次出现 0 -> 1 的 hold 阶段
    const holdIndices: number[] = [];
    for (let i = 0; i <= 40; i++) {
      const f = evaluateImageMotionAt(SAMPLE_IMAGE_MOTION, (dur * i) / 40, dur);
      if (f.phase === 'hold' && f.activeIndex !== null) {
        if (holdIndices[holdIndices.length - 1] !== f.activeIndex) {
          holdIndices.push(f.activeIndex);
        }
        expect(f.annotationOpacity).toBe(1);
      }
    }
    expect(holdIndices).toEqual([0, 1]);
  });

  it('preserves action order when clip is shortened or stretched', () => {
    for (const dur of [2.2, 15.0]) {
      const holdIndices: number[] = [];
      for (let i = 0; i <= 50; i++) {
        const f = evaluateImageMotionAt(SAMPLE_IMAGE_MOTION, (dur * i) / 50, dur);
        if (f.phase === 'hold' && f.activeIndex !== null) {
          if (holdIndices[holdIndices.length - 1] !== f.activeIndex) {
            holdIndices.push(f.activeIndex);
          }
        }
      }
      expect(holdIndices).toEqual([0, 1]);
      expect(evaluateImageMotionAt(SAMPLE_IMAGE_MOTION, 0, dur).zoom).toBe(1);
      expect(evaluateImageMotionAt(SAMPLE_IMAGE_MOTION, dur, dur).zoom).toBe(1);
    }
  });

  it('validates imageMotion payloads and rejects invalid IDs or empty/excessive focus points', () => {
    expect(isValidImageMotion(SAMPLE_IMAGE_MOTION)).toBe(true);
    expect(isValidImageMotion({ ...SAMPLE_IMAGE_MOTION, imageId: '../secret' })).toBe(false);
    expect(isValidImageMotion({ ...SAMPLE_IMAGE_MOTION, imageId: 'blob:http://127.0.0.1/1' })).toBe(false);
    expect(isValidImageMotion({ ...SAMPLE_IMAGE_MOTION, focusPoints: [] })).toBe(true);
    expect(
      isValidImageMotion({
        ...SAMPLE_IMAGE_MOTION,
        focusPoints: [
          ...SAMPLE_IMAGE_MOTION.focusPoints,
          { id: 'fp_3', x: 0.5, y: 0.5, label: '三' },
          { id: 'fp_4', x: 0.6, y: 0.6, label: '四' },
        ],
      }),
    ).toBe(false);
    expect(
      isValidImageMotion({
        ...SAMPLE_IMAGE_MOTION,
        focusPoints: [{ id: 'fp_bad', x: 1.5, y: 0.2, label: '越界' }],
      }),
    ).toBe(false);
  });

  it('persists imageMotion across save/reopen and stays compatible with legacy projects', () => {
    const s1 = insertImageMotion(emptyProject(), SAMPLE_IMAGE_MOTION, 3.5, 'img_clip_1');
    const saved = serializeProject(s1);
    const reopened = parseProjectJson(saved);
    expect(reopened.clips).toHaveLength(1);
    expect(reopened.clips[0].imageMotion).toEqual(SAMPLE_IMAGE_MOTION);

    // 旧项目无 imageMotion 字段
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
    expect(parsedLegacy.clips[0].imageMotion).toBeUndefined();
  });

  it('protects manual imageMotion clips from AI re-analysis overwrite', () => {
    let state = insertImageMotion(emptyProject(), SAMPLE_IMAGE_MOTION, 2, 'img_clip_1');
    state = updateImageMotion(state, 'img_clip_1', {
      ...SAMPLE_IMAGE_MOTION,
      focusPoints: [{ id: 'fp_1', x: 0.4, y: 0.4, label: '更新后', zoom: 2.0, holdSec: 1.5 }],
    });
    expect(state.clips[0].origin).toBe('manual');

    const incomingPlan: EditingPlan = {
      id: 'plan_1',
      prompt: '重排',
      summary: 'AI 重排',
      isLocalDemo: true,
      status: 'pending',
      segments: [],
      missingScreens: [],
      clips: [
        {
          id: 'ai_pkg_1',
          track: 'packaging',
          start: 2,
          duration: 3,
          label: 'AI 冲突包装',
        },
        {
          id: 'ai_pkg_2',
          track: 'packaging',
          start: 10,
          duration: 2,
          label: 'AI 非冲突包装',
        },
      ],
    };

    const next = applyIncomingPlan(state, incomingPlan);
    const kept = next.clips.find((c) => c.id === 'img_clip_1');
    expect(kept).toBeDefined();
    expect(kept?.imageMotion?.focusPoints[0].label).toBe('更新后');
    expect(next.clips.some((c) => c.id === 'ai_pkg_1')).toBe(false);
    expect(next.clips.some((c) => c.id === 'ai_pkg_2')).toBe(true);
  });
});
