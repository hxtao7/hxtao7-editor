import type {
  ChatMessage,
  EditingPlan,
  GithubExportMode,
  GithubMotionClipData,
  GithubStyleId,
  ImageMotionClipData,
  MediaAsset,
  PackagingCardData,
  PictureInPictureClipData,
  PresetCardType,
  ProjectState,
  ScreenRecording,
  TimelineClip,
  TrackId,
} from '../types';
import { generateLocalDemoPlan, uid } from './localPlanGenerator';
import { canColorGrade, normalizeColorGrade } from './colorGrade';
import { presetByType } from '../constants/presets';
import { clipLabel, templateDef } from '../constants/githubPresets';
import { computeImageMotionDuration } from './imageMotion';
import { canChangeClipSpeed, canScaleClip, clipAudioVolume, clipPlaybackRate, insertVisualOverlay, mediaTimeAt, motionTimeAt, normalizeMediaScale, normalizePlaybackRate, normalizeTimelineLane, terminalFadeOutSeconds, type TimelinePositions } from './timelineEditing';
import type { TitleStyle } from './titleStyles';
import { getPipPresetMeta, resolvePipPreset } from './pipMotion';

export const MIN_CLIP_DURATION = 0.5;

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function emptyProject(): ProjectState {
  return { name: '', assets: [], screenRecordings: [], clips: [], plan: null, messages: [], preApplyClips: null, timelineLayerOrder: 2 };
}

export function timelineDuration(clips: TimelineClip[]): number {
  const end = clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
  return Math.max(end, 10);
}

export function maxClipDuration(clip: TimelineClip, assets: MediaAsset[]): number | null {
  if (clip.track !== 'camera' && clip.track !== 'voiceover') return null;
  const asset = clip.assetId
    ? assets.find((item) => item.id === clip.assetId)
    : assets.find((item) => item.role === clip.track && item.sourceKind !== 'microphone')
      ?? assets.find((item) => item.role === clip.track);
  if (!asset || !Number.isFinite(asset.duration) || asset.duration <= 0) return null;
  return Math.floor(Math.max(0, (asset.duration - (clip.sourceStart ?? 0)) / clipPlaybackRate(clip) + 1e-9) * 100) / 100;
}

export function clampClipDuration(clip: TimelineClip, rawDuration: number, assets: MediaAsset[]): number {
  const safe = Number.isFinite(rawDuration) ? r2(rawDuration) : clip.duration;
  const minimum = minimumClipDuration(clip);
  let next = Math.max(minimum, safe);
  const maxDur = maxClipDuration(clip, assets);
  if (maxDur !== null) {
    if (maxDur >= minimum) {
      next = Math.min(next, maxDur);
    } else {
      return clip.duration;
    }
  }
  return r2(next);
}

function minimumClipDuration(clip: TimelineClip): number {
  return Math.min(.04, clip.duration);
}

export function canTrimClipLeft(clip: TimelineClip): boolean {
  return !clip.locked && (canChangeClipSpeed(clip) || clip.track === 'subtitle' || clip.imageMotion?.focusPoints.length === 0);
}

export function getLeftTrim(clip: TimelineClip, requestedStart: number) {
  const end = clip.start + clip.duration;
  const minStart = canChangeClipSpeed(clip)
    ? Math.max(0, Math.ceil((clip.start - (clip.sourceStart ?? 0) / clipPlaybackRate(clip) - 1e-9) * 100) / 100)
    : clip.track === 'subtitle' || clip.imageMotion?.focusPoints.length === 0 ? 0 : clip.start;
  const maxStart = Math.max(minStart, Math.floor((end - minimumClipDuration(clip) + 1e-9) * 100) / 100);
  const start = Math.min(maxStart, Math.max(minStart, clampClipStart(requestedStart, clip.start)));
  return { start, duration: roundSourceTime(end - start) };
}

