import type { EditingPlan, MediaAsset, PackagingCardData, PlanSegment, TimelineClip } from '../types';
import { presetByType } from '../constants/presets';

let counter = 0;
export function uid(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter}`;
}

const TIME_UNITS = ['个月', '天', '小时', '分钟', '秒', '周', '年'];

export interface ParsedPrompt {
  bigNumber: { value: string; unit: string };
  cost: { value: string; unit: string };
  accent: string;
  topic: string;
}

export function parsePrompt(prompt: string): ParsedPrompt {
  const re = /(\d+(?:\.\d+)?)\s*(个月|亿|万|天|小时|分钟|秒|周|年|%|倍|元)?/g;
  let bigNumber = { value: '110', unit: '亿' };
  let cost = { value: '3', unit: '个月' };
  let gotBig = false;
  let gotCost = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(prompt))) {
    const unit = m[2] ?? '';
    if (TIME_UNITS.includes(unit)) {
      // 只有「耗时/花了/用了」后的时间才算耗时；「剪成 90 秒」是目标时长，忽略
      const before = prompt.slice(Math.max(0, m.index - 4), m.index);
      if (!gotCost && /耗时|花了|用了|花费/.test(before)) {
        cost = { value: m[1], unit };
        gotCost = true;
      }
    } else if (!gotBig) {
      bigNumber = { value: m[1], unit };
      gotBig = true;
    }
  }
  let accent = '#ff8c2b';
  if (/蓝/.test(prompt)) accent = '#3b82f6';
  else if (/绿/.test(prompt)) accent = '#22c55e';
  else if (/红/.test(prompt)) accent = '#ef4444';
  else if (/紫/.test(prompt)) accent = '#a855f7';
  const topic = prompt.replace(/[，。,.！!？?\s]+/g, ' ').trim().slice(0, 14) || '剪辑要点';
  return { bigNumber, cost, accent, topic };
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

export const DEFAULT_CAMERA_DURATION = 30;
export const DEFAULT_VOICE_DURATION = 20;

/** 本地规则生成演示方案：无任何外部调用 */
export function generateLocalDemoPlan(prompt: string, assets: MediaAsset[]): EditingPlan {
  const cam = assets.find((a) => a.role === 'camera');
  const voi = assets.find((a) => a.role === 'voiceover');
  const camTotal = Math.max(9, Math.min(cam?.duration || DEFAULT_CAMERA_DURATION, 36));
  const voiTotal = Math.max(6, Math.min(voi?.duration || DEFAULT_VOICE_DURATION, 24));
  const parsed = parsePrompt(prompt);

  const c1 = r2(camTotal * 0.3);
  const c2 = r2(camTotal * 0.3);
  const c3 = r2(camTotal * 0.4);
  const v1 = r2(voiTotal * 0.55);
  const v2 = r2(voiTotal - v1);

  const clips: TimelineClip[] = [];
  const segments: PlanSegment[] = [];
  let t = 0;
  let camSrc = 0;
  let voiSrc = 0;

  const add = (kind: 'camera' | 'voiceover', dur: number, label: string, note: string) => {
    const clip: TimelineClip = {
      id: uid(kind),
      track: kind,
      start: r2(t),
      duration: dur,
      label,
      assetId: kind === 'camera' ? cam?.id : voi?.id,
      sourceStart: r2(kind === 'camera' ? camSrc : voiSrc),
    };
    if (kind === 'camera') camSrc += dur;
    else voiSrc += dur;
    clips.push(clip);
    segments.push({ clipId: clip.id, kind, start: clip.start, duration: dur, note });
    t += dur;
    return clip;
  };

  const s1 = add('camera', c1, '出镜原声 · 开场', '主讲人出镜，保留同期原声，交代主题');
  const s2 = add('voiceover', v1, '独立旁白 · 数据讲解', '切换为另录旁白，出镜原声静音，避免双人声重叠');
  const s3 = add('camera', c2, '出镜原声 · 实测', '回到出镜，保留同期原声');
  const s4 = add('voiceover', v2, '独立旁白 · 操作演示', '另录旁白讲解操作，配录屏画面');
  const s5 = add('camera', c3, '出镜原声 · 收尾', '出镜收尾，保留同期原声');

  const gap1: TimelineClip = {
    id: uid('gap'),
    track: 'screen_gap',
    start: s2.start,
    duration: s2.duration,
    label: '缺录屏 · 实测数据页面',
    gapInfo: { what: '录制实测数据网页的滚动与高亮操作', focus: `画面重点：${parsed.bigNumber.value}${parsed.bigNumber.unit} 数据位置`, suggestedSeconds: Math.round(s2.duration) },
  };
  const gap2: TimelineClip = {
    id: uid('gap'),
    track: 'screen_gap',
    start: s4.start,
    duration: s4.duration,
    label: '缺录屏 · 手机操作演示',
    gapInfo: { what: '录制手机端完整操作流程（打开应用 → 发送指令 → 查看结果）', focus: '画面重点：点击位置与结果提示', suggestedSeconds: Math.round(s4.duration) },
  };
  clips.push(gap1, gap2);

  const subs: [TimelineClip, string][] = [
    [s1, `${parsed.topic}`],
    [s2, `实测数据达到 ${parsed.bigNumber.value}${parsed.bigNumber.unit}`],
    [s3, `耗时 ${parsed.cost.value}${parsed.cost.unit}`],
    [s4, '接下来是具体操作'],
    [s5, '重点回顾'],
  ];
  for (const [seg, text] of subs) {
    clips.push({
      id: uid('sub'),
      track: 'subtitle',
      start: seg.start,
      duration: seg.duration,
      label: text,
      subtitleText: text,
    });
  }

  const mk = (type: 'chapter' | 'big_number' | 'duration_cost', over: Partial<PackagingCardData>): PackagingCardData => ({
    ...presetByType(type).data,
    accentColor: parsed.accent,
    ...over,
  });
  const cards: [string, number, number, PackagingCardData][] = [
    ['章节标题 01', r2(s1.start + 0.5), 3, mk('chapter', { secondaryText: parsed.topic, captionText: '本期要点' })],
    ['大数字', r2(s2.start + 0.8), Math.min(4, r2(s2.duration - 1)), mk('big_number', { primaryText: parsed.bigNumber.value, secondaryText: parsed.bigNumber.unit })],
    ['耗时卡', r2(s3.start + 0.5), Math.min(4, r2(s3.duration - 0.5)), mk('duration_cost', { primaryText: parsed.cost.value, secondaryText: parsed.cost.unit })],
  ];
  for (const [label, start, duration, data] of cards) {
    clips.push({ id: uid('pkg'), track: 'packaging', start, duration, label, packagingData: data });
  }

  return {
    id: uid('plan'),
    prompt,
    summary: `本地规则生成：出镜原声 3 段、独立旁白 2 段交替排布，含 2 处缺录屏占位、5 条字幕和 3 张包装卡。`,
    isLocalDemo: true,
    status: 'pending',
    segments,
    missingScreens: [gap1, gap2],
    clips,
  };
}

/** 出镜原声轨与独立旁白轨是否存在时间重叠；返回重叠对列表 */
export function findMainVoiceOverlaps(clips: TimelineClip[]): [TimelineClip, TimelineClip][] {
  const cams = clips.filter((c) => c.track === 'camera');
  const vois = clips.filter((c) => c.track === 'voiceover');
  const out: [TimelineClip, TimelineClip][] = [];
  for (const a of cams) {
    for (const b of vois) {
      const overlap = Math.min(a.start + a.duration, b.start + b.duration) - Math.max(a.start, b.start);
      if (overlap > 1e-6) out.push([a, b]);
    }
  }
  return out;
}

export function validateNoMainVoiceOverlap(clips: TimelineClip[]): boolean {
  return findMainVoiceOverlaps(clips).length === 0;
}
