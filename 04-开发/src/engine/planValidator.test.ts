import { describe, expect, it } from 'vitest';
import type { MediaAsset } from '../types';
import { AUTO_MOTION_TEMPLATE_IDS, GITHUB_TEMPLATES } from '../constants/githubPresets';
import { validateNoMainVoiceOverlap } from './localPlanGenerator';
import { validateAndBuildEditingPlan } from './planValidator';
import { applyPlan, emptyProject, submitPrompt, undoApply } from './projectState';

const mkAsset = (role: 'camera' | 'voiceover', duration: number): MediaAsset => ({
  id: `asset-${role}`,
  role,
  name: `${role}.mp4`,
  fileName: `${role}.mp4`,
  fileSize: 1024,
  mimeType: role === 'camera' ? 'video/mp4' : 'audio/wav',
  lastModified: 1,
  duration,
  waveform: [],
  relinkStatus: 'ready',
});

describe('planValidator', () => {
  it('clamps out-of-bounds asset trims, resolves overlapping main voices, and filters unknown template IDs', () => {
    const assets = [mkAsset('camera', 10), mkAsset('voiceover', 6)];
    const plan = validateAndBuildEditingPlan(
      {
        summary: '模型返回含越界与重叠的方案',
        segments: [
          { kind: 'camera', start: 0, duration: 8, sourceStart: 5, label: '出镜1', note: '开场', subtitleText: '第一句' },
          { kind: 'voiceover', start: 2, duration: 10, sourceStart: 1, label: '旁白1', note: '步骤', subtitleText: '第二句' },
        ],
        screenGaps: [
          { start: 5, duration: 4, label: '后台设置', what: '录制设置页面', focus: '右上角保存' },
        ],
        motions: [
          { start: 0.5, duration: 3, templateId: 'keyword-blast', title: '核心观点', subtitle: '说明', value: '', unit: '' },
          { start: 4, duration: 3, templateId: 'hacked-unknown-template', title: '非法', subtitle: '', value: '', unit: '' },
        ],
      },
      {
        mode: 'skill',
        prompt: '口播精剪',
        assets,
        hasTimestamps: false,
      },
    );

    expect(plan.isLocalDemo).toBe(false);
    expect(plan.analysisMode).toBe('skill');
    expect(plan.isRoughCut).toBe(true);
    expect(plan.timingNote).toContain('粗排');
    expect(plan.timingNote).toContain('非逐字同步');

    // Duration clamped to asset bounds: camera sourceStart=5 -> max duration 5; voiceover sourceStart=1 -> max duration 5
    const camClip = plan.clips.find((c) => c.track === 'camera')!;
    const voiClip = plan.clips.find((c) => c.track === 'voiceover')!;
    expect(camClip.assetId).toBe('asset-camera');
    expect((camClip.sourceStart ?? 0) + camClip.duration).toBeLessThanOrEqual(10);
    expect((voiClip.sourceStart ?? 0) + voiClip.duration).toBeLessThanOrEqual(6);

    // Main voices no longer overlap
    expect(validateNoMainVoiceOverlap(plan.clips)).toBe(true);
    expect(voiClip.start).toBeGreaterThanOrEqual(camClip.start + camClip.duration);

    // Only allowed templateId kept
    const pkgClips = plan.clips.filter((c) => c.track === 'packaging');
    expect(pkgClips).toHaveLength(0);

    // Warnings recorded for clamp, overlap fix, and unknown template
    expect(plan.validationWarnings?.length).toBeGreaterThanOrEqual(3);
  });

  it('supports trial arrangement without imported media assets and preserves apply/undo + local demo compatibility', () => {
    const gptPlan = validateAndBuildEditingPlan(
      {
        summary: '无素材文稿试排',
        segments: [
          { kind: 'camera', start: 0, duration: 5, sourceStart: 0, label: '开场', note: '出镜', subtitleText: '试排字幕' },
        ],
        screenGaps: [],
        motions: [],
      },
      { mode: 'standard', prompt: '试排', assets: [], hasTimestamps: false },
    );

    const cam = gptPlan.clips.find((c) => c.track === 'camera')!;
    expect(cam.assetId).toBeUndefined();
    expect(cam.label).toContain('试排占位');
    expect(gptPlan.validationWarnings?.some((w) => w.includes('试排占位'))).toBe(true);

    // Apply & undo workflow
    const s0 = { ...emptyProject(), plan: gptPlan };
    const s1 = applyPlan(s0);
    expect(s1.plan?.status).toBe('applied');
    expect(s1.clips.length).toBeGreaterThan(0);
    const s2 = undoApply(s1);
    expect(s2.plan?.status).toBe('pending');
    expect(s2.clips).toEqual([]);

    // Local demo submitPrompt auto-applies via the same logic
    const demoState = submitPrompt(emptyProject(), '剪成 90 秒教程');
    expect(demoState.plan?.isLocalDemo).toBe(true);
    expect(demoState.plan?.status).toBe('applied');
    expect(demoState.clips.length).toBeGreaterThan(0);
  });

  it('skips zero-duration assets, sub-0.5s clips, and near-tail segments without exceeding asset bounds', () => {
    const assets = [mkAsset('camera', 0), mkAsset('voiceover', 10)];
    const zeroAndTailPlan = validateAndBuildEditingPlan(
      {
        summary: '边界测试',
        segments: [
          { kind: 'camera', start: 0, duration: 3, sourceStart: 0, label: '零时长出镜', note: '测试', subtitleText: '不应出现' },
          { kind: 'voiceover', start: 0, duration: 2, sourceStart: 9.7, label: '尾帧不足0.5s', note: '测试', subtitleText: '也应跳过' },
          { kind: 'voiceover', start: 2, duration: 0.2, sourceStart: 1, label: '过短片段', note: '测试', subtitleText: '过短跳过' },
          { kind: 'voiceover', start: 3, duration: 2, sourceStart: 9.5, label: '刚好0.5s', note: '测试', subtitleText: '保留边界' },
        ],
        screenGaps: [],
        motions: [],
      },
      { mode: 'standard', prompt: '边界测试', assets, hasTimestamps: false },
    );

    expect(zeroAndTailPlan.clips.filter((c) => c.track === 'camera')).toHaveLength(0);
    const voiClips = zeroAndTailPlan.clips.filter((c) => c.track === 'voiceover');
    expect(voiClips).toHaveLength(1);
    expect(voiClips[0].sourceStart).toBe(9.5);
    expect(voiClips[0].duration).toBe(0.5);
    expect((voiClips[0].sourceStart ?? 0) + voiClips[0].duration).toBeLessThanOrEqual(10);
    expect(zeroAndTailPlan.validationWarnings?.some((w) => w.includes('0 秒'))).toBe(true);
    expect(zeroAndTailPlan.validationWarnings?.some((w) => w.includes('0.5 秒'))).toBe(true);

    // Sub-0.5s asset must not be stretched to 0.5s
    const shortAssetPlan = validateAndBuildEditingPlan(
      {
        summary: '超短素材测试',
        segments: [
          { kind: 'camera', start: 0, duration: 3, sourceStart: 0, label: '超短出镜', note: '测试', subtitleText: '跳过' },
        ],
        screenGaps: [],
        motions: [],
      },
      { mode: 'standard', prompt: '超短素材', assets: [mkAsset('camera', 0.3)], hasTimestamps: false },
    );
    expect(shortAssetPlan.clips.filter((c) => c.track === 'camera')).toHaveLength(0);
    expect(shortAssetPlan.validationWarnings?.some((w) => w.includes('0.5 秒'))).toBe(true);
  });

  it('skips motions that are not included in the distribution', () => {
    expect(AUTO_MOTION_TEMPLATE_IDS).toEqual(['chapter-title', 'keyword-blast', 'key-point-marker']);
    expect(GITHUB_TEMPLATES).toHaveLength(10);

    const plan = validateAndBuildEditingPlan(
      {
        summary: '动效填值测试',
        segments: [],
        screenGaps: [],
        motions: [
          { start: 0, duration: 4, templateId: 'chapter-title', title: '第一章：拆解流程', subtitle: '先看整体结构', value: '', unit: '' },
          { start: 5, duration: 4, templateId: 'keyword-blast', title: '核心方法论', subtitle: '可迁移的能力', value: '', unit: '' },
          { start: 10, duration: 4, templateId: 'key-point-marker', title: '重点记住这一句', subtitle: '忽略副标题', value: '', unit: '' },
          { start: 14, duration: 4, templateId: 'keyword-blast', title: '   ', subtitle: '缺主文案', value: '', unit: '' },
          { start: 18, duration: 4, templateId: 'three-step-flow', title: '不允许自动推荐', subtitle: '', value: '', unit: '' },
        ],
      },
      { mode: 'skill', prompt: '动效测试', assets: [], hasTimestamps: false },
    );

    const pkg = plan.clips.filter((c) => c.track === 'packaging');
    expect(pkg).toHaveLength(0);
    expect(plan.validationWarnings?.some((w) => w.includes('three-step-flow'))).toBe(true);
  });
});
