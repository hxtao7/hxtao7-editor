import type {
  AnalysisMode,
  EditingPlan,
  GithubStyleId,
  MediaAsset,
  PlanSegment,
  TimelineClip,
} from '../types';
import type { ScreenRecording, WebRecordingStep } from '../types';
import { isReferenceTemplate, referenceMotionVariables } from '../constants/referenceTemplates';
import type { RawModelMotion, RawModelPlan } from '../server/analysisApi';
import { clipLabel, isGithubTemplateId, isAutoMotionTemplateId, makeGithubMotion, templateDef, type AutoMotionTemplateId } from '../constants/githubPresets';
import { autoAgentTemplate, buildAgentTemplateFields } from '../constants/agentTemplates';
import { PRESETS } from '../constants/presets';
import { uid, validateNoMainVoiceOverlap } from './localPlanGenerator';

const MIN_SEGMENT_DURATION = 0.5;

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function finiteNonNeg(n: unknown, fallback = 0): number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? r2(n) : fallback;
}

function buildMotionVariables(templateId: AutoMotionTemplateId, m: RawModelMotion): Record<string, string | number> | null {
  const title = typeof m.title === 'string' ? m.title.trim().slice(0, 120) : '';
  if (!title) return null;
  const subtitle = typeof m.subtitle === 'string' ? m.subtitle.trim().slice(0, 200) : '';

  switch (templateId) {
    case 'chapter-title':
      return { sectionNumber: '', title, subtitle, note: '' };
    case 'keyword-blast':
      return { kicker: '', keyword: title, subtitle, note: '' };
    case 'key-point-marker':
      return { kicker: '', point: title, source: '' };
  }
}

export interface ValidatePlanOptions {
  mode: AnalysisMode;
  prompt: string;
  assets: MediaAsset[];
  hasTimestamps: boolean;
  motionSourceText?: string;
  styleId?: GithubStyleId;
  reference?: {duration:number;frameCount:number};
  aspectRatio?: '16:9' | '9:16';
  screenRecordings?: ScreenRecording[];
}

export function normalizeWebTask(rawUrl: unknown, rawSteps: unknown) {
  let webUrl: string | undefined;
  if (typeof rawUrl === 'string' && rawUrl.length <= 2048 && rawUrl.trim()) {
    try {
      const url = new URL(rawUrl.trim());
      if (url.protocol === 'https:' && !url.username && !url.password) webUrl = url.href;
    } catch { /* 待用户补录网页地址 */ }
  }
  const webSteps: WebRecordingStep[] = [];
  if (Array.isArray(rawSteps)) for (const step of (rawSteps as any[]).slice(0,12)) {
    if (!step || typeof step !== 'object') continue;
    if (step.action==='click' && ['button','tab','link'].includes(step.role) &&
        typeof step.name==='string' && step.name.trim() && step.name.trim().length<=200) {
      webSteps.push({action:'click',role:step.role,name:step.name.trim()});
    } else if (step.action==='scroll' && typeof step.pixels==='number' && Number.isFinite(step.pixels) && Math.abs(step.pixels)<=3000 && step.pixels!==0) {
      webSteps.push({action:'scroll',pixels:Math.round(step.pixels)});
    } else if (step.action==='wait' && typeof step.ms==='number' && Number.isFinite(step.ms) && step.ms>=100 && step.ms<=5000) {
      webSteps.push({action:'wait',ms:Math.round(step.ms)});
    }
  }
  return {...(webUrl ? {webUrl} : {}),...(webSteps.length ? {webSteps} : {})};
}