export function canSplitTimelineClip(clip: TimelineClip, playhead: number): boolean {
  const at = clampClipStart(playhead);
  const minimum = minimumClipDuration(clip);
  return (canTrimClipLeft(clip) || (!clip.locked && clip.githubMotion !== undefined)) &&
    at - clip.start + 1e-9 >= minimum &&
    clip.start + clip.duration - at + 1e-9 >= minimum;
}

function roundSourceTime(seconds: number): number {
  return Math.round(seconds * 1e6) / 1e6;
}

export function setClipSpeed(state: ProjectState, id: string, rate: number): ProjectState {
  const clip = state.clips.find((item) => item.id === id);
  if (!clip || clip.locked || !canChangeClipSpeed(clip) || !Number.isFinite(rate)) return state;
  const playbackRate = normalizePlaybackRate(rate);
  const previousRate = clipPlaybackRate(clip);
  if (playbackRate === previousRate) return state;
  return replaceClip(state, id, [{
    ...clip, playbackRate, duration: roundSourceTime(clip.duration * previousRate / playbackRate), origin: 'manual',
  }]);
}

function replaceClip(state: ProjectState, id: string, replacements: TimelineClip[]): ProjectState {
  return { ...state, clips: state.clips.flatMap((clip) => clip.id === id ? replacements : [clip]), preApplyClips: null };
}

export function trimClipLeft(state: ProjectState, id: string, requestedStart: number): ProjectState {
  const clip = state.clips.find((item) => item.id === id);
  if (!clip || !canTrimClipLeft(clip)) return state;
  const trim = getLeftTrim(clip, requestedStart);
  if (trim.start === clip.start) return state;
  const sourceStart = canChangeClipSpeed(clip) ? roundSourceTime(Math.max(0, mediaTimeAt(clip, trim.start))) : clip.sourceStart;
  return replaceClip(state, id, [{ ...clip, ...trim, sourceStart, origin: 'manual' }]);
}

export function getRightTrimDuration(
  clip: TimelineClip, requestedDuration: number, assets: MediaAsset[], recordings: ScreenRecording[] = [],
): number {
  const duration = clampClipDuration(clip, requestedDuration, assets);
  if (clip.githubMotion) {
    const end = motionTimeAt(clip.duration, clip.duration, 1, clip.githubMotion.playbackRange);
    const start = motionTimeAt(0, clip.duration, 1, clip.githubMotion.playbackRange);
    const span = end - start;
    if (span <= 0 || end >= 1) return Math.min(duration, clip.duration);
    const timedDuration = clip.duration - terminalFadeOutSeconds(clip);
    const available = clip.duration + timedDuration * (1 - end) / span;
    return Math.min(duration, Math.floor((available + 1e-8) * 100) / 100);
  }
  if (clip.track === 'screen_gap' && clip.screenRecordingId) {
    const recording = recordings.find(rec => rec.id === clip.screenRecordingId);
    if (recording && recording.duration > (clip.sourceStart ?? 0)) {
      const available = (recording.duration - (clip.sourceStart ?? 0)) / clipPlaybackRate(clip);
      return Math.min(duration, Math.max(minimumClipDuration(clip), Math.floor((available + 1e-8) * 100) / 100));
    }
  }
  return duration;
}

export function trimClipRight(state: ProjectState, id: string, requestedDuration: number): ProjectState {
  const clip = state.clips.find(item => item.id === id);
  if (!clip || clip.locked) return state;
  const duration = getRightTrimDuration(clip, requestedDuration, state.assets, state.screenRecordings);
  if (duration === clip.duration) return state;
  const next: TimelineClip = { ...clip, duration, origin: 'manual' };
  if (clip.githubMotion) {
    const timedDuration = clip.duration - terminalFadeOutSeconds(clip);
    const nextTimedDuration = duration - terminalFadeOutSeconds(next);
    const start = motionTimeAt(0, timedDuration, 1, clip.githubMotion.playbackRange);
    const end = motionTimeAt(timedDuration, timedDuration, 1, clip.githubMotion.playbackRange);
    next.githubMotion = { ...clip.githubMotion, playbackRange: {
      start, end: Math.min(1, start + (end - start) * nextTimedDuration / Math.max(.04, timedDuration)),
    } };
  }
  return replaceClip(state, id, [next]);
}

