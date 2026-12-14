import { describe, expect, it } from 'vitest';
import type { EditingPlan, MediaAsset, ProjectState, ScreenRecording, TimelineClip } from '../types';
import {
  applyIncomingPlan,
  applyPlan,
  emptyProject,
  insertPreset,
  submitPrompt,
  undoApply,
  updateCardData,
  updateClip,
} from './projectState';
import { parseProjectJson, serializeProject } from './projectStorage';
import { backfillScreenGap, upsertScreenRecording } from './screenRecording';
import { buildAnalysisInstructions } from '../server/analysisApi';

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

const REC: ScreenRecording = {
  id: 'rec_1234567890abcdef',
  name: '实测录屏',
  fileName: 'rec_1234567890abcdef.webm',
  mimeType: 'video/webm',
  fileSize: 4096,
  duration: 8,
  createdAt: '2026-12-05T02:00:00.000Z',
};

function makePlan(id: string, clips: TimelineClip[]): EditingPlan {
  const segments = clips
    .filter((c): c is TimelineClip & { track: 'camera' | 'voiceover' } => c.track === 'camera' || c.track === 'voiceover')
    .map((c) => ({ clipId: c.id, kind: c.track, start: c.start, duration: c.duration, note: c.label }));
  const missingScreens = clips.filter((c) => c.track === 'screen_gap');
  return {
    id,
    prompt: '测试方案',
    summary: `方案 ${id}`,
    isLocalDemo: false,
    analysisMode: 'skill',
    status: 'pending',
    segments,
    missingScreens,
    clips,
  };
}

