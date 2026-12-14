import type { ScreenRecording, WebRecordingStep } from '../types';
import { isValidScreenRecording } from './screenRecording';

export interface AvatarChoice { id: string; name: string; defaultVoiceId?: string }
export interface VoiceChoice { id: string; name: string }
export interface AvatarJobInput {
  avatarId: string;
  voiceId: string;
  script: string;
  aspectRatio: '16:9' | '9:16';
  requestId: string;
}
interface VideoProgress { videoId: string; status: string; duration?: number; error?: string }

async function json<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok || body === null) throw new Error(body?.error || '素材服务暂时不可用。');
  return body as T;
}

export async function loadAvatarChoices(signal: AbortSignal) {
  const [looks, voices] = await Promise.all([
    fetch('/api/heygen/looks',{signal}).then(json<{data:Record<string,unknown>[]}>),
    fetch('/api/heygen/voices',{signal}).then(json<{data:Record<string,unknown>[]}>),
  ]);
  const avatarChoices: AvatarChoice[] = (Array.isArray(looks.data)?looks.data:[]).flatMap((look) =>
    typeof look.id === 'string' ? [{
      id:look.id, name:typeof look.name === 'string'?look.name:look.id,
      defaultVoiceId:typeof look.default_voice_id === 'string'?look.default_voice_id:undefined,
    }] : [],
  );
  const voiceChoices: VoiceChoice[] = (Array.isArray(voices.data)?voices.data:[]).flatMap((voice) =>
    typeof voice.voice_id === 'string' ? [{id:voice.voice_id,name:typeof voice.name === 'string'?voice.name:voice.voice_id}] : [],
  );
  return {avatarChoices,voiceChoices};
}

export async function submitAvatarJob(input: AvatarJobInput, signal: AbortSignal): Promise<string> {
  const created = await fetch('/api/heygen/videos',{
    method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal,
  }).then(json<VideoProgress>);
  if (!created.videoId) throw new Error('HeyGen 未返回任务编号。');
  return created.videoId;
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve,reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const cancel = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort',cancel); resolve(); },ms);
    signal.addEventListener('abort',cancel,{once:true});
  });
}

export async function waitForAvatarVideo(videoId: string, signal: AbortSignal): Promise<{file:File;duration?:number}> {
  const route = '/api/heygen/videos/'+encodeURIComponent(videoId);
  const deadline = Date.now()+5*60*1000;
  while (Date.now()<deadline) {
    signal.throwIfAborted();
    const result = await fetch(route,{signal}).then(json<VideoProgress>);
    switch(result.status) {
      case 'failed':
      case 'canceled':
      case 'cancelled':
        throw new Error(result.error || 'HeyGen 未能生成该段数字人视频。');
      case 'completed': {
        const response = await fetch(route+'/file',{signal});
        if (!response.ok) throw new Error((await response.json().catch(()=>null))?.error || '数字人视频下载失败，请重试。');
        const blob = await response.blob();
        if (!blob.size) throw new Error('数字人视频为空。');
        return {file:new File([blob],'数字人-'+videoId+'.mp4',{type:'video/mp4'}),duration:result.duration};
      }
    }
    await delay(2500,signal);
  }
  throw new Error('HeyGen 仍在生成，可以稍后继续获取这条任务。');
}

export async function recordAgentPage(input:{url:string;steps:WebRecordingStep[];durationSec:number;aspectRatio:'16:9'|'9:16'}, signal:AbortSignal):Promise<ScreenRecording> {
  const result = await fetch('/api/agent-page-recording',{
    method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal,
  }).then(json<unknown>);
  if (!isValidScreenRecording(result)) throw new Error('录屏返回的素材信息无效。');
  return result;
}