export function splitTimelineClip(state: ProjectState, id: string, playhead: number, newId: string): ProjectState {
  const clip = state.clips.find((item) => item.id === id);
  if (!clip || !canSplitTimelineClip(clip, playhead)) return state;
  const start = clampClipStart(playhead);
  const sourceStart = canChangeClipSpeed(clip) ? roundSourceTime(mediaTimeAt(clip, start)) : clip.sourceStart;
  const left: TimelineClip = { ...clip, duration: roundSourceTime(start - clip.start), origin: 'manual' };
  const right: TimelineClip = { ...clip, id: newId, start,
    duration: roundSourceTime(clip.start + clip.duration - start), sourceStart,
    transitionIn: undefined, origin: 'manual' };
  if (clip.githubMotion) {
    const motion = clip.githubMotion;
    const timedDuration = clip.duration - terminalFadeOutSeconds(clip);
    const first = motionTimeAt(0, timedDuration, 1, motion.playbackRange);
    const last = motionTimeAt(timedDuration, timedDuration, 1, motion.playbackRange);
    const seam = motionTimeAt(left.duration, timedDuration, 1, motion.playbackRange);
    left.githubMotion = { ...motion, playbackRange: { start: first, end: seam },
      variables: { ...motion.variables, terminalFadeOut: 0 } };
    right.githubMotion = { ...motion, playbackRange: { start: seam, end: last },
      variables: { ...motion.variables, terminalFadeIn: 0 } };
  }
  const split = replaceClip(state, id, [left, right]);
  return { ...split, clips: split.clips.map(item => item.transitionIn?.fromId === id
    ? { ...item, transitionIn: { ...item.transitionIn, fromId: newId } } : item) };
}

export function clampClipStart(rawStart: number, fallback = 0): number {
  return Number.isFinite(rawStart) ? Math.max(0, r2(rawStart)) : fallback;
}

function collisionGroup(track: TrackId): string {
  return track === 'camera' || track === 'voiceover' ? 'main_voice' : track;
}

function intervalsOverlap(aStart: number, aDur: number, bStart: number, bDur: number): boolean {
  return Math.min(aStart + aDur, bStart + bDur) - Math.max(aStart, bStart) > 1e-6;
}

export function collidesWithProtected(cand: TimelineClip, protectedClips: TimelineClip[]): boolean {
  const grp = cand.audioEffect ? 'sound-effect' : collisionGroup(cand.track);
  return protectedClips.some(
    (p) => (p.audioEffect ? 'sound-effect' : collisionGroup(p.track)) === grp && intervalsOverlap(cand.start, cand.duration, p.start, p.duration),
  );
}

/** 判断片段是否为未经过人工修改的 AI 自动排入片段（支持无 origin 字段的旧草稿保守兼容） */
export function isReplaceableAiClip(clip: TimelineClip, currentPlan: EditingPlan | null): boolean {
  if (clip.locked || clip.disabled || clip.origin === 'manual') return false;
  if (clip.origin === 'ai') return true;

  // 旧草稿无 origin 字段：仅当能用 currentPlan.clips 可靠辨认为原样 AI 片段时才允许替换
  if (!currentPlan || currentPlan.status !== 'applied') return false;
  if (clip.screenRecordingId) return false;
  const orig = currentPlan.clips.find((p) => p.id === clip.id);
  if (!orig) return false;

  return (
    orig.track === clip.track &&
    orig.lane === clip.lane &&
    Math.abs(orig.start - clip.start) < 1e-6 &&
    Math.abs(orig.duration - clip.duration) < 1e-6 &&
    orig.label === clip.label &&
    (orig.sourceStart ?? 0) === (clip.sourceStart ?? 0) &&
    (orig.screenRecordingId ?? undefined) === (clip.screenRecordingId ?? undefined) &&
    (orig.subtitleText ?? undefined) === (clip.subtitleText ?? undefined) &&
    (orig.subtitleEmphasis ?? '') === (clip.subtitleEmphasis ?? '') &&
    JSON.stringify(orig.packagingData ?? null) === JSON.stringify(clip.packagingData ?? null) &&
    JSON.stringify(orig.githubMotion ?? null) === JSON.stringify(clip.githubMotion ?? null) &&
    JSON.stringify(orig.imageMotion ?? null) === JSON.stringify(clip.imageMotion ?? null) &&
    JSON.stringify(orig.pictureInPicture ?? null) === JSON.stringify(clip.pictureInPicture ?? null)
  );
}

