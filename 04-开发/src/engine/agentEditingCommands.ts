import type { ProjectState, TimelineClip } from '../types';
import { deleteClips } from './projectState';

export const REMOVE_ALL_RECORDINGS = /^(?:(?:请|帮我)\s*)?(?:把)?(?:当前项目(?:里|的)?|左(?:侧|边)(?:的)?)?(?:所有|全部)?录屏素材(?:都|全部|全)?(?:删掉|删除|清空)[。！! ]*$/;
export const REMOVE_ALL_RECORDINGS_ALT = /^(?:(?:请|帮我)\s*)?(?:删除|清空)(?:当前项目(?:里|的)?|左(?:侧|边)(?:的)?)?(?:所有|全部)录屏素材[。！! ]*$/;
export const REMOVE_SELECTED = /^(?:(?:请|帮我)\s*)?删除(?:当前)?选中(?:的)?片段[。！! ]*$/;
export const RUN_RECORDINGS = /^(?:(?:请|帮我)\s*)?(?:开始录屏|录制已准备的录屏|把(?:缺的|待补的)录屏(?:都)?录好)[。！! ]*$/;
export const OPEN_AVATAR = /^(?:(?:请|帮我)\s*)?(?:准备|开始)?生成数字人[。！! ]*$/;

export function detachProjectRecordings(state: ProjectState, ids?: ReadonlySet<string>) {
  const recordings = state.screenRecordings ?? [];
  const pipRecordings = new Set(state.clips.flatMap(clip=>clip.pictureInPicture ? [clip.pictureInPicture.screenRecordingId] : []));
  const removable = new Set(recordings.filter(item=>(!ids || ids.has(item.id)) && !pipRecordings.has(item.id)).map(item=>item.id));
  if (!removable.size) return {state, removed:0, detached:0, kept:recordings.length};
  let detached = 0;
  const clips = state.clips.map(clip => {
    if (!clip.screenRecordingId || !removable.has(clip.screenRecordingId)) return clip;
    detached++;
    return { ...clip, screenRecordingId: undefined, sourceStart: undefined };
  });
  return { state: {...state,clips,screenRecordings:recordings.filter(item=>!removable.has(item.id)),preApplyClips:null},
    removed:removable.size,detached,kept:recordings.length-removable.size };
}

export function removeSelectedClips(state: ProjectState, ids: string[]) {
  return deleteClips(state, ids.filter(id=>state.clips.some((clip:TimelineClip)=>clip.id===id)));
}
