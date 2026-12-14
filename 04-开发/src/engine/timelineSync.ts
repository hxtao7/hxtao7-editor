import type { MediaAsset, ProjectState, ScreenRecording, TimelineClip } from '../types';
import { parseProjectJson, projectMediaUrl } from './projectStorage';
import { insertVisualOverlay } from './timelineEditing';
import { deleteClips, updateClip } from './projectState';
import { readVideoTransition, transitionRanges } from './videoTransitions';
import { isValidScreenRecording } from './screenRecording';

const tracks = new Set(['subtitle', 'packaging', 'pip']);
const maxChanges = 300;

function videoEdit(clip: TimelineClip) {
  return clip.track === 'camera' || (clip.track === 'screen_gap' && Boolean(clip.screenRecordingId));
}

function withoutTransition(clip: TimelineClip) {
  const { transitionIn: _, ...rest } = clip;
  return JSON.stringify(rest);
}

function isVisibilityEdit(before: TimelineClip, after: TimelineClip) {
  const { disabled: previous, ...oldClip } = before;
  const { disabled: next, ...newClip } = after;
  return typeof next === 'boolean' && Boolean(previous) !== next &&
    JSON.stringify(oldClip) === JSON.stringify(newClip);
}

function isScreenSourceEdit(before: TimelineClip, after: TimelineClip) {
  const { screenRecordingId: oldId, duration: _oldDuration, label: _oldLabel, disabled: _oldDisabled, ...oldClip } = before;
  const { screenRecordingId: id, duration: _duration, label: _label, disabled, ...newClip } = after;
  return before.track === 'screen_gap' && after.track === 'screen_gap' && Boolean(oldId && id && id !== oldId) &&
    (disabled === undefined || typeof disabled === 'boolean') && JSON.stringify(oldClip) === JSON.stringify(newClip);
}

function isCameraSourceEdit(before: TimelineClip, after: TimelineClip) {
  const { assetId: oldId, label: _oldLabel, ...oldClip } = before;
  const { assetId: id, label: _label, ...newClip } = after;
  return before.track === 'camera' && after.track === 'camera' && Boolean(oldId && id && id !== oldId) &&
    JSON.stringify(oldClip) === JSON.stringify(newClip);
}

export interface TimelineChange {
  before: string | null;
  clip: TimelineClip;
}

export interface TimelineBatch {
  id: string;
  projectId: string;
  changes: TimelineChange[];
  recordings?: ScreenRecording[];
  soundEffects?: MediaAsset[];
  cameraSources?: MediaAsset[];
  removeSubtitles?: string[];
}