export function applyIncomingPlan(
  state: ProjectState,
  plan: EditingPlan,
  extraMessages: ChatMessage[] = [],
): ProjectState {
  // 空/无有效片段绝不改写已有时间轴
  if (!plan || plan.clips.length === 0) {
    return extraMessages.length ? { ...state, messages: [...state.messages, ...extraMessages] } : state;
  }

  const protectedClips = state.clips.filter((c) => !isReplaceableAiClip(c, state.plan));
  const acceptedClips: TimelineClip[] = [];
  const skippedClips: TimelineClip[] = [];

  for (const rawCand of plan.clips) {
    let cand = rawCand;
    if ((cand.track === 'camera' || cand.track === 'voiceover') && !cand.assetId) {
      const a =
        state.assets.find((x) => x.role === cand.track && x.sourceKind !== 'microphone' && x.sourceKind !== 'avatar') ??
        state.assets.find((x) => x.role === cand.track && x.sourceKind !== 'avatar');
      if (a) cand = { ...cand, assetId: a.id };
    }
    if (collidesWithProtected(cand, protectedClips)) {
      skippedClips.push(cand);
    } else {
      acceptedClips.push({ ...cand, origin: 'ai', planId: plan.id });
    }
  }

  const nextClips = [...protectedClips, ...acceptedClips];
  const acceptedById = new Map(acceptedClips.map((c) => [c.id, c]));

  const segments = plan.segments
    .filter((seg) => acceptedById.has(seg.clipId))
    .map((seg) => {
      const c = acceptedById.get(seg.clipId)!;
      return { ...seg, start: c.start, duration: c.duration };
    });

  const missingScreens = plan.missingScreens
    .filter((g) => acceptedById.has(g.id))
    .map((g) => acceptedById.get(g.id)!);

  const baseWarnings = (plan.validationWarnings ?? []).filter((w) => !w.startsWith('已保留人工调整：'));
  if (skippedClips.length > 0) {
    const sample = skippedClips.slice(0, 3).map((c) => c.label).join('、');
    baseWarnings.push(
      `已保留人工调整：跳过 ${skippedClips.length} 个与受保护片段冲突的 AI 候选（${sample}${skippedClips.length > 3 ? ' 等' : ''}）。`,
    );
  }

  return {
    ...state,
    preApplyClips: state.clips,
    clips: nextClips,
    plan: {
      ...plan,
      status: 'applied',
      segments,
      missingScreens,
      validationWarnings: baseWarnings,
      skippedCount: skippedClips.length,
      clips: plan.clips.map((c) => acceptedById.get(c.id) ?? c),
    },
    messages: extraMessages.length ? [...state.messages, ...extraMessages] : state.messages,
  };
}

export function submitPrompt(state: ProjectState, prompt: string): ProjectState {
  const plan = generateLocalDemoPlan(prompt, state.assets);
  const appliedState = applyIncomingPlan(state, plan);
  const skipped = appliedState.plan?.skippedCount ?? 0;
  const skipHint = skipped > 0 ? `（已保留人工调整，跳过 ${skipped} 个冲突候选）` : '';
  const msgs: ChatMessage[] = [
    { id: uid('m'), role: 'user', text: prompt },
    { id: uid('m'), role: 'agent', text: `【本地演示】${plan.summary} 已自动应用到时间轴${skipHint}。` },
  ];
  return { ...appliedState, messages: [...appliedState.messages, ...msgs] };
}