export function validateAndBuildEditingPlan(raw: RawModelPlan, options: ValidatePlanOptions): EditingPlan {
  const warnings: string[] = [];
  const strictSources = options.assets.some(asset=>asset.sourceKind==='timeline-import');
  const roleAssets = {
    camera: options.assets.filter(asset=>asset.role==='camera' && asset.sourceKind!=='avatar'),
    voiceover: options.assets.filter(asset=>asset.role==='voiceover'),
  };
  const missingRoleNotified = new Set<string>();

  const normalizedSegments = (Array.isArray(raw.segments) ? raw.segments : [])
    .filter((s) => s && (s.kind === 'camera' || s.kind === 'voiceover'))
    .map((s) => ({
      kind: s.kind,
      sourceId: typeof s.sourceId === 'string' ? s.sourceId : '',
      start: finiteNonNeg(s.start, 0),
      duration: finiteNonNeg(s.duration, 3),
      sourceStart: finiteNonNeg(s.sourceStart, 0),
      label: (typeof s.label === 'string' && s.label.trim()) || (s.kind === 'camera' ? '出镜原声' : '独立旁白'),
      note: (typeof s.note === 'string' && s.note.trim()) || '粗排段落',
      subtitleText: typeof s.subtitleText === 'string' ? s.subtitleText.trim() : '',
      speechText: typeof s.speechText === 'string' ? s.speechText.trim().slice(0,5000) : typeof s.subtitleText === 'string' ? s.subtitleText.trim().slice(0,5000) : '',
    }))
    .sort((a, b) => a.start - b.start);

  const clips: TimelineClip[] = [];
  const segments: PlanSegment[] = [];
  let voiceCursor = 0;
  let overlapFixed = false;
  let durationClamped = false;
  let skippedShortSegment = false;
  let zeroDurationAsset = false;

  for (const s of normalizedSegments) {
    const candidates = roleAssets[s.kind];
    const asset = s.sourceId ? candidates.find(item=>item.id===s.sourceId) : (!strictSources || candidates.length === 1 ? candidates[0] : undefined);
    if ((s.sourceId || (strictSources && candidates.length > 1)) && !asset) {
      warnings.push('已跳过未能匹配原始素材的片段：'+s.label);
      continue;
    }
    const sourceStart = s.sourceStart;
    let duration = s.duration;

    if (asset) {
      if (!Number.isFinite(asset.duration) || asset.duration <= 0) {
        zeroDurationAsset = true;
        continue;
      }
      const available = Math.floor(Math.max(0, asset.duration - sourceStart + 1e-9) * 100) / 100;
      if (duration > available) {
        duration = available;
        durationClamped = true;
      }
    } else if (!missingRoleNotified.has(s.kind)) {
      missingRoleNotified.add(s.kind);
      warnings.push(
        s.kind === 'camera'
          ? '未导入出镜视频素材，出镜片段为文稿试排占位。'
          : '未导入独立旁白素材，旁白片段为文稿试排占位。',
      );
    }

    if (duration < MIN_SEGMENT_DURATION) {
      skippedShortSegment = true;
      continue;
    }

    let start = s.start;
    if (start < voiceCursor - 1e-6) {
      start = r2(voiceCursor);
      overlapFixed = true;
    }
    voiceCursor = r2(start + duration);

    const clipId = uid(s.kind);
    const clip: TimelineClip = {
      id: clipId,
      track: s.kind,
      start,
      duration,
      label: asset ? s.label : `${s.label}（试排占位）`,
      assetId: asset?.id,
      sourceStart,
      ...(s.speechText ? {speechText:s.speechText} : {}),
    };
    clips.push(clip);
    segments.push({ clipId, kind: s.kind, start, duration, note: s.note });

    if (s.subtitleText) {
      clips.push({
        id: uid('sub'),
        track: 'subtitle',
        start,
        duration,
        label: s.subtitleText,
        subtitleText: s.subtitleText,
      });
    }
  }

  if (zeroDurationAsset) {
    warnings.push('已导入素材时长为 0 秒，已跳过对应音轨片段。');
  }
  if (skippedShortSegment) {
    warnings.push('部分片段可用时长不足 0.5 秒，已跳过。');
  }
  if (durationClamped) {
    warnings.push('部分裁段超出已导入素材总时长，已自动裁切到素材边界内。');
  }
  if (overlapFixed) {
    warnings.push('检测到出镜原声与独立旁白时间重叠，已自动顺延错开。');
  }
  if (!validateNoMainVoiceOverlap(clips)) {
    warnings.push('警告：主讲音轨仍存在时间重叠，请手动微调。');
  }

  const missingScreens: TimelineClip[] = [];
  for (const g of Array.isArray(raw.screenGaps) ? raw.screenGaps : []) {
    if (!g || typeof g !== 'object') continue;
    const start = finiteNonNeg(g.start, 0);
    const duration = Math.max(0.5, finiteNonNeg(g.duration, 3));
    const rawLabel = typeof g.label === 'string' && g.label.trim() ? g.label.trim() : '待补录屏';
    const label = rawLabel.startsWith('缺录屏') ? rawLabel : `缺录屏 · ${rawLabel}`;
    const what = typeof g.what === 'string' && g.what.trim() ? g.what.trim() : '录制对应操作画面';
    const focus = typeof g.focus === 'string' && g.focus.trim() ? g.focus.trim() : '突出关键操作与结果区域';
    const picked = options.reference && typeof g.recordingId==='string'
      ? options.screenRecordings?.find(rec=>rec.id===g.recordingId&&rec.duration+0.05>=duration)
      : undefined;
    const gapClip: TimelineClip = {
      id: uid('gap'),
      track: 'screen_gap',
      start,
      duration,
      label: picked ? '录屏 · '+picked.name : label,
      ...(picked?{screenRecordingId:picked.id,sourceStart:0}:{}),
      gapInfo: { what, focus, suggestedSeconds: Math.round(duration), ...normalizeWebTask(g.webUrl,g.webSteps) },
    };
    clips.push(gapClip);
    if(!picked) missingScreens.push(gapClip);
  }

  const styleId: GithubStyleId = options.styleId ?? 'classic-orange';
  for (const m of Array.isArray(raw.motions) ? raw.motions : []) {
    if (!m || typeof m !== 'object') continue;
    if (Array.isArray(m.fields)) {
      const template = typeof m.templateId==='string' ? autoAgentTemplate(m.templateId,options.aspectRatio) : undefined;
      const values = template && buildAgentTemplateFields(template,m.fields,options.motionSourceText);
      if (!template || !values) {
        warnings.push('已跳过画幅不符、缺少素材或文案不完整的动效：'+String(m.templateId));
        continue;
      }
      const start = finiteNonNeg(m.start,0);
      const duration = Math.min(15,Math.max(0.5,finiteNonNeg(m.duration,template.duration)));
      if (isGithubTemplateId(template.id)) {
        clips.push({id:uid('gh'),track:'packaging',start,duration,label:clipLabel(template.id,values),
          githubMotion:makeGithubMotion(template.id,styleId,'mp4',values)});
      } else {
        const preset = PRESETS.find(item=>item.type===template.id);
        if (preset) {
          const {eyebrow='',primaryText='',secondaryText='',captionText='',badgeText=''}=values;
          clips.push({id:uid('pkg'),track:'packaging',start,duration,label:(preset.name+' · '+(secondaryText||primaryText)).slice(0,40),
            packagingData:{...preset.data,eyebrow:String(eyebrow),primaryText:String(primaryText),secondaryText:String(secondaryText),captionText:String(captionText),badgeText:String(badgeText)}});
        }
      }
      continue;
    }
    const autoTemplate = isAutoMotionTemplateId(m.templateId) ? m.templateId : undefined;
    const selectedTemplate = autoTemplate ?? (options.reference && isReferenceTemplate(m.templateId,options.aspectRatio) ? m.templateId : undefined);
    if (!selectedTemplate || !isGithubTemplateId(selectedTemplate)) {
      warnings.push(`已忽略未授权的动效模板 ID：${String(m.templateId)}`);
      continue;
    }
    const vars = autoTemplate ? buildMotionVariables(autoTemplate,m) : referenceMotionVariables(selectedTemplate,m);
    if (!vars) {
      warnings.push(`已忽略缺少主文案的动效建议（${m.templateId}）。`);
      continue;
    }
    const def = templateDef(selectedTemplate);
    const start = finiteNonNeg(m.start, 0);
    const duration = Math.min(15, Math.max(0.5, finiteNonNeg(m.duration, def.duration)));
    const gm = makeGithubMotion(selectedTemplate, styleId, 'mp4', vars);
    clips.push({
      id: uid('gh'),
      track: 'packaging',
      start,
      duration,
      label: `${def.name} · ${String(m.title).trim()}`.slice(0, 40),
      githubMotion: gm,
    });
  }

  const timingNote = options.hasTimestamps
    ? '参考文稿时间戳生成（应用后可继续微调）'
    : '粗排 · 时间估算（未提供时间戳，非逐字同步）';

  return {
    id: uid('plan'),
    prompt: options.prompt,
    summary: (typeof raw.summary === 'string' && raw.summary.trim()) || 'GPT 已生成剪辑方案。',
    ...(options.reference?{reference:{...options.reference,notes:typeof raw.referenceNotes==='string'?raw.referenceNotes.trim().slice(0,500):''}}:{}),
    isLocalDemo: false,
    analysisMode: options.mode,
    isRoughCut: !options.hasTimestamps,
    timingNote,
    validationWarnings: warnings,
    status: 'pending',
    segments,
    missingScreens,
    clips,
  };
}
