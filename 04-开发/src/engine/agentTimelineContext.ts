import type { ProjectState, TimelineClip } from '../types';
import { TRACKS } from '../types';
import type { HeygenBatch } from './heygenBatch';

export function wantsManualHeygen(text:string): boolean {
  return /我(?:就)?自己.{0,12}(?:生成|去录|去做)|(?:我|咱们)(?:来|手动).{0,5}(?:生成)|(?:不用|不要|先别|别|停止|取消|撤下|关掉).{0,12}(?:heygen|数字人|生成清单|自动生成)/i.test(text);
}
export function asksToRefreshHeygen(text:string): boolean {
  return /(?:重做|重出|重新|刷新|更新).{0,12}(?:生成清单|数字人清单|heygen\s*清单)|按.{0,10}(?:最新版|最新稿|新版).{0,10}(?:生成|更新|重做).{0,8}清单/i.test(text);
}
export function changesHeygenScript(text:string):boolean {
  return /(?:帮我|可以|再|先).{0,4}(?:润色|改稿|精简)|(?:新增|加上|加一段|删掉|删一段|去掉|替换|改成|润色|调整|重新(?:写|给|做|排)|更新|改一下|控制在|压到|缩到|延长|缩短).{0,45}(?:文案|文稿|稿子|口播|话术|旁白|出镜|收尾|段|版本|数字人|秒|清单)|(?:文案|文稿|口播|话术|旁白|开头|中间|结尾|收尾).{0,24}(?:新增|改成|改一下|不变|删掉|加一段|精简|重写|调整)|(?:最终版|最新版|新版).{0,10}(?:文案|文稿|口播|旁白)|(?:^|\n)\s*(?:【[^】]{0,34}秒[^】]{0,20}】|(?:出镜稿|旁白稿|口播稿)\s*[：:])/m.test(text);
}

export function heygenDraftSignature(state:ProjectState,aspect:string,camera:string,voiceover:string):string {
  const main=state.clips.filter(c=>c.track==='camera'||c.track==='voiceover').map(c=>[c.id,c.track,c.start,c.duration,c.assetId,c.speechText]);
  const text=JSON.stringify([aspect,camera,voiceover,main]);
  let hash=2166136261;
  for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619);
  return (hash>>>0).toString(36)+':'+text.length;
}

export function reconcileHeygenDraft(state:ProjectState,signature:string,latestText=''):HeygenBatch|undefined {
  const batch=state.heygenBatch;
  if(!batch || (batch.status!=='ready'&&batch.status!=='stale'))return batch;
  const marker=batch.preparedReplyId
    ? state.messages.findIndex(item=>item.id===batch.preparedReplyId)
    : state.messages.map(item=>item.role==='agent' && item.text.startsWith('生成清单已准备好')).lastIndexOf(true);
  const followups=marker>=0 ? state.messages.slice(marker+1).filter(item=>item.role==='user').map(item=>item.text) : [];
  const updates=[...followups,latestText].filter(Boolean);
  if(updates.some(wantsManualHeygen))return {...batch,status:'cancelled',note:'已改为自己生成。'};
  if(batch.status==='ready' && ((batch.sourceSignature&&batch.sourceSignature!==signature)||updates.some(changesHeygenScript))){
    return {...batch,status:'stale',note:'文稿、时长或时间轴已调整，旧清单已过期。'};
  }
  return batch;
}

const batchStatus:Record<HeygenBatch['status'],string>={
  ready:'待确认',stale:'过期，禁止用旧稿提交',cancelled:'已撤下，用户自行生成',
  running:'生成中',done:'已回填',failed:'部分任务失败',
};
function r2(n:number){return Math.round(n*100)/100;}
function clean(text:string|undefined,limit:number){return (text??'').replace(/\s+/g,' ').trim().slice(0,limit);}
function trackName(clip:TimelineClip){return TRACKS.find(track=>track.id===clip.track)?.label??clip.track;}

export function readAgentTimeline(state:ProjectState,playhead:number,selectedId:string|null,batch?:HeygenBatch):string {
  const clips=state.clips.filter(c=>Number.isFinite(c.start)&&Number.isFinite(c.duration));
  const selected=clips.find(clip=>clip.id===selectedId);
  const near=clips.filter(clip=>clip.start<=playhead&&playhead<clip.start+clip.duration);
  const chronological=[...clips].sort((a,b)=>a.start-b.start);
  const limited=[...new Set([...(selected?[selected]:[]),...near,...chronological])].slice(0,24);
  const media=new Map(state.assets.map(asset=>[asset.id,asset.relinkStatus]));
  const recordings=new Set(state.screenRecordings?.map(recording=>recording.id)??[]);
  const tracks=limited.map(clip=>{
    const item=clean(clip.githubMotion?.templateName||clip.label,80);
    const script=clean(clip.speechText||clip.subtitleText,110);
    const status=clip.assetId ? (media.get(clip.assetId)==='ready'?'已关联素材':'素材待关联') :
      clip.track==='camera'||clip.track==='voiceover'?'待补素材':
      clip.track==='screen_gap'?(clip.screenRecordingId&&recordings.has(clip.screenRecordingId)?'已回填录屏':'待补录屏'):undefined;
    return {轨道:trackName(clip),起:r2(clip.start),止:r2(clip.start+clip.duration),内容:item,台词或字幕:script||undefined,
      状态:status,选中:clip===selected||undefined,手工编辑:clip.origin==='manual'||undefined};
  });
  const pending=batch?{状态:batchStatus[batch.status],段数:batch.parts.length,已回填:batch.completed,
    分段:batch.status==='ready'||batch.status==='stale'?batch.parts.slice(0,12).map(part=>({
      类型:part.kind==='avatar'?'数字人':'独立旁白',起:part.start,止:r2(part.start+part.duration),文稿:clean(part.script,145),
    })):undefined}:undefined;
  const wholeFilm = state.wholeFilmPlan ? {
    状态: state.wholeFilmPlan.completed ? '整片已完成' : '存在待解决项或未完全覆盖',
    覆盖: r2(state.wholeFilmPlan.coverage.start) + '–' + r2(state.wholeFilmPlan.coverage.end) + ' / ' + r2(state.wholeFilmPlan.coverage.totalDuration) + ' 秒',
    到片尾: state.wholeFilmPlan.coverage.reachedTail,
    主题段: state.wholeFilmPlan.themes.slice(0, 10).map(t => ({
      标题: t.title, 起: r2(t.start), 止: r2(t.end), 主画面: t.mainVisual, 风格: t.styleId, 布局: t.layout,
    })),
    待解决对齐数: state.wholeFilmPlan.alignment.unresolved.length,
    缺素材数: state.wholeFilmPlan.missingMaterials.length,
    参考摘要: state.wholeFilmPlan.referenceSummary?.notes.slice(0, 6).map(n => r2(n.start) + '–' + r2(n.end) + ' ' + clean(n.style, 70)),
  } : undefined;
  const snapshot={游标秒:r2(playhead),实际片段数:clips.length,当前展示片段数:tracks.length,项目已导入:{
    出镜:state.assets.filter(asset=>asset.role==='camera'&&asset.relinkStatus==='ready').length,
    旁白:state.assets.filter(asset=>asset.role==='voiceover'&&asset.relinkStatus==='ready').length,
    录屏:recordings.size,
  },清单:pending,整片方案:wholeFilm,轨道片段:tracks};
  while(tracks.length>0 && JSON.stringify(snapshot).length>7600)tracks.pop();
  snapshot.当前展示片段数=tracks.length;
  return JSON.stringify(snapshot);
}
