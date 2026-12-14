import { autoAgentTemplate, buildAgentTemplateFields } from '../constants/agentTemplates';
import { normalizeCaptionStyle } from '../constants/captionStyles';
import { clipLabel, GITHUB_STYLES, isGithubStyleId, isGithubTemplateId, makeGithubMotion } from '../constants/githubPresets';
import { PRESETS } from '../constants/presets';
import type {
  GithubStyleId,
  ProjectState,
  TimelineClip,
  WholeFilmAlignmentIssue,
  WholeFilmLayout,
  WholeFilmMainVisual,
  WholeFilmPlanSummary,
  WholeFilmReferenceSummary,
  WholeFilmThemeCategory,
  WholeFilmThemeSummary,
} from '../types';
import type { AlignmentResult } from './alignExistingCaptions';
import { normalizeAspectRatio } from './canvasFormat';
import { resolveCameraAsset } from './exportClient';
import { uid } from './localPlanGenerator';
import { fmtTime } from './media';
import { isReplaceableAiClip } from './projectState';
import { readReferenceMotion, REFERENCE_MOTION_SCHEMA, type ReferenceMotion } from './referenceMotion';
import { evaluateScreenGapCoverage } from './screenRecording';
import { CUT_COMMAND, hasArrangedTimeline } from './timelineAdjustment';
import { resolveVoiceoverAsset } from './voiceoverExport';

const round = (n: number) => Math.round(n * 1000) / 1000;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const THEME_CATEGORIES: readonly WholeFilmThemeCategory[] = ['intro', 'concept', 'cost', 'operation', 'transition', 'summary'];
const MAIN_VISUALS: readonly WholeFilmMainVisual[] = ['camera', 'screen_recording', 'motion_graphic', 'pip'];
const THEME_LAYOUTS: readonly WholeFilmLayout[] = ['top-banner', 'left-rail', 'right-rail', 'split-card', 'focus-callout', 'lower-third-safe'];
const MOTION_ROLES = ['section-title', 'key-point', 'cost-total', 'cost-breakdown', 'operation-callout', 'transition-cue', 'data-highlight', 'trim-fix'] as const;
type MotionRole = (typeof MOTION_ROLES)[number];

export const WHOLE_FILM_PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'themes', 'operations'],
  properties: {
    summary: { type: 'string' },
    themes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'start', 'end', 'category', 'mainVisual', 'styleId', 'primaryColor', 'accentColor', 'layout', 'summary'],
        properties: {
          title: { type: 'string' },
          start: { type: 'number' },
          end: { type: 'number' },
          category: { type: 'string', enum: THEME_CATEGORIES },
          mainVisual: { type: 'string', enum: MAIN_VISUALS },
          styleId: { type: 'string', enum: ['classic-orange', 'paper-editorial', 'sketch-notes', 'bold-geometry'] },
          primaryColor: { type: 'string' },
          accentColor: { type: 'string' },
          layout: { type: 'string', enum: THEME_LAYOUTS },
          summary: { type: 'string' },
        },
      },
    },
    operations: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'kind', 'themeIndex', 'role', 'triggerQuote', 'triggerStart', 'triggerEnd',
          'clipId', 'templateId', 'start', 'end', 'transparent', 'fields', 'custom',
        ],
        properties: {
          kind: { type: 'string', enum: ['trim', 'motion', 'add-motion', 'add-custom'] },
          themeIndex: { type: 'number' },
          role: { type: 'string', enum: MOTION_ROLES },
          triggerQuote: { type: 'string' },
          triggerStart: { type: 'number' },
          triggerEnd: { type: 'number' },
          clipId: { type: 'string' },
          templateId: { type: 'string' },
          start: { type: 'number' },
          end: { type: 'number' },
          transparent: { type: 'boolean' },
          fields: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['key', 'value'],
              properties: { key: { type: 'string' }, value: { type: 'string' } },
            },
          },
          custom: REFERENCE_MOTION_SCHEMA,
        },
      },
    },
  },
} as const;

export const WHOLE_FILM_REFERENCE_SCHEMA = {
  ...WHOLE_FILM_PLAN_SCHEMA,
  required: [...WHOLE_FILM_PLAN_SCHEMA.required, 'referenceNotes'],
  properties: {
    ...WHOLE_FILM_PLAN_SCHEMA.properties,
    referenceNotes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['start', 'end', 'style'],
        properties: { start: { type: 'number' }, end: { type: 'number' }, style: { type: 'string' } },
      },
    },
  },
} as const;

/** 判断自然语言指令是否要求整片重排/整片剪辑（而非单点局部微调） */
export function isWholeFilmEditRequest(raw: string, hasReference = false): boolean {
  const text = raw.trim();
  if (!text) return true;
  if (CUT_COMMAND.test(text)) return true;
  if (/^(?:那(?:你|就)?[，, ]*)?(?:你|请|帮我)?(?:接着|继续)(?:剪辑|剪|把这条剪完)(?:吧|啊|呀)?[。！! ]*$/.test(text)) return true;
  if (/(?:整片|全片|整条|从头到尾|全部|完整).{0,10}(?:剪辑|剪完|剪好|重剪|重排|精剪|包装|对齐)/.test(text)) return true;
  if (hasReference && /(?:按|照着|跟着).{0,12}(?:参考|这个风格).{0,12}(?:剪|做)/.test(text) && !/(?:第|这一|这处|选中|当前|\d+\s*秒)/.test(text)) {
    return true;
  }
  return false;
}

export function canRunWholeFilmTimeline(state: ProjectState): boolean {
  return hasArrangedTimeline(state) || state.clips.some((c) => c.track === 'camera' || c.track === 'voiceover');
}

export interface WholeFilmReadiness {
  canStart: boolean;
  blockReason?: string;
  totalDuration: number;
  voiceStart: number;
  voiceEnd: number;
  mainVoiceCount: number;
  readyMainVoiceCount: number;
  filledRecordingCount: number;
  unfilledGapCount: number;
  missingMaterials: string[];
}