export function readTimelineBatch(input: unknown): TimelineBatch {
  const batch = input as TimelineBatch;
  if (!batch || typeof batch.id !== 'string' || !/^[\w-]{1,80}$/.test(batch.id) ||
      typeof batch.projectId !== 'string' || !Array.isArray(batch.changes) ||
      !batch.changes.length || batch.changes.length > maxChanges) throw new Error('后台编辑格式无效。');
  if (batch.recordings !== undefined && (!Array.isArray(batch.recordings) || batch.recordings.length > maxChanges ||
      batch.recordings.some(recording => !isValidScreenRecording(recording)))) {
    throw new Error('后台录屏素材格式无效。');
  }
  const soundEffects = batch.soundEffects;
  if (soundEffects !== undefined && (!Array.isArray(soundEffects) || soundEffects.length > maxChanges ||
      soundEffects.some(asset => !asset || !/^sfx-[\w-]{1,70}$/.test(asset.id) ||
        !/^rec_[a-f0-9]{16}$/.test(asset.localMediaId ?? '') || typeof asset.name !== 'string' ||
        asset.role !== 'voiceover' || asset.sourceKind !== 'sound-effect' || asset.mimeType !== 'audio/wav' ||
        !Number.isFinite(asset.duration) || asset.duration < .5 ||
        !Number.isFinite(asset.fileSize) || asset.fileSize <= 44))) {
    throw new Error('后台音效素材格式无效。');
  }
  const cameraSources = batch.cameraSources;
  if (cameraSources !== undefined && (!Array.isArray(cameraSources) || cameraSources.length > maxChanges ||
      cameraSources.some(asset => !asset || !/^replacement-[\w-]{1,65}$/.test(asset.id) ||
        !/^rec_[a-f0-9]{16}$/.test(asset.localMediaId ?? '') || typeof asset.name !== 'string' ||
        asset.role !== 'camera' || asset.mimeType !== 'video/mp4' ||
        !Number.isFinite(asset.duration) || asset.duration < .5 || !Number.isFinite(asset.fileSize) || asset.fileSize <= 0))) {
    throw new Error('后台替换视频素材格式无效。');
  }
  const ids = new Set<string>();
  const changes = batch.changes.map(change => {
    const clip = change?.clip;
    const previous = change?.before && typeof change.before === 'string'
      ? JSON.parse(change.before) as TimelineClip | null : null;
    const soundEffectEdit = clip?.track === 'voiceover' && clip.audioEffect === true &&
      (change.before === null || previous?.audioEffect === true) && soundEffects?.some(asset => asset.id === clip.assetId);
    if (!clip || typeof clip.id !== 'string' || !/^[\w-]{1,100}$/.test(clip.id) ||
        ids.has(clip.id) || (!tracks.has(clip.track) && !videoEdit(clip) && !soundEffectEdit) || !Number.isFinite(clip.start) ||
        clip.start < 0 || !Number.isFinite(clip.duration) || clip.duration < .5 ||
        typeof clip.label !== 'string' || (change.before !== null && typeof change.before !== 'string')) {
      throw new Error('后台编辑仅接受时间有效的字幕、标题、动效、音效和视频转场。');
    }
    if (clip.audioEffect && !soundEffectEdit) throw new Error('后台音效必须关联本地音效素材。');
    if (videoEdit(clip)) {
      const validTransition = clip.transitionIn === undefined
        ? readVideoTransition(previous?.transitionIn)
        : readVideoTransition(clip.transitionIn);
      if (!previous || (!isVisibilityEdit(previous, clip) && !isScreenSourceEdit(previous, clip) &&
          !(cameraSources?.some(asset => asset.id === clip.assetId) && isCameraSourceEdit(previous, clip)) &&
          (!validTransition || withoutTransition(previous) !== withoutTransition(clip)))) {
        throw new Error('后台只可修改现有视频的转场或启用状态。');
      }
    }
    ids.add(clip.id);
    return { before: change.before, clip };
  });
  if (batch.removeSubtitles !== undefined && (!Array.isArray(batch.removeSubtitles) ||
      batch.removeSubtitles.length > maxChanges || batch.removeSubtitles.some(before => {
        if (typeof before !== 'string') return true;
        const clip = JSON.parse(before) as TimelineClip | null;
        if (!clip || clip.track !== 'subtitle' || typeof clip.id !== 'string' || ids.has(clip.id)) return true;
        ids.add(clip.id);
        return false;
      }))) {
    throw new Error('后台字幕删除格式无效。');
  }
  return { id: batch.id, projectId: batch.projectId, changes, recordings: batch.recordings, soundEffects, cameraSources, removeSubtitles: batch.removeSubtitles };
}