export function applyPlan(state: ProjectState): ProjectState {
  if (!state.plan || state.plan.status === 'applied' || state.plan.clips.length === 0) return state;
  return applyIncomingPlan(state, state.plan);
}

export function undoApply(state: ProjectState): ProjectState {
  if (!state.plan || state.plan.status !== 'applied' || !state.preApplyClips) return state;
  return {
    ...state,
    clips: state.preApplyClips,
    preApplyClips: null,
    plan: { ...state.plan, status: 'pending' },
  };
}

export function updateClip(state: ProjectState, id: string, patch: Partial<TimelineClip>): ProjectState {
  let changed = false;
  const clips = state.clips.map((c) => {
    if (c.id !== id || (c.locked && ('start' in patch || 'duration' in patch || 'lane' in patch))) return c;
    changed = true;
    const nextStart = patch.start !== undefined ? clampClipStart(patch.start, c.start) : c.start;
    const nextDuration = patch.duration !== undefined ? clampClipDuration(c, patch.duration, state.assets) : c.duration;
    return {
      ...c,
      ...patch,
      start: nextStart,
      duration: nextDuration,
      sourceStart: c.sourceStart,
      ...(patch.lane !== undefined ? { lane: normalizeTimelineLane(patch.lane) } : {}),
      ...(patch.audioVolume !== undefined && canChangeClipSpeed(c) ? { audioVolume: clipAudioVolume({ ...c, audioVolume: patch.audioVolume }) } : {}),
      ...(patch.colorGrade !== undefined && canColorGrade(c) ? { colorGrade: normalizeColorGrade(patch.colorGrade) } : {}),
      ...(patch.mediaScale !== undefined && canScaleClip(c) ? { mediaScale: normalizeMediaScale(patch.mediaScale) } : {}),
      origin: 'manual' as const,
    };
  });
  return changed ? { ...state, clips, preApplyClips: null } : state;
}

function pipClipLabel(state: ProjectState, data: PictureInPictureClipData): string {
  const rec = (state.screenRecordings ?? []).find((r) => r.id === data.screenRecordingId);
  const recName = rec?.name?.trim();
  const preset = resolvePipPreset(data.preset);
  if (preset === 'corner-shrink') {
    return recName ? `画中画 · ${recName}` : '出镜缩到角落';
  }
  const meta = getPipPresetMeta(preset);
  return recName ? `${meta.shortName} · ${recName}` : meta.name;
}

export function insertPipMotion(
  state: ProjectState,
  data: PictureInPictureClipData,
  at: number,
  duration: number,
  id: string = uid('pip'),
): ProjectState {
  const safeDuration = Number.isFinite(duration) ? Math.max(MIN_CLIP_DURATION, r2(duration)) : 5;
  const clip: TimelineClip = {
    id,
    track: 'pip',
    start: clampClipStart(at),
    duration: safeDuration,
    label: pipClipLabel(state, data),
    pictureInPicture: { ...data },
    origin: 'manual',
  };
  return insertVisualOverlay(state, clip);
}

export function updatePipMotion(
  state: ProjectState,
  id: string,
  data: PictureInPictureClipData,
  duration?: number,
): ProjectState {
  let changed = false;
  const clips = state.clips.map((c) => {
    if (c.id !== id || !c.pictureInPicture) return c;
    changed = true;
    const nextDuration =
      duration !== undefined && Number.isFinite(duration)
        ? Math.max(MIN_CLIP_DURATION, r2(duration))
        : c.duration;
    return {
      ...c,
      duration: nextDuration,
      label: pipClipLabel(state, data),
      pictureInPicture: { ...data },
      origin: 'manual' as const,
    };
  });
  return changed ? { ...state, clips, preApplyClips: null } : state;
}

export function updateCardData(state: ProjectState, id: string, patch: Partial<PackagingCardData>): ProjectState {
  let changed = false;
  const clips = state.clips.map((c) => {
    if (c.id !== id || !c.packagingData) return c;
    changed = true;
    return { ...c, packagingData: { ...c.packagingData, ...patch }, origin: 'manual' as const };
  });
  return changed ? { ...state, clips, preApplyClips: null } : state;
}