export function auditWholeFilmReadiness(state: ProjectState, clips: TimelineClip[] = state.clips): WholeFilmReadiness {
  const totalDuration = round(clips.reduce((max, c) => Math.max(max, c.start + c.duration), 0));
  const mainVoices = clips
    .filter((c) => (c.track === 'camera' || c.track === 'voiceover') && c.duration > 0)
    .sort((a, b) => a.start - b.start);
  const voiceStart = mainVoices.length ? round(mainVoices[0].start) : 0;
  const voiceEnd = mainVoices.length ? round(mainVoices.reduce((m, c) => Math.max(m, c.start + c.duration), 0)) : totalDuration;

  const missingMaterials: string[] = [];
  const missingAssetIds = new Set<string>();
  let readyMainVoiceCount = 0;

  for (const clip of mainVoices) {
    const asset = clip.track === 'camera' ? resolveCameraAsset(state.assets, clip) : resolveVoiceoverAsset(state.assets, clip);
    if (!asset) {
      missingMaterials.push(`${fmtTime(clip.start)}–${fmtTime(clip.start + clip.duration)} 主讲片段「${clip.label}」尚未关联音视频素材`);
    } else if (asset.relinkStatus === 'missing_file') {
      if (!missingAssetIds.has(asset.id)) {
        missingAssetIds.add(asset.id);
        missingMaterials.push(`${asset.role === 'camera' ? '出镜视频' : '独立旁白'}「${asset.fileName || asset.name}」未关联本地文件`);
      }
    } else {
      readyMainVoiceCount++;
    }
  }

  let filledRecordingCount = 0;
  let unfilledGapCount = 0;
  for (const clip of clips) {
    if (clip.track !== 'screen_gap' || clip.duration <= 0) continue;
    const cov = evaluateScreenGapCoverage(clip, state.screenRecordings ?? []);
    if (cov.status === 'full') {
      filledRecordingCount++;
    } else if (cov.status === 'short') {
      filledRecordingCount++;
      missingMaterials.push(
        `${fmtTime(clip.start)}–${fmtTime(clip.start + clip.duration)} 录屏「${cov.recording.name}」时长不足（${cov.coveredSeconds.toFixed(1)}s / ${clip.duration.toFixed(1)}s）`,
      );
    } else if (cov.status === 'missing_ref') {
      unfilledGapCount++;
      missingMaterials.push(`${fmtTime(clip.start)}–${fmtTime(clip.start + clip.duration)} 录屏「${clip.label}」关联文件失效`);
    } else {
      unfilledGapCount++;
      missingMaterials.push(`${fmtTime(clip.start)}–${fmtTime(clip.start + clip.duration)} 待补录屏「${clip.label}」尚未回填`);
    }
  }

  if (clips.length === 0 || totalDuration < 0.5) {
    return {
      canStart: false,
      blockReason: '当前时间轴还没有可处理的片段，请先导入素材或提供口播稿。',
      totalDuration,
      voiceStart,
      voiceEnd,
      mainVoiceCount: mainVoices.length,
      readyMainVoiceCount,
      filledRecordingCount,
      unfilledGapCount,
      missingMaterials,
    };
  }

  // A promised whole edit cannot hide a long interval with no recorded or visible content.
  const playableRanges = [
    ...mainVoices.map(clip => ({ start: clip.start, end: clip.start + clip.duration })),
    ...clips.flatMap(clip => {
      if (clip.track === 'screen_gap') {
        const coverage = evaluateScreenGapCoverage(clip, state.screenRecordings ?? []);
        return coverage.status === 'full' || coverage.status === 'short'
          ? [{ start: clip.start, end: clip.start + coverage.coveredSeconds }]
          : [];
      }
      if (clip.track === 'pip' || (clip.track === 'packaging' && (clip.packagingData || clip.githubMotion || clip.referenceMotion || clip.imageMotion))) {
        return [{ start: clip.start, end: clip.start + clip.duration }];
      }
      return [];
    }),
  ].sort((a, b) => a.start - b.start);
  const reportEmpty = (start: number, end: number) => {
    if (end - start >= 2.5) missingMaterials.push(fmtTime(start) + '–' + fmtTime(end) + ' 缺少主讲、可用录屏或动效画面');
  };
  let playableUntil = 0;
  for (const range of playableRanges) {
    reportEmpty(playableUntil, range.start);
    playableUntil = Math.max(playableUntil, range.end);
  }
  if (mainVoices.length) reportEmpty(playableUntil, totalDuration);

  // A visual card can fill the frame while the source still has a missing narration span.
  for (let i = 1, covered = 0; i < mainVoices.length; i++) {
    const previous = mainVoices[i - 1];
    covered = Math.max(covered, previous.start + previous.duration);
    if (mainVoices[i].start - covered < 4) continue;
    const window = fmtTime(covered) + '–' + fmtTime(mainVoices[i].start);
    if (!missingMaterials.some(item => item.startsWith(window))) {
      missingMaterials.push(window + ' 无出镜原声或旁白，请确认是否留白或补一段声音');
    }
  }

  const hasTextEvidence = Boolean(
    state.transcripts?.camera?.trim() ||
      state.transcripts?.voiceover?.trim() ||
      state.assets.some((a) => a.sourceTranscript?.trim() || a.sourceWords?.length) ||
      clips.some((c) => c.subtitleText?.trim() || c.speechText?.trim()),
  );

  if (mainVoices.length > 0 && readyMainVoiceCount === 0 && !hasTextEvidence) {
    return {
      canStart: false,
      blockReason: '主讲音视频素材尚未关联本地文件，且缺少可用转写文稿，请先关联素材后再开始剪辑。',
      totalDuration,
      voiceStart,
      voiceEnd,
      mainVoiceCount: mainVoices.length,
      readyMainVoiceCount,
      filledRecordingCount,
      unfilledGapCount,
      missingMaterials,
    };
  }

  return {
    canStart: true,
    totalDuration,
    voiceStart,
    voiceEnd,
    mainVoiceCount: mainVoices.length,
    readyMainVoiceCount,
    filledRecordingCount,
    unfilledGapCount,
    missingMaterials,
  };
}

export function captionSafeMaxY(state: ProjectState, embeddedCaptionRisk = false): number {
  const aspect = normalizeAspectRatio(state.aspectRatio);
  const style = normalizeCaptionStyle(state.captionStyle);
  const bandHeight = aspect === '9:16' ? 13 : 11;
  const extra = embeddedCaptionRisk ? 3 : 0;
  return Math.max(56, Math.min(82, Math.round(100 - style.bottom - bandHeight - extra)));
}

