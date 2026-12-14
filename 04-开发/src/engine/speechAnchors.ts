import type { MediaAsset, ProjectState, TimelineClip } from '../types';
import { resolveCameraAsset } from './exportClient';
import { resolveVoiceoverAsset } from './voiceoverExport';
import { clipPlaybackRate } from './timelineEditing';

export interface SpeechAnchor {
  speechClipId: string;
  assetId: string;
  sourceTime: number;
  text: string;
}

export interface SpeechToken {
  id: string;
  text: string;
  at: number;
  anchor?: SpeechAnchor;
}

const EPS = 0.001;
const ZERO = 1e-9;

function isSpeechClip(clip: TimelineClip): boolean {
  return clip.track === 'camera' || (clip.track === 'voiceover' && !clip.audioEffect);
}

function resolveSpeechAsset(state: ProjectState, clip: TimelineClip): MediaAsset | undefined {
  if (clip.track === 'camera') return resolveCameraAsset(state.assets, clip);
  if (clip.track === 'voiceover' && !clip.audioEffect) return resolveVoiceoverAsset(state.assets, clip);
  return undefined;
}

function clipMediaStart(clip: TimelineClip): number {
  return typeof clip.sourceStart === 'number' && Number.isFinite(clip.sourceStart) ? clip.sourceStart : 0;
}

function sourceTimeToTimeline(clip: TimelineClip, sourceTime: number): number | undefined {
  if (!Number.isFinite(clip.start) || !Number.isFinite(clip.duration) || clip.duration <= 0 || !Number.isFinite(sourceTime)) {
    return undefined;
  }
  const rate = clipPlaybackRate(clip);
  const mediaStart = clipMediaStart(clip);
  const mediaSpan = clip.duration * rate;
  if (sourceTime < mediaStart - EPS || sourceTime >= mediaStart + mediaSpan - ZERO) return undefined;
  const clamped = Math.max(0, Math.min(mediaSpan, sourceTime - mediaStart));
  return clip.start + clamped / rate;
}

function anchorsEqual(a: SpeechAnchor | undefined, b: SpeechAnchor): boolean {
  return Boolean(
    a &&
      a.speechClipId === b.speechClipId &&
      a.assetId === b.assetId &&
      Math.abs(a.sourceTime - b.sourceTime) <= ZERO &&
      a.text === b.text,
  );
}

export function listSpeechTokens(state: ProjectState): SpeechToken[] {
  const tokens: SpeechToken[] = [];
  const wordRanges: Array<{ start: number; end: number }> = [];

  for (const clip of state.clips) {
    if (clip.disabled || !isSpeechClip(clip) || !Number.isFinite(clip.start) || !Number.isFinite(clip.duration) || clip.duration <= 0) {
      continue;
    }
    const asset = resolveSpeechAsset(state, clip);
    const words = asset?.sourceWords;
    if (!asset || !words?.length) continue;

    let added = false;
    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      const text = typeof word?.text === 'string' ? word.text.trim() : '';
      if (!text || !Number.isFinite(word.start)) continue;
      const at = sourceTimeToTimeline(clip, word.start);
      if (at === undefined) continue;
      added = true;
      tokens.push({
        id: `${clip.id}:${Math.round(word.start * 1000)}:${i}`,
        text,
        at,
        anchor: { speechClipId: clip.id, assetId: asset.id, sourceTime: word.start, text },
      });
    }
    if (added) wordRanges.push({ start: clip.start, end: clip.start + clip.duration });
  }

  for (let i = 0; i < state.clips.length; i++) {
    const clip = state.clips[i];
    if (clip.disabled || clip.track !== 'subtitle' || !Number.isFinite(clip.start) || !Number.isFinite(clip.duration) || clip.duration <= 0) {
      continue;
    }
    const text = (clip.subtitleText ?? clip.label).trim();
    if (!text) continue;
    const mid = clip.start + clip.duration / 2;
    if (wordRanges.some((range) => mid >= range.start - EPS && mid <= range.end + EPS)) continue;
    tokens.push({
      id: `sub:${clip.id}`,
      text,
      at: clip.start,
    });
  }

  tokens.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  return tokens;
}

export function getSpeechAnchorTime(state: ProjectState, anchor: SpeechAnchor): number | undefined {
  if (!anchor.speechClipId || !anchor.assetId || !Number.isFinite(anchor.sourceTime)) return undefined;
  const clip = state.clips.find((item) => item.id === anchor.speechClipId);
  if (!clip || !isSpeechClip(clip)) return undefined;
  const asset = resolveSpeechAsset(state, clip);
  if (!asset || asset.id !== anchor.assetId) return undefined;
  return sourceTimeToTimeline(clip, anchor.sourceTime);
}

export function canAnchorEffect(clip: TimelineClip): boolean {
  if (clip.locked) return false;
  if (clip.track === 'packaging' || clip.track === 'pip') return true;
  if (clip.track === 'voiceover') return Boolean(clip.audioEffect || clip.assetId);
  return false;
}

