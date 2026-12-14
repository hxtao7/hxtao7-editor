import { describe, expect, it } from 'vitest';
import type { MediaAsset } from './types';
import { findMainVoiceOverlaps, generateLocalDemoPlan, parsePrompt, validateNoMainVoiceOverlap } from './engine/localPlanGenerator';
import { applyPlan, emptyProject, submitPrompt, undoApply, updateCardData, updateClip, activeClip } from './engine/projectState';
import { loadDraft, matchFilesToAssets, parseProjectJson, saveDraft, serializeProject } from './engine/projectStorage';

const mk = (role: 'camera' | 'voiceover', fileName: string, duration: number): MediaAsset => ({
  id: role + '-1', role, name: fileName, fileName, fileSize: 1000, mimeType: role === 'camera' ? 'video/mp4' : 'audio/wav',
  lastModified: 1, duration, objectUrl: 'blob:x', waveform: [0.5], relinkStatus: 'ready',
});
const assets = [mk('camera', 'a.mp4', 60), mk('voiceover', 'b.wav', 16)];

describe('本地演示方案', () => {
  it('解析数字、时间与配色', () => {
    const p = parsePrompt('剪成 90 秒教程，白字橙色重点，数据 200亿，耗时 5个月');
    expect(p.bigNumber).toEqual({ value: '200', unit: '亿' });
    expect(p.cost.unit).toBe('个月');
    expect(p.accent).toBe('#ff8c2b');
  });
  it('生成方案：待应用、含缺录屏、三类包装卡、无人声重叠', () => {
    const plan = generateLocalDemoPlan('剪成教程', assets);
    expect(plan.isLocalDemo).toBe(true);
    expect(plan.status).toBe('pending');
    expect(plan.missingScreens.length).toBeGreaterThanOrEqual(1);
    expect(plan.clips.filter((c) => c.track === 'camera').length).toBeGreaterThan(0);
    expect(plan.clips.filter((c) => c.track === 'voiceover').length).toBeGreaterThan(0);
    const types = plan.clips.filter((c) => c.track === 'packaging').map((c) => c.packagingData!.presetType);
    expect(types).toEqual(['chapter', 'big_number', 'duration_cost']);
    expect(validateNoMainVoiceOverlap(plan.clips)).toBe(true);
    for (const g of plan.missingScreens) expect(g.start).toBeGreaterThanOrEqual(0);
  });
  it('检测到重叠', () => {
    const plan = generateLocalDemoPlan('x', assets);
    const bad = [...plan.clips, { ...plan.clips[0], id: 'dup', track: 'voiceover' as const }];
    expect(findMainVoiceOverlaps(bad).length).toBeGreaterThan(0);
  });
});

describe('应用 / 撤销 / 编辑', () => {
  it('本地演示直接应用 → 撤销 → 再应用', () => {
    let s = { ...emptyProject(), assets };
    s = submitPrompt(s, '剪成教程');
    expect(s.plan!.status).toBe('applied');
    expect(s.clips.length).toBeGreaterThan(0);
    expect(s.clips.find((c) => c.track === 'camera')!.assetId).toBe('camera-1');
    s = undoApply(s);
    expect(s.plan!.status).toBe('pending');
    expect(s.clips.length).toBe(0);
    s = applyPlan(s);
    expect(s.plan!.status).toBe('applied');
    expect(s.clips.length).toBeGreaterThan(0);
  });
  it('生成应用后补充导入素材可重新绑定', () => {
    let s = submitPrompt(emptyProject(), '剪成教程');
    expect(s.plan!.status).toBe('applied');
    s = { ...s, assets };
    s = undoApply(s);
    s = applyPlan(s);
    expect(s.clips.filter((c) => c.track === 'voiceover').every((c) => c.assetId === 'voiceover-1')).toBe(true);
  });
  it('修改包装卡文案与时长，时间轴定位', () => {
    let s = applyPlan(submitPrompt({ ...emptyProject(), assets }, '剪成教程'));
    const card = s.clips.find((c) => c.track === 'packaging' && c.packagingData!.presetType === 'big_number')!;
    s = updateCardData(s, card.id, { primaryText: '999' });
    s = updateClip(s, card.id, { duration: 6 });
    const after = s.clips.find((c) => c.id === card.id)!;
    expect(after.packagingData!.primaryText).toBe('999');
    expect(after.duration).toBe(6);
    expect(activeClip(s.clips, 'packaging', card.start + 0.1)!.id).toBe(card.id);
  });
});

describe('保存与重开', () => {
  const memory = () => {
    const m: Record<string, string> = {};
    return { getItem: (k: string) => m[k] ?? null, setItem: (k: string, v: string) => { m[k] = v; } };
  };
  it('打开旧演示项目时清除演示并保留手改卡片，媒体仍可关联', () => {
    let s = applyPlan(submitPrompt({ ...emptyProject(), assets }, '剪成教程'));
    const card = s.clips.find((c) => c.packagingData?.presetType === 'chapter')!;
    s = updateCardData(s, card.id, { primaryText: '07', accentColor: '#3b82f6' });
    const raw = serializeProject(s);
    expect(raw).not.toContain('blob:x');
    const re = parseProjectJson(raw);
    expect(re.clips).toEqual(s.clips.filter((c) => c.origin === 'manual'));
    expect(re.plan).toBeNull();
    expect(re.assets.every((a) => a.relinkStatus === 'missing_file' && !a.objectUrl)).toBe(true);
    const c2 = re.clips.find((c) => c.id === card.id)!;
    expect(c2.packagingData!.primaryText).toBe('07');
    expect(c2.packagingData!.accentColor).toBe('#3b82f6');
  });
  it('刷新草稿恢复', () => {
    const st = memory();
    const fixture = applyPlan(submitPrompt({ ...emptyProject(), assets }, 'x'));
    expect(saveDraft({ ...fixture, plan: { ...fixture.plan!, isLocalDemo: false }, messages: [] }, st)).toBe(true);
    const d = loadDraft(st)!;
    expect(d.clips.length).toBeGreaterThan(0);
    expect(d.assets[0].relinkStatus).toBe('missing_file');
    expect(d.plan?.isLocalDemo).toBe(false);
  });
  it('草稿读写异常或存储不可用时优雅降级不抛错', () => {
    const proj = { ...emptyProject(), assets };
    const broken = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
    };
    expect(saveDraft(proj, broken)).toBe(false);
    expect(loadDraft(broken)).toBeNull();
    expect(saveDraft(proj, null)).toBe(false);
    expect(loadDraft(null)).toBeNull();
  });
  it('重新关联匹配：同名优先，类型兜底', () => {
    const re = parseProjectJson(serializeProject({ ...emptyProject(), assets }));
    const m = matchFilesToAssets(re.assets, [{ name: 'new.wav', type: 'audio/wav' }, { name: 'a.mp4', type: 'video/mp4' }]);
    expect(m['camera-1']).toBe(1);
    expect(m['voiceover-1']).toBe(0);
  });
});