export function formatWholeFilmContextForLocalEdit(plan?: WholeFilmPlanSummary): string {
  if (!plan) return '';
  const lines: string[] = [
    `整片方案（覆盖 ${fmtTime(plan.coverage.start)}–${fmtTime(plan.coverage.end)} / ${fmtTime(plan.coverage.totalDuration)}，${plan.completed ? '已完成' : '仍有待处理项'}）：`,
    ...plan.themes.slice(0, 12).map(
      (t, i) =>
        `${i + 1}. ${fmtTime(t.start)}–${fmtTime(t.end)}「${t.title}」[${t.category}/${t.mainVisual}] 风格=${t.styleId} 主色=${t.primaryColor} 强调色=${t.accentColor} 布局=${t.layout}`,
    ),
  ];
  if (plan.referenceSummary?.notes?.length) {
    lines.push('共享参考摘要：');
    lines.push(...plan.referenceSummary.notes.slice(0, 8).map((n) => `- ${fmtTime(n.start)}–${fmtTime(n.end)} ${n.style}`));
  }
  return lines.join('\n').slice(0, 3200);
}

/** 构造覆盖整条时间轴（0 至片尾）的紧凑整片快照供整片编排使用 */
export function timelineForWholeFilm(state: ProjectState, alignedClips: TimelineClip[], alignment: AlignmentResult): string {
  const readiness = auditWholeFilmReadiness(state, alignedClips);
  const safeMaxY = captionSafeMaxY(state, alignment.embeddedCaptionRisk);
  const protectedPack = alignedClips
    .filter((c) => (c.track === 'packaging' || c.track === 'pip') && (!isReplaceableAiClip(c, state.plan) || Boolean(c.imageMotion) || c.track === 'pip'))
    .sort((a, b) => a.start - b.start);
  const replaceableAiPackagingCount = alignedClips.filter(
    (c) => c.track === 'packaging' && isReplaceableAiClip(c, state.plan) && !c.imageMotion,
  ).length;

  const payload = {
    totalDuration: readiness.totalDuration,
    voiceSpan: { start: readiness.voiceStart, end: readiness.voiceEnd },
    aspectRatio: normalizeAspectRatio(state.aspectRatio),
    captionSafeMaxY: safeMaxY,
    embeddedCaptionRisk: alignment.embeddedCaptionRisk,
    replaceableAiPackagingCount,
    mainVoices: alignedClips
      .filter((c) => c.track === 'camera' || c.track === 'voiceover')
      .sort((a, b) => a.start - b.start)
      .map((c) => ({
        id: c.id,
        track: c.track,
        start: round(c.start),
        end: round(c.start + c.duration),
        sourceStart: round(c.sourceStart ?? 0),
        locked: !isReplaceableAiClip(c, state.plan),
        label: c.label.slice(0, 60),
        assetId: c.assetId,
        speech: c.speechText?.slice(0, 260),
      })),
    screenRecordings: alignedClips
      .filter((c) => c.track === 'screen_gap')
      .sort((a, b) => a.start - b.start)
      .map((c) => {
        const cov = evaluateScreenGapCoverage(c, state.screenRecordings ?? []);
        return {
          id: c.id,
          start: round(c.start),
          end: round(c.start + c.duration),
          label: c.label.slice(0, 60),
          filled: cov.status === 'full' || cov.status === 'short',
          status: cov.status,
          focus: c.gapInfo?.focus?.slice(0, 80),
          what: c.gapInfo?.what?.slice(0, 80),
        };
      }),
    subtitles: alignedClips
      .filter((c) => c.track === 'subtitle' && c.subtitleText?.trim())
      .sort((a, b) => a.start - b.start)
      .map((c) => ({
        id: c.id,
        start: round(c.start),
        end: round(c.start + c.duration),
        text: c.subtitleText!.slice(0, 120),
        locked: !isReplaceableAiClip(c, state.plan),
      })),
    protectedOverlays: protectedPack.map((c) => ({
      id: c.id,
      track: c.track,
      start: round(c.start),
      end: round(c.start + c.duration),
      label: c.label.slice(0, 60),
    })),
    unresolvedAlignments: alignment.issues.slice(0, 12).map((i) => ({ kind: i.kind, start: i.start, end: i.end, detail: i.detail.slice(0, 120) })),
    missingMaterials: readiness.missingMaterials.slice(0, 12),
    previousPlanSummary: state.wholeFilmPlan ? formatWholeFilmContextForLocalEdit(state.wholeFilmPlan).slice(0, 1200) : undefined,
  };

  let serialized = JSON.stringify(payload);
  if (serialized.length > 52_000) {
    for (const v of payload.mainVoices) if (v.speech) v.speech = v.speech.slice(0, 120);
    for (const s of payload.subtitles) s.text = s.text.slice(0, 64);
    serialized = JSON.stringify(payload);
  }
  return serialized;
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number, tol = 0.005): boolean {
  return Math.min(aEnd, bEnd) - Math.max(aStart, bStart) > tol;
}

function fieldEdits(value: unknown): Array<{ key: string; value: string }> {
  if (!Array.isArray(value) || value.length > 25) return [];
  return value
    .filter((item): item is { key: string; value: string } => typeof item?.key === 'string' && typeof item.value === 'string')
    .map((item) => ({ key: item.key.slice(0, 35), value: item.value.slice(0, 180) }));
}