export function bindSpeechEffects(state: ProjectState, ids: string[], anchor: SpeechAnchor | null): ProjectState {
  if (!ids.length) return state;
  const idSet = new Set(ids);

  if (anchor === null) {
    let changed = false;
    const nextClips = state.clips.map((clip) => {
      if (!idSet.has(clip.id) || clip.locked || !clip.speechAnchor || isSpeechClip(clip)) return clip;
      changed = true;
      const { speechAnchor: _removed, ...rest } = clip;
      return rest;
    });
    return changed ? { ...state, clips: nextClips, preApplyClips: null } : state;
  }

  const onset = getSpeechAnchorTime(state, anchor);
  if (onset === undefined) return state;
  const nextAnchor: SpeechAnchor = {
    speechClipId: anchor.speechClipId,
    assetId: anchor.assetId,
    sourceTime: anchor.sourceTime,
    text: anchor.text,
  };
  const targetStart = Math.max(0, onset);

  let changed = false;
  const nextClips = state.clips.map((clip) => {
    if (!idSet.has(clip.id) || clip.id === nextAnchor.speechClipId || !canAnchorEffect(clip)) return clip;
    const convertAudio = clip.track === 'voiceover' && !clip.audioEffect && Boolean(clip.assetId);
    if (!convertAudio && Math.abs(clip.start - targetStart) <= ZERO && anchorsEqual(clip.speechAnchor, nextAnchor)) {
      return clip;
    }
    changed = true;
    return {
      ...clip,
      start: targetStart,
      speechAnchor: nextAnchor,
      ...(convertAudio ? { audioEffect: true } : {}),
    };
  });

  return changed ? { ...state, clips: nextClips, preApplyClips: null } : state;
}

function resolveSplitAnchor(
  after: ProjectState,
  afterClips: Map<string, TimelineClip>,
  anchor: SpeechAnchor,
  split?: { leftId: string; rightId: string },
): { anchor: SpeechAnchor; onset: number | undefined } {
  if (!split || (anchor.speechClipId !== split.leftId && anchor.speechClipId !== split.rightId)) {
    return { anchor, onset: getSpeechAnchorTime(after, anchor) };
  }
  const leftAnchor: SpeechAnchor = anchor.speechClipId === split.leftId ? anchor : { ...anchor, speechClipId: split.leftId };
  const rightAnchor: SpeechAnchor = anchor.speechClipId === split.rightId ? anchor : { ...anchor, speechClipId: split.rightId };
  const leftOnset = getSpeechAnchorTime(after, leftAnchor);
  const rightOnset = getSpeechAnchorTime(after, rightAnchor);

  if (leftOnset !== undefined && rightOnset !== undefined) {
    const rightClip = afterClips.get(split.rightId);
    const useRight = rightClip ? anchor.sourceTime >= clipMediaStart(rightClip) : false;
    return useRight ? { anchor: rightAnchor, onset: rightOnset } : { anchor: leftAnchor, onset: leftOnset };
  }
  if (rightOnset !== undefined) return { anchor: rightAnchor, onset: rightOnset };
  if (leftOnset !== undefined) return { anchor: leftAnchor, onset: leftOnset };
  return { anchor, onset: undefined };
}

export function reconcileSpeechAnchors(
  before: ProjectState,
  after: ProjectState,
  split?: { leftId: string; rightId: string },
): ProjectState {
  if (!after.clips.some(clip => clip.speechAnchor)) return after;
  const beforeClips = new Map(before.clips.map((clip) => [clip.id, clip]));
  const afterClips = new Map(after.clips.map((clip) => [clip.id, clip]));
  let changed = false;

  const nextClips = after.clips.map((clip) => {
    const anchor = clip.speechAnchor;
    if (!anchor || isSpeechClip(clip) || clip.id === anchor.speechClipId) return clip;
    const priorClip = beforeClips.get(clip.id);
    if (!anchorsEqual(priorClip?.speechAnchor, anchor)) return clip;

    const resolved = resolveSplitAnchor(after, afterClips, anchor, split);
    if (resolved.onset === undefined) return clip;

    const priorOnset = getSpeechAnchorTime(before, anchor);

    let nextStart = clip.start;
    if (priorOnset === undefined) {
      nextStart = Math.max(0, resolved.onset);
    } else if (Math.abs(resolved.onset - priorOnset) > ZERO) {
      const priorOffset = (priorClip ? priorClip.start : clip.start) - priorOnset;
      nextStart = Math.max(0, resolved.onset + priorOffset);
    }

    const startChanged = !clip.locked && Math.abs(nextStart - clip.start) > ZERO;
    const anchorChanged = resolved.anchor.speechClipId !== anchor.speechClipId;
    if (!startChanged && !anchorChanged) return clip;

    changed = true;
    return {
      ...clip,
      ...(startChanged ? { start: nextStart } : {}),
      ...(anchorChanged ? { speechAnchor: resolved.anchor } : {}),
    };
  });

  return changed ? { ...after, clips: nextClips } : after;
}
