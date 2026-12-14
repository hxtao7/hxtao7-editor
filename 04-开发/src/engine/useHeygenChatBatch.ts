import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { loadAvatarChoices, type AvatarChoice, type VoiceChoice } from './agentMediaClient';
import { generateHeygenPart, placeHeygenPart, stageHeygenParts } from './runHeygenBatch';
import { loadProjectFromHistory, saveProjectToHistory } from './projectHistory';
import type { ProjectState } from '../types';
import type { HeygenBatch, HeygenExecution } from './heygenBatch';

export function useHeygenChatBatch(state:ProjectState,stateRef:MutableRefObject<ProjectState>,
  setState:Dispatch<SetStateAction<ProjectState>>,setToast:(message:string)=>void) {
  const [choices,setChoices]=useState<{avatarChoices:AvatarChoice[];voiceChoices:VoiceChoice[]}>({avatarChoices:[],voiceChoices:[]});
  const [avatar,setAvatar]=useState('');
  const [voice,setVoice]=useState('');
  const [choiceError,setChoiceError]=useState('');
  const active=useRef(new Set<string>());
  const readyId=state.heygenBatch?.status==='ready'?state.heygenBatch.id:null;
  const [loadedId,setLoadedId]=useState<string|null>(null);

  useEffect(()=>{
    if(!readyId)return;
    const controller=new AbortController();
    setChoiceError('');
    void loadAvatarChoices(controller.signal).then(value=>{
      if(controller.signal.aborted)return;
      const first=value.avatarChoices[0];
      setChoices(value);
      setAvatar(first?.id??'');
      setVoice(value.voiceChoices.find(item=>item.id===first?.defaultVoiceId)?.id??value.voiceChoices[0]?.id??'');
      setLoadedId(readyId);
    }).catch(error=>{
      if(!controller.signal.aborted)setChoiceError(error instanceof Error?error.message:'读取 HeyGen 形象和声音失败。');
    });
    return ()=>controller.abort();
  },[readyId]);

  function commit(next:ProjectState) {
    stateRef.current=next;
    setState(next);
  }

  function confirm(raw:string,aspectRatio:'16:9'|'9:16'):boolean {
    const current=stateRef.current;
    const batch=current.heygenBatch;
    const projectId=current.projectId;
    if(!batch||!projectId)return false;
    const resumed=batch.status==='running'&&batch.execution;
    if((batch.status!=='ready'&&!resumed)||active.current.has(batch.id)){
      setToast(batch.status==='done'?'这批素材已经回填。':'这批任务已经提交，或部分任务需要核对。');
      return false;
    }
    let staged=current;
    let execution:HeygenExecution;
    if(resumed){
      execution=resumed;
    }else{
      if(loadedId!==batch.id||!avatar||!voice){
        setToast('请等 HeyGen 形象和声音加载后再确认。');
        return false;
      }
      try{staged=stageHeygenParts(current,batch);}catch(error){
        setToast(error instanceof Error?error.message:'当前时间轴无法放入这批素材。');
        return false;
      }
      execution={avatarId:avatar,voiceId:voice,aspectRatio,slots:staged.clips.slice(-batch.parts.length).map(clip=>clip.id),
        jobs:batch.parts.map(()=>({requestId:crypto.randomUUID()}))};
    }
    const {slots,avatarId,voiceId}=execution;
    const running:HeygenBatch={...batch,status:'running',note:undefined,execution};
    const initial:ProjectState={...staged,heygenBatch:running,messages:[...staged.messages,
      {id:crypto.randomUUID(),role:'user',text:raw},
      {id:crypto.randomUUID(),role:'agent',text:resumed?'正在继续等待原 HeyGen 任务。':'已开始提交 HeyGen 任务。数字人和旁白生成完成后会逐段放回时间轴。'},
    ]};
    active.current.add(batch.id);
    commit(initial);

    async function updateOriginal(revise:(snapshot:ProjectState)=>ProjectState) {
      const current=stateRef.current;
      const snapshot=current.projectId===projectId?current:await loadProjectFromHistory(projectId!);
      if(snapshot.heygenBatch?.id!==batch!.id)throw Error('原项目的生成计划已发生变化。');
      const next=revise(snapshot);
      if(stateRef.current.projectId===projectId)commit(next);
      await saveProjectToHistory(next);
    }

    void (async()=>{
      const controller=new AbortController();
      try{
        await saveProjectToHistory(initial);
        for(const [index,part] of batch.parts.entries()){
          if(index<batch.completed)continue;
          const snapshot=stateRef.current.projectId===projectId?stateRef.current:await loadProjectFromHistory(projectId);
          const slot=snapshot.clips.find(clip=>clip.id===slots[index]);
          if(!slot||slot.assetId||slot.speechText!==part.script)throw Error('时间轴已修改，已停止提交其余任务。');
          const job=execution.jobs[index];
          async function rememberJob(info:Partial<typeof job>){
            await updateOriginal(original=>{
              const currentBatch=original.heygenBatch!;
              const currentExecution=currentBatch.execution!;
              const jobs=currentExecution.jobs.map((entry,i)=>i===index?{...entry,...info}:entry);
              return {...original,heygenBatch:{...currentBatch,execution:{...currentExecution,jobs}}};
            });
          }
          if(part.kind==='voiceover'){
            if(job.speechStarted)throw Error('上次旁白请求已提交但音频未回填，请在 HeyGen 核对后再决定是否重新生成。');
            await rememberJob({speechStarted:true});
          }
          const asset=await generateHeygenPart(part,{avatarId,voiceId,aspectRatio:execution.aspectRatio,requestId:job.requestId},
            controller.signal,job.videoId,id=>rememberJob({videoId:id}));
          try{
            await updateOriginal(original=>({...placeHeygenPart(original,slot,asset,slots),
              heygenBatch:{...original.heygenBatch!,completed:index+1}}));
          }catch(error){
            // 保留已生成的文件，即使原片段被编辑或发生时间冲突。
            await updateOriginal(original=>({...original,assets:original.assets.some(item=>item.id===asset.id)?original.assets:[...original.assets,asset]})).catch(()=>{});
            throw error;
          }
        }
        const reply='HeyGen 素材已生成并回填 '+batch.parts.length+' 段。';
        await updateOriginal(original=>({...original,heygenBatch:{...original.heygenBatch!,status:'done',note:undefined,completed:batch.parts.length},
          messages:[...original.messages,{id:crypto.randomUUID(),role:'agent',text:reply}]}));
        if(stateRef.current.projectId===projectId)setToast(reply);
      }catch(error){
        const note=error instanceof Error?error.message:'HeyGen 生成未全部完成。';
        const waiting=note.startsWith('HeyGen 仍在生成');
        await updateOriginal(original=>({...original,heygenBatch:{...original.heygenBatch!,status:waiting?'running':'failed',note},
          messages:[...original.messages,{id:crypto.randomUUID(),role:'agent',text:note}]})).catch(()=>{});
        if(stateRef.current.projectId===projectId)setToast(note);
      }finally{
        active.current.delete(batch.id);
      }
    })();
    return true;
  }

  return {choices,avatar,voice,setAvatar,setVoice,choiceError,loaded:loadedId===readyId,confirm};
}
