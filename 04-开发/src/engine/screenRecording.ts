import { clipPlaybackRate } from './timelineEditing';
import type { ProjectState, ScreenRecording, TimelineClip } from '../types';
import { uid } from './localPlanGenerator';

export const SCREEN_RECORDING_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

export function getScreenRecordingUrl(id: string): string {
  return `/api/recordings/${encodeURIComponent(id)}`;
}

export function isValidScreenRecording(r: unknown): r is ScreenRecording {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
  const o = r as Record<string, unknown>;
  return (
    typeof o.id === 'string' &&
    SCREEN_RECORDING_ID_RE.test(o.id) &&
    typeof o.name === 'string' &&
    typeof o.fileName === 'string' &&
    typeof o.mimeType === 'string' &&
    typeof o.fileSize === 'number' &&
    Number.isFinite(o.fileSize) &&
    o.fileSize >= 0 &&
    typeof o.duration === 'number' &&
    Number.isFinite(o.duration) &&
    o.duration >= 0 &&
    typeof o.createdAt === 'string'
  );
}

export type ScreenGapCoverage =
  | { status: 'empty' }
  | { status: 'missing_ref'; recordingId: string }
  | {
      status: 'short';
      recording: ScreenRecording;
      coveredSeconds: number;
      remainingGapSeconds: number;
      isTrimmed: false;
    }
  | {
      status: 'full';
      recording: ScreenRecording;
      coveredSeconds: number;
      remainingGapSeconds: 0;
      isTrimmed: boolean;
    };

export function evaluateScreenGapCoverage(
  clip: TimelineClip,
  recordings: ScreenRecording[] = [],
): ScreenGapCoverage {
  if (!clip.screenRecordingId) {
    return { status: 'empty' };
  }
  const recording = recordings.find((r) => r.id === clip.screenRecordingId);
  if (!recording) {
    return { status: 'missing_ref', recordingId: clip.screenRecordingId };
  }
  const clipDur = Math.max(0, clip.duration);
  const knownDuration = recording.duration > 0;
  const recDur = Math.max(0, recording.duration - (clip.sourceStart ?? 0)) / clipPlaybackRate(clip);
  if (knownDuration && recDur < clipDur - 0.05) {
    return {
      status: 'short',
      recording,
      coveredSeconds: Math.round(recDur * 100) / 100,
      remainingGapSeconds: Math.round((clipDur - recDur) * 100) / 100,
      isTrimmed: false,
    };
  }
  return {
    status: 'full',
    recording,
    coveredSeconds: clipDur,
    remainingGapSeconds: 0,
    isTrimmed: recDur > clipDur + 0.05,
  };
}

export function upsertScreenRecording(state: ProjectState, recording: ScreenRecording): ProjectState {
  const existing = state.screenRecordings ?? [];
  const rest = existing.filter((r) => r.id !== recording.id);
  return { ...state, screenRecordings: [...rest, recording] };
}

export function backfillScreenGap(
  state: ProjectState,
  gapClipId: string,
  recordingId: string,
): { ok: true; state: ProjectState } | { ok: false; error: string } {
  const targetClip = state.clips.find((c) => c.id === gapClipId);
  if (!targetClip || targetClip.track !== 'screen_gap') {
    return { ok: false, error: '未找到对应的缺口片段，可能已被删除或切换了项目。' };
  }
  const recording = (state.screenRecordings ?? []).find((r) => r.id === recordingId);
  if (!recording) {
    return { ok: false, error: '未找到对应的录屏素材，无法跨项目关联。' };
  }

  const patchClip = (c: TimelineClip): TimelineClip =>
    c.id === gapClipId && c.track === 'screen_gap'
      ? { ...c, screenRecordingId: recording.id, sourceStart: 0, origin: 'manual' }
      : c;

  return {
    ok: true,
    state: {
      ...state,
      preApplyClips: null,
      clips: state.clips.map(patchClip),
      plan: state.plan
        ? {
            ...state.plan,
            clips: state.plan.clips.map(patchClip),
          }
        : null,
    },
  };
}

export function insertScreenRecordingClip(
  state: ProjectState,
  recording: ScreenRecording,
  at: number,
  id: string = uid('scr'),
): ProjectState {
  const duration = recording.duration > 0 ? Math.max(0.5, Math.round(recording.duration * 100) / 100) : 5;
  const clip: TimelineClip = {
    id,
    track: 'screen_gap',
    start: Math.max(0, Math.round(at * 100) / 100),
    duration,
    label: recording.name || '录屏片段',
    screenRecordingId: recording.id,
    sourceStart: 0,
    origin: 'manual',
  };
  return { ...state, clips: [...state.clips, clip], preApplyClips: null };
}
