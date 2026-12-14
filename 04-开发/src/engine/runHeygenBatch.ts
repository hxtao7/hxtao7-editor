import type { MediaAsset, ProjectState, TimelineClip } from '../types';
import { cacheProjectMedia, projectMediaUrl } from './projectStorage';
import { readMediaFile } from './media';
import { submitAvatarJob, waitForAvatarVideo } from './agentMediaClient';
import type { HeygenBatch, HeygenPart } from './heygenBatch';

const isSpeech = (clip:TimelineClip) => clip.track==='camera'||clip.track==='voiceover';
const intersects = (a:{start:number;duration:number},b:{start:number;duration:number}) =>
  a.start<b.start+b.duration-0.009 && b.start<a.start+a.duration-0.009;

export function stageHeygenParts(state:ProjectState,batch:HeygenBatch) {
  const slotIds=batch.parts.map((part,index)=>{
    const track=part.kind==='avatar'?'camera':'voiceover';
    const candidates=state.clips.filter(clip=>isSpeech(clip)&&intersects(clip,part));
    const slot=candidates.length===1&&candidates[0].track===track&&!candidates[0].assetId&&candidates[0].origin!=='manual'&&
      Math.abs(candidates[0].start-part.start)<0.02&&Math.abs(candidates[0].duration-part.duration)<0.02?candidates[0]:null;
    if(candidates.length&&!slot)throw Error('第 '+(index+1)+' 段与现有出镜或旁白重叠。请让 Agent 按空余时段重新准备。');
    return slot?.id??crypto.randomUUID();
  });
  const placeholders=batch.parts.map((part,index)=>({
    id:slotIds[index],start:part.start,duration:part.duration,track:part.kind==='avatar'?'camera':'voiceover',
    label:(part.kind==='avatar'?'待生成数字人':'待生成旁白')+' · 第 '+(index+1)+' 段',
    speechText:part.script,origin:'manual',
  } satisfies TimelineClip));
  const reserved=new Set(slotIds);
  return {...state,clips:[...state.clips.filter(clip=>!reserved.has(clip.id)),...placeholders],preApplyClips:null};
}

export function placeHeygenPart(state:ProjectState,slot:TimelineClip,asset:MediaAsset,batchSlots:string[]) {
  const current=state.clips.find(clip=>clip.id===slot.id);
  if(!current||current.assetId||current.start!==slot.start||current.duration!==slot.duration||current.track!==slot.track||
      current.speechText!==slot.speechText)throw Error('该段时间轴已修改，生成文件已留在 G 盘。');
  const measured=Math.floor(asset.duration*100)/100;
  const placed={...current,assetId:asset.id,sourceStart:0,duration:measured,
    label:(asset.role==='camera'?'数字人':'HeyGen 旁白')+' · '+current.label.split(' · ').at(-1)};
  let lastEnd=placed.start+placed.duration;
  const updated=new Map<string,TimelineClip>([[placed.id,placed]]);
  for(const id of batchSlots.slice(batchSlots.indexOf(slot.id)+1)){
    const next=state.clips.find(clip=>clip.id===id);
    if(!next||next.assetId)throw Error('后续时间轴片段已修改，生成文件已留在 G 盘。');
    const start=Math.round(Math.max(next.start,lastEnd)*100)/100;
    const moved={...next,start};
    updated.set(id,moved);
    lastEnd=start+moved.duration;
  }
  const protectedClips=state.clips.filter(clip=>isSpeech(clip)&&!updated.has(clip.id));
  if([...updated.values()].some(clip=>protectedClips.some(other=>intersects(clip,other)))){
    throw Error('实际成片时长与已剪素材冲突，生成文件已留在 G 盘。');
  }
  const clips=state.clips.map(clip=>updated.get(clip.id)??clip);
  return {
    ...state,clips,assets:[...state.assets,asset],preApplyClips:null,
    plan:state.plan?{...state.plan,clips:state.plan.clips.map(clip=>updated.get(clip.id)??clip),
      segments:state.plan.segments.map(segment=>{
        const clip=updated.get(segment.clipId);
        return clip?{...segment,start:clip.start,duration:clip.duration}:segment;
      })}:null,
  };
}

export async function generateHeygenPart(part:HeygenPart,input:{
  avatarId:string;voiceId:string;aspectRatio:'16:9'|'9:16';requestId:string;
},signal:AbortSignal,existingVideoId?:string,onSubmitted?:(id:string)=>Promise<void>):Promise<MediaAsset>{
  let file:File;
  if(part.kind==='avatar'){
    const id=existingVideoId??await submitAvatarJob({...input,script:part.script},signal);
    if(!existingVideoId)await onSubmitted?.(id);
    file=(await waitForAvatarVideo(id,signal)).file;
  }else{
    const response=await fetch('/api/heygen/speech',{method:'POST',headers:{'Content-Type':'application/json'},signal,
      body:JSON.stringify({voiceId:input.voiceId,text:part.script})});
    if(!response.ok)throw Error((await response.json().catch(()=>null))?.error||'HeyGen 旁白生成失败。');
    file=new File([await response.blob()],'HeyGen 旁白 '+input.requestId.slice(0,8)+'.wav',{type:'audio/wav'});
  }
  const media=await readMediaFile(file,part.kind==='avatar'?'camera':'voiceover');
  if(media.objectUrl)URL.revokeObjectURL(media.objectUrl);
  if(!Number.isFinite(media.duration)||media.duration<0.5)throw Error('生成素材太短或无法播放。');
  const localMediaId=await cacheProjectMedia(file,signal);
  return {...media,localMediaId,objectUrl:projectMediaUrl(localMediaId),...(part.kind==='avatar'?{sourceKind:'avatar'}:{})};
}

