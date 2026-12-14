import { useEffect, useRef, useState } from 'react';
import type { ScreenRecording, TimelineClip } from '../types';
import { fmtTime } from '../engine/media';
import { loadAvatarChoices, recordAgentPage, submitAvatarJob, waitForAvatarVideo, type AvatarChoice, type VoiceChoice } from '../engine/agentMediaClient';

interface Props {
  projectKey: string;
  clips: TimelineClip[];
  aspectRatio: '16:9' | '9:16';
  onClose: () => void;
  onAvatar: (target: TimelineClip, file: File, duration: number | undefined, signal: AbortSignal) => Promise<void>;
  onRecording: (target: TimelineClip, recording: ScreenRecording) => void;
}

const requestStorageKey = (project: string, clip: string) => 'workbench-heygen-' + project + ':' + clip;

function stepLabel(step: NonNullable<NonNullable<TimelineClip['gapInfo']>['webSteps']>[number]) {
  if (step.action === 'click') return '点击「'+step.name+'」';
  if (step.action === 'scroll') return (step.pixels < 0 ? '向上' : '向下')+'滚动 '+Math.abs(step.pixels)+' 像素';
  return '停留 '+(step.ms/1000)+' 秒';
}

export function AgentMediaDialog({projectKey, clips, aspectRatio, onClose, onAvatar, onRecording}:Props) {
  const [avatarId,setAvatarId] = useState('');
  const [voiceId,setVoiceId] = useState('');
  const [choices,setChoices] = useState<{avatarChoices:AvatarChoice[];voiceChoices:VoiceChoice[]}>({avatarChoices:[],voiceChoices:[]});
  const [error,setError] = useState('');
  const [accountError,setAccountError] = useState('');
  const [notice,setNotice] = useState('');
  const [busy,setBusy] = useState(false);
  const [scriptEdits,setScriptEdits] = useState<Record<string,string>>({});
  const [urlEdits,setUrlEdits] = useState<Record<string,string>>({});
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef<AbortController | null>(null);
  const avatarTasks = clips.filter((c)=>(c.track==='camera'||c.track==='voiceover') && !c.assetId && Boolean(c.speechText?.trim()));
  const webTasks = clips.filter((c)=>c.track==='screen_gap' && !c.screenRecordingId && Boolean(c.gapInfo));
  const scriptFor = (clip:TimelineClip) => (scriptEdits[clip.id]??clip.speechText??'').trim();
  const urlFor = (clip:TimelineClip) => (urlEdits[clip.id]??clip.gapInfo?.webUrl??'').trim();
  const webReady = (clip:TimelineClip) => /^https:\/\//i.test(urlFor(clip)) && Boolean(clip.gapInfo?.webSteps?.length);
  const avatarReady = (clip:TimelineClip) => Boolean(avatarId&&voiceId&&scriptFor(clip));

  useEffect(()=>{
    const el=dialog.current;
    if(el&&!el.open) el.showModal();
    const controller=new AbortController();
    void loadAvatarChoices(controller.signal).then(result=>{
      if(controller.signal.aborted)return;
      setChoices(result);
      const first=result.avatarChoices[0];
      setAvatarId(first?.id??'');
      setVoiceId(first?.defaultVoiceId??result.voiceChoices[0]?.id??'');
    }).catch(e=>{if(!controller.signal.aborted)setAccountError(e instanceof Error?e.message:'无法读取 HeyGen 素材列表。');});
    return ()=>{
      controller.abort();
      active.current?.abort();
      if(el?.open)el.close();
    };
  },[]);

  async function makeAvatar(clip:TimelineClip, signal:AbortSignal) {
    const script=scriptFor(clip);
    const signature=JSON.stringify([avatarId,voiceId,script,aspectRatio]);
    const key=requestStorageKey(projectKey,clip.id);
    let pending:{signature:string;requestId:string;videoId?:string}|null=null;
    try { pending=JSON.parse(sessionStorage.getItem(key)??'null'); } catch {}
    if (!pending||pending.signature!==signature) pending={signature,requestId:crypto.randomUUID()};
    sessionStorage.setItem(key,JSON.stringify(pending));
    if (!pending.videoId) {
      pending.videoId=await submitAvatarJob({avatarId,voiceId,script,aspectRatio,requestId:pending.requestId},signal);
      sessionStorage.setItem(key,JSON.stringify(pending));
    }
    const result=await waitForAvatarVideo(pending.videoId,signal);
    await onAvatar(clip,result.file,result.duration,signal);
    sessionStorage.removeItem(key);
  }

  async function run(avatars:TimelineClip[], pages:TimelineClip[]) {
    if(active.current||(!avatars.length&&!pages.length))return;
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);setError('');
    let count=0;
    try {
      for(const clip of pages){
        setNotice('正在后台录屏 · '+clip.label);
        const durationSec=Math.max(1,Math.min(60,clip.duration));
        const result=await recordAgentPage({url:urlFor(clip),steps:clip.gapInfo?.webSteps??[],durationSec,aspectRatio},controller.signal);
        if(controller.signal.aborted)return;
        onRecording(clip,result);
        count++;
      }
      for(const clip of avatars){
        setNotice('等待 HeyGen 生成 · '+clip.label);
        await makeAvatar(clip,controller.signal);
        count++;
      }
      setNotice('已回填 '+count+' 段素材。');
    } catch(e) {
      if(!controller.signal.aborted)setError((count?'已回填 '+count+' 段。':'')+(e instanceof Error?e.message:'自动补素材失败。'));
    } finally {
      if(active.current===controller){active.current=null;setBusy(false);}
    }
  }

  const avatarQueue=avatarTasks.filter(avatarReady);
  const webQueue=webTasks.filter(webReady);
  return <dialog ref={dialog} data-testid="agent-media-dialog" onCancel={e=>{e.preventDefault();if(!busy)onClose();}}
    style={{width:'min(620px, 94vw)',maxHeight:'88vh',overflow:'auto',background:'var(--panel)',color:'var(--text)',border:'1px solid var(--line)',borderRadius:12,padding:16}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12}}>
      <strong>按时间轴补素材</strong>
      <button className="mini-btn" onClick={onClose} disabled={busy}>关闭</button>
    </div>
    {!avatarTasks.length&&!webTasks.length&&<p>当前时间轴没有待补素材。先用文稿和剪辑要求生成方案。</p>}
    {avatarTasks.length>0&&<section>
      <h3>HeyGen 数字人</h3>
      {accountError&&<p role="alert">{accountError}</p>}
      <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
        <label>形象 <select aria-label="形象" value={avatarId} disabled={busy} onChange={e=>{
          const id=e.target.value;setAvatarId(id);
          setVoiceId(choices.avatarChoices.find(c=>c.id===id)?.defaultVoiceId??choices.voiceChoices[0]?.id??'');
        }}><option value="">请选择</option>{choices.avatarChoices.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>声音 <select aria-label="声音" value={voiceId} disabled={busy} onChange={e=>setVoiceId(e.target.value)}>
          <option value="">请选择</option>
          {voiceId&&!choices.voiceChoices.some(c=>c.id===voiceId)&&<option value={voiceId}>形象默认声音</option>}
          {choices.voiceChoices.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>
      </div>
      <p className="seg-note">提交会使用你的 HeyGen 额度。录屏覆盖的段落播放口播声音。</p>
      {avatarTasks.map(clip=><div key={clip.id} className="asset-card" style={{marginTop:8}}>
        <strong>{fmtTime(clip.start)} · {clip.label}</strong>
        <textarea aria-label={'口播稿 '+clip.label} disabled={busy} value={scriptEdits[clip.id]??clip.speechText??''}
          style={{display:'block',width:'100%',margin:'6px 0'}} onChange={e=>setScriptEdits(v=>({...v,[clip.id]:e.target.value}))}/>
        <button className="mini-btn primary" data-testid="run-avatar-material" disabled={busy||!avatarReady(clip)} onClick={()=>void run([clip],[])}>生成并回填</button>
      </div>)}
    </section>}
    {webTasks.length>0&&<section>
      <h3>网页自动录屏</h3>
      {webTasks.map(clip=><div key={clip.id} className="asset-card" style={{marginTop:8}}>
        <strong>{fmtTime(clip.start)} · {clip.label}</strong>
        <p className="seg-note">{clip.gapInfo?.what}</p>
        <input type="url" aria-label={'网页地址 '+clip.label} disabled={busy} value={urlEdits[clip.id]??clip.gapInfo?.webUrl??''}
          placeholder="https://…" style={{display:'block',width:'100%'}} onChange={e=>setUrlEdits(v=>({...v,[clip.id]:e.target.value}))}/>
        {clip.gapInfo?.webSteps?.length ? <ol>{clip.gapInfo.webSteps.map((step,i)=><li key={i}>{stepLabel(step)}</li>)}</ol>
          : <p className="seg-note">分析方案里还没有可执行步骤。补充网址和操作顺序后重新分析，或使用手动录屏。</p>}
        <button className="mini-btn primary" data-testid="run-web-material" disabled={busy||!webReady(clip)} onClick={()=>void run([],[clip])}>录制并回填</button>
      </div>)}
    </section>}
    <div style={{marginTop:14}}>
      <button className="mini-btn primary" data-testid="run-agent-media" disabled={busy||(!avatarQueue.length&&!webQueue.length)}
        onClick={()=>void run(avatarQueue,webQueue)}>执行已准备的 {avatarQueue.length+webQueue.length} 段</button>
      {notice&&<p role="status">{notice}</p>}
      {error&&<p role="alert">{error}</p>}
    </div>
  </dialog>;
}
