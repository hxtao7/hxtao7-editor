import type { MediaAsset, ProjectState, ScreenRecording, TimelineClip } from '../types';
import { readMediaFile } from './media';
import { cacheProjectMedia, projectMediaUrl } from './projectStorage';
import { backfillScreenGap, upsertScreenRecording } from './screenRecording';

export async function prepareAgentAvatar(file:File, upstreamDuration:number|undefined, signal:AbortSignal):Promise<MediaAsset> {
  const localMediaId=await cacheProjectMedia(file,signal);
  const media=await readMediaFile(file,'camera');
  if(media.objectUrl)URL.revokeObjectURL(media.objectUrl);
  signal.throwIfAborted();
  const duration=upstreamDuration&&upstreamDuration>0?upstreamDuration:media.duration;
  if(duration<0.5)throw new Error('数字人视频时长无效。');
  return {...media,localMediaId,objectUrl:projectMediaUrl(localMediaId),duration,sourceKind:'avatar'};
}

function unchangedTarget(state:ProjectState,target:TimelineClip) {
  const clip=state.clips.find(c=>c.id===target.id);
  if(!clip||clip.start!==target.start||clip.duration!==target.duration||
      clip.assetId!==target.assetId||clip.screenRecordingId!==target.screenRecordingId) {
    throw new Error('原时间轴片段已修改或删除，请重新选择。');
  }
  return clip;
}

export function placeAgentAvatar(state:ProjectState,target:TimelineClip,asset:MediaAsset):ProjectState {
  const clip=unchangedTarget(state,target);
  if((clip.track!=='camera'&&clip.track!=='voiceover')||clip.assetId)throw new Error('该段已有关联素材。');
  const label='数字人 · '+clip.label.replace(/（试排占位）$/,'');
  const duration=Math.floor(Math.min(clip.duration,asset.duration)*100)/100;
  const updated:TimelineClip={...clip,label,track:'camera',assetId:asset.id,sourceStart:0,duration,origin:'manual'};
  return {
    ...state,
    assets:[...state.assets,{...asset,name:label}],
    clips:state.clips.map(c=>c.id===clip.id?updated:c),
    preApplyClips:null,
    plan:state.plan?{
      ...state.plan,
      clips:state.plan.clips.map(c=>c.id===clip.id?updated:c),
      segments:state.plan.segments.map(s=>s.clipId===clip.id?{...s,duration,kind:'camera'}:s),
    }:null,
  };
}

export function placeAgentRecording(state:ProjectState,target:TimelineClip,recording:ScreenRecording):ProjectState {
  const clip=unchangedTarget(state,target);
  if(clip.track!=='screen_gap'||clip.screenRecordingId)throw new Error('此处录屏已回填。');
  const named={...recording,name:clip.label.replace(/^缺录屏\s*·\s*/,'')+' · Agent 录屏'};
  const result=backfillScreenGap(upsertScreenRecording(state,named),clip.id,recording.id);
  if(!result.ok)throw new Error(result.error);
  return result.state;
}
