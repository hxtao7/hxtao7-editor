import type { IncomingMessage, ServerResponse } from 'node:http';
import { isSameOriginRequest, readBoundedBody, sendJson } from './analysisApi';

const SPEECH_URL='https://api.heygen.com/v3/models/audio/tts';
const MAX_AUDIO=24*1024*1024;

export function createHeygenSpeechMiddleware(getKey:()=>string|undefined, fetchImpl:typeof fetch=fetch) {
  return async (req:IncomingMessage,res:ServerResponse,next:()=>void) => {
    if((req.url??'').split('?')[0] !== '/api/heygen/speech')return next();
    if(!isSameOriginRequest(req))return sendJson(res,403,{error:'仅允许工作台本机访问。'});
    if(req.method!=='POST')return sendJson(res,405,{error:'不支持该操作。'});
    if(!String(req.headers['content-type']).toLowerCase().includes('application/json'))return sendJson(res,415,{error:'预期 JSON 请求。'});
    const key=getKey()?.trim();
    if(!key)return sendJson(res,503,{error:'HeyGen API 尚未配置。'});
    const body=await readBoundedBody(req,24000);
    if(!body.ok)return sendJson(res,body.status,{error:body.error});
    let data:{voiceId?:unknown;text?:unknown}|null;
    try{data=JSON.parse(body.text);}catch{return sendJson(res,400,{error:'旁白请求格式有误。'});}
    const voiceId=data?.voiceId;
    const text=data?.text;
    if(typeof voiceId!=='string'||!/^[a-zA-Z0-9_-]{3,128}$/.test(voiceId)||typeof text!=='string'||!text.trim()||text.length>4800){
      return sendJson(res,400,{error:'请选择 HeyGen 声音，并填写有效的旁白文稿。'});
    }
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),90000);
    const cancel=()=>{ if(!res.writableFinished)controller.abort(); };
    res.once('close',cancel);
    try{
      const speech=await fetchImpl(SPEECH_URL,{
        method:'POST',redirect:'error',signal:controller.signal,
        headers:{'X-Api-Key':key,'Content-Type':'application/json'},
        body:JSON.stringify({voice_id:voiceId,text:text.trim(),model:'heygen-voice-1'}),
      });
      if(!speech.ok){
        return sendJson(res,502,{error:'HeyGen 旁白请求失败（HTTP '+speech.status+'）。'+
          (speech.status===401||speech.status===403?'请检查密钥权限是否包含声音生成。':'')});
      }
      const file=(await speech.json()) as {data?:{audio_url?:unknown}};
      if(typeof file.data?.audio_url!=='string')return sendJson(res,502,{error:'HeyGen 未返回旁白音频。'});
      const url=new URL(file.data.audio_url);
      if(url.protocol!=='https:'||url.username||url.password||url.port||
          !/(^|\.)(heygen\.(ai|com))$/i.test(url.hostname)){
        return sendJson(res,502,{error:'HeyGen 旁白下载地址不受支持。'});
      }
      const forwarded=await fetchImpl(url,{signal:controller.signal,redirect:'error'});
      if(!forwarded.ok||!forwarded.body||Number(forwarded.headers.get('content-length')||0)>MAX_AUDIO){
        await forwarded.body?.cancel().catch(()=>{});
        return sendJson(res,502,{error:'HeyGen 旁白下载失败或文件过大。'});
      }
      const reader=forwarded.body.getReader();
      const chunks:Buffer[]=[];
      let size=0;
      for(;;){
        const chunk=await reader.read();
        if(chunk.done)break;
        size+=chunk.value.byteLength;
        if(size>MAX_AUDIO){await reader.cancel();return sendJson(res,502,{error:'旁白音频超过体积限制。'});}
        chunks.push(Buffer.from(chunk.value));
      }
      const audio=Buffer.concat(chunks);
      if(audio.length<44||audio.toString('ascii',0,4)!=='RIFF'||audio.toString('ascii',8,12)!=='WAVE'){
        return sendJson(res,502,{error:'HeyGen 返回的旁白不是有效的 WAV 音频。'});
      }
      res.writeHead(200,{'Content-Type':'audio/wav','Content-Length':audio.length,'Cache-Control':'no-store'});
      res.end(audio);
    }catch{
      if(!res.destroyed)sendJson(res,controller.signal.aborted?504:502,{error:'未能下载 HeyGen 生成的旁白，请先检查生成状态。'});
    }finally{
      clearTimeout(timer);
      res.removeListener('close',cancel);
    }
  };
}