describe('005 AI 自动排时间轴并保留人工调整', () => {
  it('空或无有效片段不改写已有时间轴', () => {
    const assets = [mkAsset('camera', 20), mkAsset('voiceover', 15)];
    const s1 = submitPrompt({ ...emptyProject(), assets }, '初始方案');
    const beforeClips = s1.clips;
    const beforePlan = s1.plan;

    const emptyPlan = makePlan('plan-empty', []);
    const s2 = applyIncomingPlan(s1, emptyPlan);
    expect(s2.clips).toEqual(beforeClips);
    expect(s2.plan).toEqual(beforePlan);
  });

  it('人工移动、改时长受最小 0.5s、起点非负、媒体时长上限约束且不改 sourceStart', () => {
    const assets = [mkAsset('camera', 10), mkAsset('voiceover', 8)];
    const plan = makePlan('plan-bounds', [
      { id: 'c1', track: 'camera', start: 2, duration: 4, label: '出镜', assetId: 'asset-camera', sourceStart: 3 },
    ]);
    let s = applyIncomingPlan({ ...emptyProject(), assets }, plan);
    expect(s.clips[0].origin).toBe('ai');

    // 负起点归零，保留 sourceStart=3
    s = updateClip(s, 'c1', { start: -5 });
    expect(s.clips[0].start).toBe(0);
    expect(s.clips[0].sourceStart).toBe(3);
    expect(s.clips[0].origin).toBe('manual');

    // 低于 0.5s 钳制到 0.5s
    s = updateClip(s, 'c1', { duration: 0.1 });
    expect(s.clips[0].duration).toBe(0.5);

    // 超出媒体剩余时长（10 - 3 = 7s）钳制到 7s
    s = updateClip(s, 'c1', { duration: 25 });
    expect(s.clips[0].duration).toBe(7);
    expect(s.clips[0].sourceStart).toBe(3);
  });

  it('重跑 AI 替换未调整 AI 块，保留人工调整/录屏回填/手动插入并跳过碰撞候选', () => {
    const assets = [mkAsset('camera', 30), mkAsset('voiceover', 20)];
    const plan1 = makePlan('plan-1', [
      { id: 'c1', track: 'camera', start: 0, duration: 5, label: '出镜1', sourceStart: 0 },
      { id: 'v1', track: 'voiceover', start: 5, duration: 5, label: '旁白1', sourceStart: 0 },
      { id: 'g1', track: 'screen_gap', start: 5, duration: 5, label: '缺录屏1', gapInfo: { what: '录界面', focus: '按钮', suggestedSeconds: 5 } },
      { id: 'sub1', track: 'subtitle', start: 0, duration: 5, label: '字幕1', subtitleText: '字幕1' },
    ]);
    let s = applyIncomingPlan({ ...emptyProject(), assets }, plan1);

    // 1. 人工移动 c1，保留为受保护片段
    s = updateClip(s, 'c1', { start: 1 });
    // 2. 录屏回填 g1，保留为受保护片段
    s = upsertScreenRecording(s, REC);
    const backfillRes = backfillScreenGap(s, 'g1', REC.id);
    expect(backfillRes.ok).toBe(true);
    if (!backfillRes.ok) return;
    s = backfillRes.state;
    // 3. 手动插入一张包装卡，并修改文案
    s = insertPreset(s, 'big_number', 6);
    const manualPkg = s.clips.find((c) => c.track === 'packaging')!;
    s = updateCardData(s, manualPkg.id, { primaryText: '888' });

    // 4. 第二轮 AI 方案：
    // - v2 (voiceover at [2, 6)) 与受保护的 c1 (camera at [1, 6)) 属于同一主讲声轨碰撞组 -> 应被跳过！
    // - c2 (camera at [6, 10)) 无主讲碰撞 -> 应落地（同时旧的未调整 v1 应被替换，不叠加两套）
    // - g2 (screen_gap at [6, 10)) 与回填后的 g1 ([5, 10)) 碰撞 -> 应被跳过！
    // - sub2 (subtitle at [0, 5)) 与未调整旧 sub1 重合，旧 sub1 被替换 -> sub2 应落地
    // - pkg2 (packaging at [0, 3)) 与 manualPkg ([6, 10)) 不重叠 -> 应落地
    const plan2 = makePlan('plan-2', [
      { id: 'v2', track: 'voiceover', start: 2, duration: 4, label: '冲突旁白', sourceStart: 0 },
      { id: 'c2', track: 'camera', start: 6, duration: 4, label: '新出镜', sourceStart: 0 },
      { id: 'g2', track: 'screen_gap', start: 6, duration: 4, label: '冲突录屏', gapInfo: { what: '录', focus: '看', suggestedSeconds: 4 } },
      { id: 'sub2', track: 'subtitle', start: 0, duration: 5, label: '新字幕', subtitleText: '新字幕' },
      { id: 'pkg2', track: 'packaging', start: 0, duration: 3, label: '新动效' },
    ]);

    s = applyIncomingPlan(s, plan2);

    // 受保护片段完整保留（ID、字段、录屏引用不变）
    expect(s.clips.find((c) => c.id === 'c1')?.start).toBe(1);
    expect(s.clips.find((c) => c.id === 'g1')?.screenRecordingId).toBe(REC.id);
    expect(s.clips.find((c) => c.id === manualPkg.id)?.packagingData?.primaryText).toBe('888');

    // 未调整的旧 AI 块 v1、sub1 被替换清理
    expect(s.clips.some((c) => c.id === 'v1')).toBe(false);
    expect(s.clips.some((c) => c.id === 'sub1')).toBe(false);

    // 冲突候选 v2、g2 被跳过，且右侧 plan.segments / missingScreens 不伪装它们已落地
    expect(s.clips.some((c) => c.id === 'v2')).toBe(false);
    expect(s.clips.some((c) => c.id === 'g2')).toBe(false);
    expect(s.plan!.segments.map((seg) => seg.clipId)).toEqual(['c2']);
    expect(s.plan!.missingScreens).toHaveLength(0);
    expect(s.plan!.skippedCount).toBe(2);
    expect(s.plan!.validationWarnings?.some((w) => w.includes('已保留人工调整'))).toBe(true);

    // 非冲突的新 AI 块落地
    expect(s.clips.some((c) => c.id === 'c2')).toBe(true);
    expect(s.clips.some((c) => c.id === 'sub2')).toBe(true);
    expect(s.clips.some((c) => c.id === 'pkg2')).toBe(true);
  });

  it('老项目/旧草稿无 origin 字段时保守兼容：原样 AI 块可替换，不可识别或已改动的保留', () => {
    const legacyAiClip: TimelineClip = { id: 'old-ai', track: 'camera', start: 0, duration: 5, label: '旧AI', sourceStart: 0 };
    const legacyEditedClip: TimelineClip = { id: 'old-edited', track: 'voiceover', start: 6, duration: 4, label: '被改过时长', sourceStart: 0 };
    const legacyUnknownClip: TimelineClip = { id: 'old-manual', track: 'packaging', start: 1, duration: 3, label: '未知来源卡片' };

    const legacyState: ProjectState = {
      ...emptyProject(),
      clips: [legacyAiClip, legacyEditedClip, legacyUnknownClip],
      plan: {
        id: 'old-plan',
        prompt: 'old',
        summary: 'old',
        isLocalDemo: true,
        status: 'applied',
        segments: [],
        missingScreens: [],
        clips: [
          { ...legacyAiClip },
          { ...legacyEditedClip, duration: 3 }, // 与时间轴上的 duration=4 不一致，说明被人工改过
        ],
      },
    };

    const parsed = parseProjectJson(serializeProject(legacyState));
    expect(parsed.clips.every((c) => c.origin === undefined)).toBe(true);

    const nextPlan = makePlan('new-plan', [
      { id: 'new-cam', track: 'camera', start: 0, duration: 4, label: '新出镜', sourceStart: 0 },
      { id: 'new-voi', track: 'voiceover', start: 7, duration: 3, label: '冲突旁白', sourceStart: 0 },
    ]);
    const updated = applyIncomingPlan(parsed, nextPlan);

    // old-ai 被可靠识别并替换；old-edited 与 old-manual 被保守保留；new-voi 因与 old-edited 冲突被跳过
    expect(updated.clips.some((c) => c.id === 'old-ai')).toBe(false);
    expect(updated.clips.some((c) => c.id === 'new-cam')).toBe(true);
    expect(updated.clips.some((c) => c.id === 'old-edited')).toBe(true);
    expect(updated.clips.some((c) => c.id === 'old-manual')).toBe(true);
    expect(updated.clips.some((c) => c.id === 'new-voi')).toBe(false);
  });

  it('应用后若进行人工编辑，本轮撤销失效，不能回退覆盖手工操作', () => {
    let s = submitPrompt(emptyProject(), '剪成教程');
    expect(s.preApplyClips).not.toBeNull();
    const cam = s.clips.find((c) => c.track === 'camera')!;
    s = updateClip(s, cam.id, { start: cam.start + 1.5 });
    expect(s.preApplyClips).toBeNull();

    const afterUndo = undoApply(s);
    expect(afterUndo).toEqual(s);
    expect(afterUndo.clips.find((c) => c.id === cam.id)?.start).toBe(cam.start + 1.5);
  });

  it('服务端提示词明确出镜、旁白配录屏与主要动画（可叠加）规则', () => {
    const std = buildAnalysisInstructions('standard', ['chapter-title', 'keyword-blast']);
    const skill = buildAnalysisInstructions('skill', ['chapter-title', 'keyword-blast']);
    expect(std).toContain('screenGaps');
    expect(std).toContain('motions');
    expect(std).toContain('操作路径/动作说明');
    expect(skill).toContain('可叠加');
  });
});