function normalizePhrase(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function isNeutralColor(hex: string): boolean {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const spread = Math.max(r, g, b) - Math.min(r, g, b);
  return spread <= 26;
}

function repairCustomMotionForSafeZones(
  motion: ReferenceMotion,
  safeMaxY: number,
  theme: WholeFilmThemeSummary,
  overRecording: boolean,
  overCameraOnly: boolean,
  repairs: string[],
): ReferenceMotion | null {
  const maxPanelArea = overRecording ? 3000 : 4200; // percentage-squared (out of 10000)
  let totalOpaquePanelArea = 0;
  const layers = motion.layers.map((layer) => ({ ...layer }));

  for (const layer of layers) {
    // 1. Subtitle safe zone protection
    if (layer.y + layer.height > safeMaxY) {
      const overflow = layer.y + layer.height - safeMaxY;
      if (layer.y - overflow >= 2) {
        layer.y = round(layer.y - overflow);
        repairs.push(`自制动效「${motion.name}」已上移避让底部字幕区`);
      } else if (safeMaxY - 2 >= 4) {
        layer.y = 2;
        layer.height = round(Math.max(4, Math.min(layer.height, safeMaxY - 2)));
        repairs.push(`自制动效「${motion.name}」已压缩高度以避让底部字幕区`);
      } else {
        return null;
      }
    }

    // 2. Face safe zone protection on camera-only shots (avoid opaque center blocks over speaker face)
    if (overCameraOnly && layer.shape === 'panel' && layer.opacity >= 0.55) {
      const coversFace = overlaps(layer.x, layer.x + layer.width, 30, 70, 8) && overlaps(layer.y, layer.y + layer.height, 18, 60, 8);
      if (coversFace) {
        layer.opacity = round(Math.min(layer.opacity, 0.35));
        repairs.push(`自制动效「${motion.name}」已降低居中底板不透明度以保护人物画面`);
      }
    }

    // 3. Whitespace guard (prevent heavy opaque panels suffocating the frame / recording)
    if (layer.shape === 'panel' && layer.opacity >= 0.5) {
      totalOpaquePanelArea += layer.width * layer.height;
    }

    // 4. Unified theme palette guard: non-neutral colors align to theme primary/accent
    if (
      !isNeutralColor(layer.color) &&
      layer.color.toLowerCase() !== theme.primaryColor.toLowerCase() &&
      layer.color.toLowerCase() !== theme.accentColor.toLowerCase()
    ) {
      layer.color = layer.shape === 'text' || layer.shape === 'line' || layer.shape === 'frame' ? theme.accentColor : theme.primaryColor;
    }
  }

  if (totalOpaquePanelArea > maxPanelArea) {
    for (const layer of layers) {
      if (layer.shape === 'panel' && layer.opacity > 0.42) {
        layer.opacity = 0.42;
      }
    }
    repairs.push(`自制动效「${motion.name}」已轻量化底板以保持画面留白`);
  }

  // Re-validate through canonical readReferenceMotion after bounded repair
  return readReferenceMotion({ name: motion.name, layers }) ?? null;
}

function buildMotionClipFromOp(
  templateId: string,
  fields: Array<{ key: string; value: string }>,
  state: ProjectState,
  themeStyle: GithubStyleId,
  transparent: boolean,
  grounded: string,
  start: number,
  duration: number,
  planId: string,
  overRecording: boolean,
): TimelineClip | undefined {
  const template = autoAgentTemplate(templateId, state.aspectRatio);
  if (!template) return;
  const data = buildAgentTemplateFields(template, fields, grounded);
  if (!data) return;
  if (isGithubTemplateId(templateId)) {
    const exportMode = overRecording || transparent ? ('transparent' as const) : ('mp4' as const);
    return {
      id: uid('wf'),
      track: 'packaging',
      start,
      duration,
      label: clipLabel(templateId, data),
      githubMotion: makeGithubMotion(templateId, themeStyle, exportMode, data),
      origin: 'ai',
      planId,
    };
  }
  if (overRecording) return; // Never place opaque built-in cards over screen recordings
  const preset = PRESETS.find((item) => item.type === templateId);
  if (!preset) return;
  const { primaryText = '', secondaryText = '', eyebrow = '', captionText = '', badgeText = '' } = data;
  return {
    id: uid('wf'),
    track: 'packaging',
    start,
    duration,
    label: (preset.name + ' · ' + (secondaryText || primaryText)).slice(0, 40),
    packagingData: {
      ...preset.data,
      primaryText: String(primaryText),
      secondaryText: String(secondaryText),
      eyebrow: String(eyebrow),
      captionText: String(captionText),
      badgeText: String(badgeText),
    },
    origin: 'ai',
    planId,
  };
}

function checkQuoteEvidence(quote: string, start: number, end: number, clips: TimelineClip[]): boolean {
  const norm = normalizePhrase(quote);
  if (norm.length < 2) return true;
  const nearbyText = clips
    .filter(
      (c) =>
        (c.track === 'subtitle' || c.track === 'camera' || c.track === 'voiceover') &&
        overlaps(c.start - 4.5, c.start + c.duration + 4.5, start, end, 0),
    )
    .map((c) => normalizePhrase((c.subtitleText ?? '') + ' ' + (c.speechText ?? '')))
    .join(' ');
  if (!nearbyText) return true;
  if (nearbyText.includes(norm)) return true;
  // Check 4-char anchor or >= 60% char overlap for minor punctuation/phrasing differences
  const chars = Array.from(norm);
  let matched = 0;
  for (const ch of chars) if (nearbyText.includes(ch)) matched++;
  return matched / chars.length >= 0.65;
}

export interface WholeFilmExecutionResult {
  clips: TimelineClip[];
  wholeFilmPlan: WholeFilmPlanSummary;
  changed: boolean;
  receipts: string[];
  repairs: string[];
  skipped: number;
  validationIssues: string[];
  appliedMotionCount: number;
  replacedAiMotionCount: number;
  receiptText: string;
}

export interface ValidateWholeFilmOptions {
  defaultStyle: GithubStyleId;
  request: string;
  modelLabel: string;
  referenceSummary?: WholeFilmReferenceSummary;
}

function computeUnionCoverage(intervals: Array<{ start: number; end: number }>, spanStart: number, spanEnd: number): number {
  const clipped = intervals
    .map((r) => ({ start: Math.max(spanStart, r.start), end: Math.min(spanEnd, r.end) }))
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start);
  if (!clipped.length) return 0;
  let total = 0;
  let curStart = clipped[0].start;
  let curEnd = clipped[0].end;
  for (let i = 1; i < clipped.length; i++) {
    if (clipped[i].start <= curEnd) {
      curEnd = Math.max(curEnd, clipped[i].end);
    } else {
      total += curEnd - curStart;
      curStart = clipped[i].start;
      curEnd = clipped[i].end;
    }
  }
  return round(total + (curEnd - curStart));
}

/**
 * 第三阶段（整片校验、有限自动修复、幂等替换与一次性事务构建）：
 * - 校验覆盖（至片尾）、时间边界、字幕/句子触发对应、段落统一色与布局、费用先总后分、操作录屏优先、留白/字幕/人物保护、动效不冲突与防堆卡；
 * - 严格保留受保护手调片段、已回填录屏及素材引用；
 * - 幂等替换旧 AI 包装动效避免重复叠卡；
 * - 仅在全片覆盖完整、无未解决对齐冲突且无缺素材时标记 completed=true。
 */