export function insertPreset(state: ProjectState, type: PresetCardType, at: number): ProjectState {
  const p = presetByType(type);
  const clip: TimelineClip = {
    id: uid('pkg'),
    track: 'packaging',
    start: clampClipStart(at),
    duration: p.defaultDuration,
    label: p.name,
    packagingData: { ...p.data },
    origin: 'manual',
  };
  return insertVisualOverlay(state, clip);
}

export function insertTitleClip(state: ProjectState, id: string, titleStyle: TitleStyle, at: number, duration: number): ProjectState {
  const start = clampClipStart(at);
  const actualDuration = Math.max(MIN_CLIP_DURATION, duration);
  const clip: TimelineClip = {
    id, track: 'packaging', start, duration: actualDuration,
    label: titleStyle.text.trim() || '标题', titleStyle, origin: 'manual',
  };
  return insertVisualOverlay(state, clip);
}

export function deleteClip(state: ProjectState, id: string): ProjectState {
  return deleteClips(state, [id]);
}

export function duplicateTimelineClips(state: ProjectState, sources: readonly TimelineClip[], positions: TimelinePositions): ProjectState {
  const copiedIds = new Map(sources.filter(clip => positions.has(clip.id)).map(clip => [clip.id, uid('copy')]));
  const copies = sources.flatMap(clip => {
    const id = copiedIds.get(clip.id);
    const position = positions.get(clip.id);
    if (!id || !position) return [];
    const fromId = clip.transitionIn && copiedIds.get(clip.transitionIn.fromId);
    return [{
      ...structuredClone(clip),
      id,
      start: roundSourceTime(Math.max(0, position.start)),
      lane: normalizeTimelineLane(position.lane),
      locked: false,
      origin: 'manual' as const,
      planId: undefined,
      transitionIn: clip.transitionIn && fromId ? { ...clip.transitionIn, fromId } : undefined,
    }];
  });
  return copies.length ? { ...state, clips: [...state.clips, ...copies], preApplyClips: null } : state;
}

export function deleteClips(state: ProjectState, ids: string[]): ProjectState {
  if (!ids.length) return state;
  const selected = new Set(ids);
  const next = state.clips.filter(clip => clip.locked || !selected.has(clip.id));
  if (next.length === state.clips.length) return state;
  return { ...state, clips: next, preApplyClips: null };
}

export function setTimelineClipFlag(state: ProjectState, ids: readonly string[], flag: 'locked' | 'disabled', value: boolean): ProjectState {
  const selected = new Set(ids);
  let changed = false;
  const clips = state.clips.map(clip => {
    if (!selected.has(clip.id) || Boolean(clip[flag]) === value) return clip;
    changed = true;
    return { ...clip, [flag]: value };
  });
  return changed ? { ...state, clips, preApplyClips: null } : state;
}

export function activeClip(clips: TimelineClip[], track: TimelineClip['track'], t: number): TimelineClip | undefined {
  return clips.find((c) => !c.disabled && c.track === track && !c.titleStyle && t >= c.start && t < c.start + c.duration);
}

export function upsertAsset(state: ProjectState, asset: MediaAsset): ProjectState {
  const rest = state.assets.filter((a) => a.id !== asset.id && (a.role !== asset.role || a.sourceKind === 'microphone' || a.sourceKind === 'avatar' || a.sourceKind === 'timeline-import'));
  return { ...state, assets: [...rest, asset] };
}

export function insertGithubPreset(
  state: ProjectState,
  data: GithubMotionClipData,
  at: number,
  id: string = uid('gh'),
): ProjectState {
  const clip: TimelineClip = {
    id,
    track: 'packaging',
    start: clampClipStart(at),
    duration: data.templateId === 'shot-tilted-page' && state.aspectRatio === '16:9'
      ? 4 : templateDef(data.templateId).duration,
    label: clipLabel(data.templateId, data.variables),
    githubMotion: data,
    origin: 'manual',
  };
  return insertVisualOverlay(state, clip);
}