export function applyTimelineBatch(state: ProjectState, batch: TimelineBatch): ProjectState {
  if (state.projectId !== batch.projectId) throw new Error('当前项目已经切换。');
  const byId = new Map(state.clips.map(clip => [clip.id, clip]));
  const deleteIds = (batch.removeSubtitles ?? []).map(before => {
    const { id } = JSON.parse(before) as TimelineClip;
    const current = byId.get(id);
    if (!current || current.locked || current.track !== 'subtitle' || JSON.stringify(current) !== before) {
      throw new Error('字幕已修改或锁定，请读取最新时间轴后再提交。');
    }
    return id;
  });
  for (const { before, clip } of batch.changes) {
    const existing = byId.get(clip.id);
    if ((existing ? JSON.stringify(existing) : null) !== before || (existing && existing.track !== clip.track)) {
      throw new Error('片段「' + clip.label + '」已变动，请读取最新时间轴后再提交。');
    }
  }

  const sanitized = parseProjectJson(JSON.stringify({
    app: 'video-editing-workbench',
    project: { assets: [], timelineLayerOrder: 2, clips: batch.changes.map(change => change.clip) },
  })).clips;
  const savedRecordings = state.screenRecordings ?? [];
  const recordings = batch.recordings?.filter(recording => !savedRecordings.some(existing => existing.id === recording.id));
  let next = recordings?.length ? { ...state, screenRecordings: [...savedRecordings, ...recordings] } : state;
  for (const clip of sanitized) {
    const original = byId.get(clip.id);
    const effectEdit = clip.track === 'voiceover' && clip.audioEffect;
    const cameraReplacement = original && isCameraSourceEdit(original, clip);
    if (effectEdit || cameraReplacement) {
      const source = (effectEdit ? batch.soundEffects : batch.cameraSources)?.find(asset => asset.id === clip.assetId);
      const from = clip.sourceStart ?? 0;
      if (original?.locked || !source || !Number.isFinite(from) || from < 0 ||
        from + clip.duration * (clip.playbackRate ?? 1) > source.duration + .015) {
        throw new Error('片段已锁定、素材未关联或素材时长不足。');
      }
      const existing = next.assets.find(asset => asset.id === source.id);
      if (existing && (existing.role !== source.role || existing.sourceKind !== source.sourceKind ||
        existing.localMediaId !== source.localMediaId)) {
        throw new Error('替换素材标识已被占用。');
      }
      const url = projectMediaUrl(source.localMediaId!);
      const updated = { ...clip, origin: 'manual' as const };
      next = { ...next,
        assets: existing ? next.assets : [...next.assets, { ...source, objectUrl: url, relinkStatus: 'ready' }],
        clips: original ? next.clips.map(item => item.id === clip.id ? updated : item) : [...next.clips, updated],
        preApplyClips: null,
      };
      continue;
    }
    if (videoEdit(clip)) {
      if (original && isScreenSourceEdit(original, clip)) {
        const recording = next.screenRecordings?.find(item => item.id === clip.screenRecordingId);
        if (original.locked || !recording || (clip.sourceStart ?? 0) + clip.duration * (clip.playbackRate ?? 1) > recording.duration + .05) {
          throw new Error('录屏片段已锁定，或新素材未关联或时长不足。');
        }
        next = { ...next, clips: next.clips.map(item => item.id === clip.id ? { ...item,
          screenRecordingId: clip.screenRecordingId, label: clip.label, duration: clip.duration, disabled: clip.disabled,
        } : item), preApplyClips: null };
        continue;
      }
      if (original && typeof clip.disabled === 'boolean' && Boolean(original.disabled) !== clip.disabled) {
        next = updateClip(next, clip.id, { disabled: clip.disabled });
        continue;
      }
      const clips = next.clips.map(item => item.id === clip.id ? { ...item, transitionIn: clip.transitionIn } : item);
      if (clip.transitionIn && !transitionRanges(clips).some(range => range.to.id === clip.id)) {
        throw new Error('转场对应的两个视频已经不再相接。');
      }
      next = updateClip(next, clip.id, { transitionIn: clip.transitionIn });
      continue;
    }
    if ((clip.track === 'subtitle' && typeof clip.subtitleText !== 'string') ||
        (clip.track === 'pip' && !clip.pictureInPicture) ||
        (clip.track === 'packaging' && !clip.titleStyle && !clip.packagingData && !clip.referenceMotion && !clip.githubMotion && !clip.imageMotion)) {
      throw new Error('片段「' + clip.label + '」缺少有效的模板或文案。');
    }
    if (!byId.has(clip.id)) {
      next = insertVisualOverlay(next, { ...clip, origin: 'manual' });
      continue;
    }
    const patch = {
      subtitleColor: undefined, subtitleEmphasis: undefined, overlayTransforms: undefined, titleStyle: undefined,
      githubMotion: undefined, packagingData: undefined, referenceMotion: undefined, imageMotion: undefined,
      pictureInPicture: undefined, ...clip,
    };
    next = updateClip(next, clip.id, patch);
  }
  return deleteClips(next, deleteIds);
}