export function validateAndApplyWholeFilmPlan(
  baseline: ProjectState,
  alignment: AlignmentResult,
  raw: unknown,
  options: ValidateWholeFilmOptions,
): WholeFilmExecutionResult {
  const wholeFilmId = uid('wfplan');
  const workingClips = alignment.clips.map((c) => ({ ...c }));
  const readiness = auditWholeFilmReadiness(baseline, workingClips);
  const totalDuration = readiness.totalDuration;
  const safeMaxY = captionSafeMaxY(baseline, alignment.embeddedCaptionRisk);

  const rawObj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const planSummary = typeof rawObj.summary === 'string' && rawObj.summary.trim() ? rawObj.summary.trim().slice(0, 300) : '整片主题分段与动效编排方案';
  const rawThemes = Array.isArray(rawObj.themes) ? rawObj.themes.slice(0, 16) : [];
  const rawOps = Array.isArray(rawObj.operations) ? rawObj.operations.slice(0, 36) : [];

  const repairs: string[] = [];
  const validationIssues: string[] = [];
  const receipts: string[] = [...alignment.receipts];

  // 1. Validate & normalize themes
  const themes: WholeFilmThemeSummary[] = [];
  const styleTokens = (id: GithubStyleId) => GITHUB_STYLES.find((s) => s.id === id)?.tokens ?? GITHUB_STYLES[0].tokens;

  for (const item of rawThemes) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    if (!finite(t.start) || !finite(t.end)) continue;
    let start = round(Math.max(0, t.start));
    let end = round(t.end);
    if (end > totalDuration && end - totalDuration <= 0.6) {
      end = totalDuration;
      repairs.push(`主题段「${String(t.title ?? '').slice(0, 14)}」尾端已收齐至片尾 ${fmtTime(totalDuration)}`);
    } else if (end > totalDuration) {
      end = totalDuration;
    }
    if (end - start < 0.5) continue;

    const category: WholeFilmThemeCategory = THEME_CATEGORIES.includes(t.category as WholeFilmThemeCategory)
      ? (t.category as WholeFilmThemeCategory)
      : 'concept';
    let mainVisual: WholeFilmMainVisual = MAIN_VISUALS.includes(t.mainVisual as WholeFilmMainVisual)
      ? (t.mainVisual as WholeFilmMainVisual)
      : 'camera';
    const styleId: GithubStyleId = isGithubStyleId(t.styleId) ? t.styleId : options.defaultStyle;
    const tokens = styleTokens(styleId);
    const primaryColor = typeof t.primaryColor === 'string' && HEX_COLOR.test(t.primaryColor) ? t.primaryColor : tokens.foreground;
    const accentColor = typeof t.accentColor === 'string' && HEX_COLOR.test(t.accentColor) ? t.accentColor : tokens.accent;
    const layout: WholeFilmLayout = THEME_LAYOUTS.includes(t.layout as WholeFilmLayout) ? (t.layout as WholeFilmLayout) : 'top-banner';

    // Operation themes with a filled screen recording default to screen_recording primary visual
    const hasFilledRecording = workingClips.some(
      (c) => c.track === 'screen_gap' && Boolean(c.screenRecordingId) && overlaps(c.start, c.start + c.duration, start, end, 0.3),
    );
    if (category === 'operation' && hasFilledRecording && mainVisual !== 'screen_recording' && mainVisual !== 'pip') {
      mainVisual = 'screen_recording';
      repairs.push(`操作段「${String(t.title ?? '').slice(0, 14)}」存在已补录屏，主画面已设为录屏优先`);
    }

    themes.push({
      title: typeof t.title === 'string' && t.title.trim() ? t.title.trim().slice(0, 36) : `主题段 ${themes.length + 1}`,
      start,
      end,
      category,
      mainVisual,
      styleId,
      primaryColor,
      accentColor,
      layout,
      summary: typeof t.summary === 'string' && t.summary.trim() ? t.summary.trim().slice(0, 140) : '',
    });
  }

  themes.sort((a, b) => a.start - b.start);
  // Bounded auto-repair for tiny overlaps between adjacent theme boundaries (<= 0.5s)
  for (let i = 1; i < themes.length; i++) {
    if (themes[i].start < themes[i - 1].end) {
      const ov = round(themes[i - 1].end - themes[i].start);
      if (ov <= 0.5 && themes[i].end - themes[i - 1].end >= 0.5) {
        themes[i].start = themes[i - 1].end;
      } else if (ov <= 0.5 && themes[i].start - themes[i - 1].start >= 0.5) {
        themes[i - 1].end = themes[i].start;
      }
    }
  }

  // Coverage validation
  const spanStart = readiness.voiceStart;
  const spanEnd = Math.max(readiness.voiceEnd, readiness.voiceStart + 0.5);
  const coveredSec = computeUnionCoverage(themes, spanStart, spanEnd);
  const coverageRatio = Math.min(1, round(coveredSec / Math.max(0.5, spanEnd - spanStart)));
  const maxThemeEnd = themes.reduce((m, t) => Math.max(m, t.end), 0);
  const minThemeStart = themes.length ? themes[0].start : 0;
  const reachedTail = themes.length > 0 && maxThemeEnd >= spanEnd - 2.0;

  if (themes.length === 0) {
    validationIssues.push('模型未返回有效的全片主题分段，本轮未替换现有动效');
  } else {
    if (!reachedTail) {
      validationIssues.push(`主题方案仅覆盖至 ${fmtTime(maxThemeEnd)}，未覆盖至片尾 ${fmtTime(spanEnd)}`);
    }
    if (coverageRatio < 0.8) {
      validationIssues.push(`主题方案主讲覆盖率仅 ${Math.round(coverageRatio * 100)}%（低于 80% 整片要求）`);
    }
  }

  // 2. Partition protected vs replaceable AI packaging clips (for idempotent re-run!)
  const nonPackagingClips = workingClips.filter((c) => c.track !== 'packaging');
  const protectedPackaging = workingClips.filter(
    (c) => c.track === 'packaging' && (!isReplaceableAiClip(c, baseline.plan) || Boolean(c.imageMotion)),
  );
  const replaceableAiPackaging = workingClips.filter(
    (c) => c.track === 'packaging' && isReplaceableAiClip(c, baseline.plan) && !c.imageMotion,
  );

  // Build grounded text corpus (all real transcripts + subtitles + request)
  const groundedCorpus = [
    options.request,
    baseline.transcripts?.camera,
    baseline.transcripts?.voiceover,
    ...baseline.assets.map((a) => a.sourceTranscript),
    ...workingClips.flatMap((c) => [c.speechText, c.subtitleText, JSON.stringify(c.githubMotion?.variables ?? c.packagingData ?? '')]),
  ].join('\n');

  interface CandidateMotion {
    clip: TimelineClip;
    themeIndex: number;
    role: MotionRole;
    triggerQuote: string;
    detail: string;
  }

  const candidates: CandidateMotion[] = [];
  let skipped = 0;
  let trimAppliedCount = 0;

  // 3. Validate operations
  for (const rawOp of rawOps) {
    if (!rawOp || typeof rawOp !== 'object') {
      skipped++;
      continue;
    }
    const op = rawOp as Record<string, unknown>;
    const kind = op.kind;
    if (kind !== 'trim' && kind !== 'motion' && kind !== 'add-motion' && kind !== 'add-custom') {
      skipped++;
      continue;
    }
    if (!finite(op.start) || !finite(op.end)) {
      skipped++;
      continue;
    }
    let start = round(Math.max(0, op.start));
    let end = round(op.end);
    if (end > totalDuration && end - totalDuration <= 0.5) {
      end = totalDuration;
      repairs.push(`动效时间边界已自动收齐至片尾 ${fmtTime(totalDuration)}`);
    }
    if (start < 0 || end > totalDuration + 0.005 || end - start < 0.45) {
      skipped++;
      continue;
    }

    // Handle safe AI voice trim
    if (kind === 'trim') {
      const idx = nonPackagingClips.findIndex((c) => c.id === op.clipId);
      const original = nonPackagingClips[idx];
      if (!original || (original.track !== 'camera' && original.track !== 'voiceover') || !isReplaceableAiClip(original, baseline.plan)) {
        skipped++;
        continue;
      }
      if (
        start < original.start - 0.001 ||
        end > original.start + original.duration + 0.001 ||
        Math.abs(original.start - start) > 2.001 ||
        Math.abs(original.start + original.duration - end) > 2.001
      ) {
        skipped++;
        continue;
      }
      const nextDuration = round(end - start);
      if (nextDuration < 0.5) {
        skipped++;
        continue;
      }
      const nextSourceStart = round((original.sourceStart ?? 0) + (start - original.start));
      const asset = original.track === 'camera' ? resolveCameraAsset(baseline.assets, original) : resolveVoiceoverAsset(baseline.assets, original);
      const words = asset?.sourceWords ?? [];
      const origSourceStart = original.sourceStart ?? 0;
      const origSourceEnd = origSourceStart + original.duration;
      const nextSourceEnd = nextSourceStart + nextDuration;
      if (
        !words.length ||
        !words.some((w) => w.start < origSourceEnd && w.end > origSourceStart) ||
        words.some((w) => w.start < origSourceEnd && w.end > origSourceStart && (w.start < nextSourceStart - 0.035 || w.end > nextSourceEnd + 0.035))
      ) {
        skipped++;
        continue;
      }
      if (Math.abs(start - original.start) < 0.02 && Math.abs(nextDuration - original.duration) < 0.02) continue;
      nonPackagingClips[idx] = { ...original, start, duration: nextDuration, sourceStart: nextSourceStart };
      trimAppliedCount++;
      receipts.push(`${fmtTime(start)}–${fmtTime(end)} 安全裁齐静音边缘「${original.label}」`);
      continue;
    }

    // Motion operations: resolve owning theme
    const duration = round(end - start);
    if (duration > 12) {
      skipped++;
      continue;
    }
    const mid = (start + end) / 2;
    let themeIndex =
      typeof op.themeIndex === 'number' && Number.isInteger(op.themeIndex) && op.themeIndex >= 0 && op.themeIndex < themes.length
        ? op.themeIndex
        : themes.findIndex((t) => mid >= t.start - 0.3 && mid <= t.end + 0.3);
    if (themeIndex < 0 && themes.length > 0) {
      themeIndex = themes.reduce((bestIdx, t, idx) => {
        const dist = Math.abs((t.start + t.end) / 2 - mid);
        const bestDist = Math.abs((themes[bestIdx].start + themes[bestIdx].end) / 2 - mid);
        return dist < bestDist ? idx : bestIdx;
      }, 0);
    }
    const theme: WholeFilmThemeSummary = themes[themeIndex] ?? {
      title: '全片',
      start: 0,
      end: totalDuration,
      category: 'concept',
      mainVisual: 'camera',
      styleId: options.defaultStyle,
      primaryColor: styleTokens(options.defaultStyle).foreground,
      accentColor: styleTokens(options.defaultStyle).accent,
      layout: 'top-banner',
      summary: '',
    };

    const role: MotionRole = MOTION_ROLES.includes(op.role as MotionRole) ? (op.role as MotionRole) : 'key-point';
    const triggerQuote = typeof op.triggerQuote === 'string' ? op.triggerQuote.trim().slice(0, 60) : '';
    if (triggerQuote && !checkQuoteEvidence(triggerQuote, start, end, nonPackagingClips)) {
      repairs.push(`${fmtTime(start)}–${fmtTime(end)} 动效触发句「${triggerQuote.slice(0, 16)}」与邻近口播偏差较大，已跳过`);
      skipped++;
      continue;
    }

    const overRecording = nonPackagingClips.some((c) => Boolean(c.screenRecordingId) && overlaps(c.start, c.start + c.duration, start, end, 0.05));
    const overCameraOnly =
      !overRecording && nonPackagingClips.some((c) => c.track === 'camera' && overlaps(c.start, c.start + c.duration, start, end, 0.05));

    let builtClip: TimelineClip | undefined;
    let detail = '';

    if (kind === 'add-custom') {
      const parsed = readReferenceMotion(op.custom);
      if (!parsed) {
        skipped++;
        continue;
      }
      const repaired = repairCustomMotionForSafeZones(parsed, safeMaxY, theme, overRecording, overCameraOnly, repairs);
      if (!repaired) {
        skipped++;
        continue;
      }
      builtClip = {
        id: uid('wfc'),
        track: 'packaging',
        start,
        duration,
        label: '自制动效 · ' + repaired.name,
        referenceMotion: repaired,
        origin: 'ai',
        planId: wholeFilmId,
      };
      detail = '自制动效';
    } else {
      const templateId = typeof op.templateId === 'string' ? op.templateId.trim() : '';
      const fields = fieldEdits(op.fields);
      const wantTransparent = op.transparent === true || overRecording || overCameraOnly;
      builtClip = buildMotionClipFromOp(
        templateId,
        fields,
        baseline,
        theme.styleId,
        wantTransparent,
        groundedCorpus,
        start,
        duration,
        wholeFilmId,
        overRecording,
      );
      if (!builtClip) {
        skipped++;
        continue;
      }
      detail = overRecording && builtClip.githubMotion?.exportMode === 'transparent' ? '透明叠加模板' : '套用模板';
    }

    candidates.push({ clip: builtClip, themeIndex, role, triggerQuote, detail });
  }

  // 4. Enforce domain rule: Cost themes must present total price BEFORE breakdown (讲费用先总价再分项)
  const costTotalsByTheme = new Map<number, number>();
  for (const cand of candidates) {
    if (themes[cand.themeIndex]?.category === 'cost' && cand.role === 'cost-total') {
      const prev = costTotalsByTheme.get(cand.themeIndex);
      if (prev === undefined || cand.clip.start < prev) costTotalsByTheme.set(cand.themeIndex, cand.clip.start);
    }
  }
  const orderedCandidates = candidates.filter((cand) => {
    const theme = themes[cand.themeIndex];
    if (theme?.category === 'cost' && cand.role === 'cost-breakdown') {
      const totalStart = costTotalsByTheme.get(cand.themeIndex);
      if (totalStart !== undefined && cand.clip.start < totalStart - 0.05) {
        repairs.push(`费用段「${theme.title}」分项动效早于总价，已按「先总价再分项」规则跳过早出分项`);
        skipped++;
        return false;
      }
    }
    return true;
  });

  // 5. Anti-card-stacking density control + conflict resolution against protected packaging & adjacent AI motions
  orderedCandidates.sort((a, b) => a.clip.start - b.clip.start);

  const globalMaxMotions = Math.max(6, Math.min(20, Math.ceil(totalDuration / 3.8)));
  const countByTheme = new Map<number, number>();
  const acceptedMotions: CandidateMotion[] = [];

  for (const cand of orderedCandidates) {
    if (acceptedMotions.length >= globalMaxMotions) {
      repairs.push(`已达到整片留白密度上限（${globalMaxMotions} 处），跳过多余动效以避免堆卡`);
      skipped++;
      break;
    }

    const theme = themes[cand.themeIndex];
    const themeDur = theme ? Math.max(1, theme.end - theme.start) : 6;
    const themeCap = Math.min(4, Math.max(2, Math.ceil(themeDur / 4.2)));
    const usedInTheme = countByTheme.get(cand.themeIndex) ?? 0;
    if (usedInTheme >= themeCap) {
      repairs.push(`主题段「${theme?.title ?? ''}」已达防堆卡上限（${themeCap} 处），跳过多余卡片`);
      skipped++;
      continue;
    }

    let start = cand.clip.start;
    let end = round(cand.clip.start + cand.clip.duration);

    // Never collide with protected manual packaging clips!
    if (protectedPackaging.some((p) => overlaps(start, end, p.start, p.start + p.duration, 0.01))) {
      skipped++;
      continue;
    }

    // Deduplicate or bounded auto-repair overlap against previous accepted AI motion
    const prev = acceptedMotions.at(-1);
    if (prev) {
      const prevEnd = round(prev.clip.start + prev.clip.duration);
      const gap = round(start - prevEnd);
      if (gap < 0) {
        const overlapSec = -gap;
        if (overlapSec <= 0.6) {
          // Bounded auto-repair: shift start to leave 0.15s breathing gap, or trim previous tail
          const shiftedStart = round(prevEnd + 0.15);
          if (end - shiftedStart >= 0.6) {
            start = shiftedStart;
            repairs.push(`动效「${cand.clip.label}」与前段轻微重叠 ${overlapSec.toFixed(2)}s，已自动顺延留出呼吸间隙`);
          } else {
            const trimmedPrevEnd = round(start - 0.15);
            if (trimmedPrevEnd - prev.clip.start >= 0.6) {
              prev.clip = { ...prev.clip, duration: round(trimmedPrevEnd - prev.clip.start) };
              repairs.push(`前段动效「${prev.clip.label}」尾部已收齐 ${overlapSec.toFixed(2)}s 以避免重叠`);
            } else {
              skipped++;
              continue;
            }
          }
        } else {
          skipped++;
          continue;
        }
      }
    }

    const finalDur = round(end - start);
    if (finalDur < 0.5) {
      skipped++;
      continue;
    }
    const finalClip: TimelineClip = { ...cand.clip, start, duration: finalDur };
    acceptedMotions.push({ ...cand, clip: finalClip });
    countByTheme.set(cand.themeIndex, usedInTheme + 1);
  }

  // 6. Idempotent packaging assembly: only replace old replaceable AI packaging when new motions succeeded
  const shouldReplaceAiPackaging = acceptedMotions.length > 0;
  const finalPackaging = shouldReplaceAiPackaging
    ? [...protectedPackaging, ...acceptedMotions.map((m) => m.clip)]
    : [...protectedPackaging, ...replaceableAiPackaging];

  for (const m of acceptedMotions) {
    const tEnd = round(m.clip.start + m.clip.duration);
    const quoteHint = m.triggerQuote ? `（触发句：「${m.triggerQuote.slice(0, 18)}」）` : '';
    receipts.push(`${fmtTime(m.clip.start)}–${fmtTime(tEnd)} ${m.detail}「${m.clip.label}」${quoteHint}`);
  }

  const finalClips = [...nonPackagingClips, ...finalPackaging].sort((a, b) => a.start - b.start);
  const changed =
    alignment.alignedCount > 0 ||
    alignment.voiceFixedCount > 0 ||
    trimAppliedCount > 0 ||
    shouldReplaceAiPackaging;

  const finalReadiness = auditWholeFilmReadiness(baseline, finalClips);
  const unresolvedIssues: WholeFilmAlignmentIssue[] = alignment.issues;

  // Honest completion determination: NEVER claim completed if coverage is incomplete, alignments unresolved, or materials missing!
  const completed =
    themes.length > 0 &&
    reachedTail &&
    coverageRatio >= 0.98 &&
    unresolvedIssues.length === 0 &&
    finalReadiness.missingMaterials.length === 0 &&
    validationIssues.length === 0 &&
    (acceptedMotions.length > 0 || alignment.alignedCount > 0 || protectedPackaging.length > 0);

  const wholeFilmPlan: WholeFilmPlanSummary = {
    id: wholeFilmId,
    updatedAt: new Date().toISOString(),
    model: options.modelLabel,
    summary: planSummary,
    coverage: {
      start: minThemeStart,
      end: maxThemeEnd,
      totalDuration: finalReadiness.totalDuration,
      ratio: coverageRatio,
      reachedTail,
    },
    themes,
    ...(options.referenceSummary ? { referenceSummary: options.referenceSummary } : baseline.wholeFilmPlan?.referenceSummary ? { referenceSummary: baseline.wholeFilmPlan.referenceSummary } : {}),
    alignment: {
      alignedCount: alignment.alignedCount,
      unresolved: unresolvedIssues,
    },
    missingMaterials: finalReadiness.missingMaterials,
    completed,
  };

  const receiptText = formatWholeFilmReceipt({
    plan: wholeFilmPlan,
    receipts,
    repairs,
    skipped,
    validationIssues,
    appliedMotionCount: acceptedMotions.length,
    replacedAiMotionCount: shouldReplaceAiPackaging ? replaceableAiPackaging.length : 0,
    protectedCount: protectedPackaging.length,
    filledRecordingCount: finalReadiness.filledRecordingCount,
  });

  return {
    clips: changed ? finalClips : baseline.clips,
    wholeFilmPlan,
    changed,
    receipts,
    repairs,
    skipped,
    validationIssues,
    appliedMotionCount: acceptedMotions.length,
    replacedAiMotionCount: shouldReplaceAiPackaging ? replaceableAiPackaging.length : 0,
    receiptText,
  };
}