export interface GithubMotionPatch {
  styleId?: GithubStyleId;
  exportMode?: GithubExportMode;
  variables?: Record<string, string | number>;
  /** 要删除的变量（例如恢复风格色） */
  removeVariables?: string[];
}

export function updateGithubMotion(state: ProjectState, id: string, patch: GithubMotionPatch): ProjectState {
  let changed = false;
  const clips = state.clips.map((c) => {
    if (c.id !== id || !c.githubMotion) return c;
    changed = true;
    const vars = { ...c.githubMotion.variables, ...(patch.variables ?? {}) };
    for (const k of patch.removeVariables ?? []) delete vars[k];
    const gm: GithubMotionClipData = {
      ...c.githubMotion,
      styleId: patch.styleId ?? c.githubMotion.styleId,
      exportMode: patch.exportMode ?? c.githubMotion.exportMode,
      variables: vars,
    };
    return { ...c, githubMotion: gm, label: clipLabel(gm.templateId, vars), origin: 'manual' as const };
  });
  return changed ? { ...state, clips, preApplyClips: null } : state;
}

function imageMotionClipLabel(data: ImageMotionClipData): string {
  const base = data.displayName.trim() || '单图多焦点';
  return `图片动效 · ${base}`;
}

export function insertImageMotion(
  state: ProjectState,
  data: ImageMotionClipData,
  at: number,
  id: string = uid('img'),
): ProjectState {
  const clip: TimelineClip = {
    id,
    track: 'packaging',
    start: clampClipStart(at),
    duration: computeImageMotionDuration(data.focusPoints),
    label: imageMotionClipLabel(data),
    imageMotion: {
      ...data,
      focusPoints: data.focusPoints.map((pt) => ({ ...pt })),
    },
    origin: 'manual',
  };
  return insertVisualOverlay(state, clip);
}

export function updateImageMotion(
  state: ProjectState,
  id: string,
  data: ImageMotionClipData,
): ProjectState {
  let changed = false;
  const clips = state.clips.map((c) => {
    if (c.id !== id || !c.imageMotion) return c;
    changed = true;
    return {
      ...c,
      label: imageMotionClipLabel(data),
      imageMotion: {
        ...data,
        focusPoints: data.focusPoints.map((pt) => ({ ...pt })),
      },
      origin: 'manual' as const,
    };
  });
  return changed ? { ...state, clips, preApplyClips: null } : state;
}

export function insertMicrophoneClip(
  state: ProjectState,
  asset: MediaAsset,
  targetId: string | null,
  startAt: number,
  selectedDuration?: number,
): { state: ProjectState; clip: TimelineClip } | { error: string } {
  const target = targetId ? state.clips.find((c) => c.id === targetId) : undefined;
  if (targetId && !target) return {error:'录音已保存，原片段已不存在，请选择新的插入位置。'};
  const replacement = target?.track === 'voiceover' ? target : undefined;
  const start = clampClipStart(target?.start ?? startAt);
  const limit = target?.duration ?? selectedDuration ?? asset.duration;
  const duration = Math.floor(Math.min(asset.duration, limit) * 100) / 100;
  if (!Number.isFinite(duration) || duration < 0.5) return {error:'录音时长不足 0.5 秒。'};
  const clip: TimelineClip = {
    ...replacement, id: replacement?.id ?? uid('voice'), track:'voiceover', start, duration,
    label: asset.name, assetId: asset.id, sourceStart:0, origin:'manual',
  };
  if (collidesWithProtected(clip, state.clips.filter((c) => c.id !== replacement?.id))) {
    return {error:'录音已保存。该时段与出镜原声或其他旁白重叠，请换个位置后插入。'};
  }
  return {
    clip,
    state: {
      ...state,
      assets: [...state.assets.filter((a) => a.id !== asset.id), asset],
      clips: replacement ? state.clips.map((c) => c.id === replacement.id ? clip : c) : [...state.clips, clip],
      preApplyClips:null,
    },
  };
}