const VISUAL_LABELS: Record<WholeFilmMainVisual, string> = {
  camera: '人物出镜',
  screen_recording: '录屏优先',
  motion_graphic: '图形动效',
  pip: '画中画',
};

const LAYOUT_LABELS: Record<WholeFilmLayout, string> = {
  'top-banner': '顶部横幅留白',
  'left-rail': '左侧信息栏',
  'right-rail': '右侧信息栏',
  'split-card': '分区卡片',
  'focus-callout': '局部高亮标注',
  'lower-third-safe': '下三分之一安全区',
};

function styleName(id: GithubStyleId): string {
  return GITHUB_STYLES.find((s) => s.id === id)?.name ?? id;
}

function formatWholeFilmReceipt(info: {
  plan: WholeFilmPlanSummary;
  receipts: string[];
  repairs: string[];
  skipped: number;
  validationIssues: string[];
  appliedMotionCount: number;
  replacedAiMotionCount: number;
  protectedCount: number;
  filledRecordingCount: number;
}): string {
  const { plan, receipts, repairs, skipped, validationIssues, appliedMotionCount, replacedAiMotionCount, protectedCount, filledRecordingCount } = info;
  const lines: string[] = [];

  if (plan.completed) {
    lines.push(`整片剪辑已完成（模型：${plan.model || '当前模型'}，一次性提交，可撤销）。`);
  } else {
    lines.push(`整片处理已执行可安全落地的改动，但尚有未完成项，不能判定为全部剪完（模型：${plan.model || '当前模型'}，可一次性撤销）。`);
  }

  lines.push(
    `处理范围：${fmtTime(plan.coverage.start)}–${fmtTime(plan.coverage.end)} / 总长 ${fmtTime(plan.coverage.totalDuration)}（主题段 ${plan.themes.length} 段，主讲覆盖率 ${Math.round(plan.coverage.ratio * 100)}%，覆盖至片尾：${plan.coverage.reachedTail ? '是' : '否'}）。`,
  );
  lines.push(
    `执行统计：对齐字幕 ${plan.alignment.alignedCount} 条，应用动效 ${appliedMotionCount} 处${replacedAiMotionCount ? `（替换旧 AI 动效 ${replacedAiMotionCount} 处，无重复叠加）` : ''}，保留受保护动效 ${protectedCount} 处与已补录屏 ${filledRecordingCount} 段。`,
  );

  if (plan.themes.length) {
    lines.push('\n全片主题分段：');
    for (const t of plan.themes) {
      lines.push(
        `- ${fmtTime(t.start)}–${fmtTime(t.end)}「${t.title}」（主画面：${VISUAL_LABELS[t.mainVisual]}，统一风格：${styleName(t.styleId)}，布局：${LAYOUT_LABELS[t.layout]}）`,
      );
    }
  }

  if (receipts.length) {
    lines.push('\n已落地改动：');
    for (const r of receipts.slice(0, 24)) lines.push(`- ${r}`);
    if (receipts.length > 24) lines.push(`- 其余 ${receipts.length - 24} 处已同步提交。`);
  }

  if (repairs.length) {
    const uniqueRepairs = [...new Set(repairs)];
    lines.push('\n自动校验与有限修复：');
    for (const r of uniqueRepairs.slice(0, 8)) lines.push(`- ${r}`);
  }

  if (skipped > 0) {
    lines.push(`\n另有 ${skipped} 项动效/调整因与受保护片段冲突、越界或无文稿依据，已自动跳过并保留原样。`);
  }

  if (validationIssues.length) {
    lines.push('\n整片校验未通过项：');
    for (const issue of validationIssues) lines.push(`- ${issue}`);
  }

  if (plan.alignment.unresolved.length) {
    lines.push('\n对齐待解决 / 冲突清单：');
    for (const issue of plan.alignment.unresolved) lines.push(`- ${issue.detail}`);
  }

  if (plan.missingMaterials.length) {
    lines.push('\n缺少 / 待补素材清单：');
    for (const m of plan.missingMaterials) lines.push(`- ${m}`);
  }

  if (plan.referenceSummary?.notes?.length) {
    const ref = plan.referenceSummary;
    lines.push(
      `\n${ref.reused ? '沿用已完成的逐秒参考摘要' : '逐秒读取参考画面'}（共 ${ref.frameCount} 个时间点${ref.sections > 1 ? `，分 ${ref.sections} 段` : ''}）：`,
    );
    for (const note of ref.notes) lines.push(`- ${fmtTime(note.start)}–${fmtTime(note.end)} ${note.style}`);
  }

  return lines.join('\n');
}
