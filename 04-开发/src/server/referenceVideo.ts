import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { promises as fs } from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';

export interface ReferenceFrames {
  duration: number;
  frames: {time:number; dataUrl:string; grid?:{columns:number;count:number}}[];
}
interface Options { tempDir:string; ffmpegPath:string; ytdlpPath?:string; projectSource?:boolean; perSecond?:boolean }

const maxBytes=80*1024*1024;

function publicIpv4(ip:string):boolean {
  if(isIP(ip)!==4)return false;
  const [a,b,c]=ip.split('.').map(Number);
  return a>0&&a<224&&a!==10&&a!==127&&!(a===100&&b>=64&&b<=127)&&
    !(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&
    !(a===192&&(b===168||b===0||b===88))&&
    !(a===198&&(b===18||b===19||(b===51&&c===100)))&&!(a===203&&b===0&&c===113);
}

async function verifyPublic(url:URL,signal:AbortSignal):Promise<void> {
  if(url.protocol!=='https:'||url.username||url.password||url.port||isIP(url.hostname.replace(/^\[|\]$/g,''))||
     !url.hostname.includes('.')||/\.(?:local|internal|localhost|test|invalid|home|lan|onion)$/i.test(url.hostname)){
    throw new Error('参考视频需要可公开访问的 HTTPS 链接。');
  }
  const addresses=await lookup(url.hostname,{all:true,family:4});
  if(addresses.length&&addresses.every(({address})=>publicIpv4(address)))return;
  if(addresses.length&&addresses.every(({address})=>/^198\.(18|19)\./.test(address))){
    const reply=await fetch('https://dns.google/resolve?'+new URLSearchParams({name:url.hostname,type:'A'}),{
      signal:AbortSignal.any([signal,AbortSignal.timeout(5000)]),redirect:'error',
    });
    const body=await reply.json();
    const ips=Array.isArray(body.Answer)?body.Answer.filter((r:{type?:number})=>r.type===1):[];
    if(reply.ok&&body.Status===0&&ips.length&&ips.every((r:{data:string})=>publicIpv4(r.data)))return;
  }
  throw new Error('参考链接未通过公网地址验证。');
}

function exec(file:string,args:string[],workdir:string,signal:AbortSignal,timeout:number,probe=false):Promise<string> {
  return new Promise((resolve,reject)=>{
    const child=spawn(file,args,{windowsHide:true,signal,timeout,cwd:workdir,env:{...process.env,TEMP:workdir,TMP:workdir},stdio:['ignore','ignore','pipe']});
    let stderr='';
    child.stderr.setEncoding('utf8').on('data',(text:string)=>{if(stderr.length<16000)stderr+=text;});
    child.once('error',reject);
    child.once('close',(code,term)=>{if(signal.aborted||term||(!probe&&code!==0))reject(new Error('参考视频读取失败或超时。'));else resolve(stderr);});
  });
}

function publicPlatform(url:URL):URL|null {
  const host=url.hostname.toLowerCase();
  if(host==='www.douyin.com'||host==='douyin.com'){
    const id=url.pathname.match(/^\/video\/(\d+)\/?$/)?.[1]??url.searchParams.get('modal_id');
    return id&&/^\d{10,24}$/.test(id)?new URL('https://www.douyin.com/video/'+id):null;
  }
  if(host==='v.douyin.com'&&/^\/[\w-]+\/?$/.test(url.pathname))return new URL(url.origin+url.pathname);
  if(host==='www.bilibili.com'&&/^\/video\/(?:BV[a-z\d]+|av\d+)\/?$/i.test(url.pathname))return new URL(url.origin+url.pathname);
  if(host==='b23.tv'&&/^\/[\w-]+\/?$/.test(url.pathname))return new URL(url.origin+url.pathname);
  if((host==='www.youtube.com'||host==='youtube.com')&&url.pathname==='/watch'){
    const id=url.searchParams.get('v');return id&&/^[\w-]{11}$/.test(id)?new URL('https://www.youtube.com/watch?v='+id):null;
  }
  if(host==='youtu.be'&&/^\/[\w-]{11}\/?$/.test(url.pathname))return new URL(url.origin+url.pathname);
  return null;
}

async function downloadDirect(initial:URL,file:string,signal:AbortSignal) {
  let current=initial;
  for(let hop=0;hop<3;hop++){
    await verifyPublic(current,signal);
    const response=await fetch(current,{redirect:'manual',signal});
    if(response.status>=300&&response.status<400){
      const location=response.headers.get('location');await response.body?.cancel();
      if(!location)break;
      current=new URL(location,current);continue;
    }
    const mime=response.headers.get('content-type')??'';
    if(!response.ok||!response.body||! /^(video\/|application\/octet-stream)/i.test(mime)){
      await response.body?.cancel();throw new Error('链接没有返回可读取的视频。');
    }
    if(Number(response.headers.get('content-length'))>maxBytes){
      await response.body.cancel();throw new Error('参考视频超过 80 MB。');
    }
    const stream=response.body.getReader();
    const output=await fs.open(file,'wx');
    let bytes=0;
    try{
      while(true){
        const part=await stream.read();
        if(part.done)break;
        bytes+=part.value.byteLength;
        if(bytes>maxBytes)throw new Error('参考视频超过 80 MB。');
        await output.writeFile(part.value);
      }
    }finally{await stream.cancel().catch(()=>{});await output.close();}
    if(!bytes)throw new Error('参考视频为空。');
    return;
  }
  throw new Error('参考视频链接跳转过多。');
}

async function sampleFrames(source:string,work:string,options:Options,signal:AbortSignal):Promise<ReferenceFrames>{
    const probe=await exec(options.ffmpegPath,['-hide_banner','-nostdin','-protocol_whitelist','file,pipe','-i',source],work,signal,8000,true);
    const durationParts=/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(probe);
    const duration=durationParts?Number(durationParts[1])*3600+Number(durationParts[2])*60+Number(durationParts[3]):0;
    if(!duration||!/Video:/.test(probe))throw new Error('无法读取参考视频画面。');
    if (options.perSecond) {
      if (duration>600) throw new Error('逐秒参考剪辑一次支持 10 分钟以内的成片。');
      const columns=3;
      const perSheet=9;
      const count=Math.ceil(duration);
      const output=path.join(work,'second-%03d.jpg');
      await exec(options.ffmpegPath,['-hide_banner','-loglevel','error','-nostdin','-protocol_whitelist','file,pipe','-i',source,
        '-an','-vf','fps=1:start_time=0:round=up,scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2,setsar=1,tile=3x3:nb_frames=9:margin=2:padding=2',
        '-frames:v',String(Math.ceil(count/perSheet)),'-q:v','4','-y',output],work,signal,duration>120?70000:25000);
      const files=(await fs.readdir(work)).filter(name=>/^second-\d{3}\.jpg$/i.test(name)).sort();
      if (files.length!==Math.ceil(count/perSheet)) throw new Error('参考视频未能完整逐秒抽帧。');
      const frames=await Promise.all(files.map(async (name,index)=>({
        time:index*perSheet,grid:{columns,count:Math.min(perSheet,count-index*perSheet)},
        dataUrl:'data:image/jpeg;base64,'+(await fs.readFile(path.join(work,name))).toString('base64'),
      })));
      return {duration,frames};
    }
    const positions=options.projectSource?[.10,.50,.88]:[.025,.10,.23,.43,.65,.86,.96];
    const timestamps=positions.map(t=>Math.min(duration-.04,t*duration)).filter(t=>t>=0);
    const frames:ReferenceFrames['frames']=[];
    for(const time of timestamps){
      const image=path.join(work,'frame-'+frames.length+'.jpg');
      try {
        await exec(options.ffmpegPath,['-hide_banner','-loglevel','error','-nostdin','-ss',time.toFixed(3),'-protocol_whitelist','file,pipe','-i',source,
          '-frames:v','1','-an','-vf',"scale='min(640,iw)':-2",'-q:v','4','-y',image],work,signal,8500);
        const data=await fs.readFile(image);
        if(data.length&&data.length<250000)frames.push({time:Number(time.toFixed(2)),dataUrl:'data:image/jpeg;base64,'+data.toString('base64')});
      } catch { signal.throwIfAborted(); }
    }
    if(frames.length<2)throw new Error('未能取得足够的参考画面。');
    return {duration,frames};
}

export async function extractSavedReferenceFrames(id:string,options:Options&{mediaDir:string},signal:AbortSignal):Promise<ReferenceFrames>{
 if(!/^rec_[a-f0-9]{16}$/.test(id))throw new Error('参考视频文件标识无效。');
 let source='';
 for(const ext of ['.mp4','.webm','.mov','.m4v','.mkv','.ogv']){
  const candidate=path.join(options.mediaDir,id+ext);
  const info=await fs.stat(candidate).catch(()=>null);
  if(info?.isFile()){
   if(info.size>(options.projectSource?1024*1024*1024:maxBytes))throw new Error(options.projectSource?'项目视频超过 1 GB。':'参考视频超过 80 MB。');
   source=candidate;break;
  }
 }
 if(!source)throw new Error('本地参考视频不存在，请重新选择文件。');
 await fs.mkdir(options.tempDir,{recursive:true});
 const work=await fs.mkdtemp(path.join(options.tempDir,'ref-local-'));
 try{return await sampleFrames(source,work,options,signal);}
 finally{await fs.rm(work,{recursive:true,force:true}).catch(()=>{});}
}

export async function extractReferenceFrames(raw:string,options:Options,signal:AbortSignal):Promise<ReferenceFrames>{
  const url=new URL(raw);
  await verifyPublic(url,signal);
  await fs.mkdir(options.tempDir,{recursive:true});
  const work=await fs.mkdtemp(path.join(options.tempDir,'ref-'));
  try {
    const direct=/\.(mp4|webm|mov|m4v)$/i.test(url.pathname);
    let source=path.join(work,'source'+path.extname(url.pathname));
    if(direct) await downloadDirect(url,source,signal);
    else {
      const platform=publicPlatform(url);
      if(!platform||!options.ytdlpPath)throw new Error('请提供公开视频链接，或可直接访问的 MP4 / WebM 视频地址。');
      try{
        await exec(options.ytdlpPath,['--ignore-config','--no-cache-dir','--no-cookies','--no-playlist',
          '--no-progress','--socket-timeout','10','--retries','0','--fragment-retries','0','--max-filesize','80M',
          '-f','b[height<=720]/b','-o',path.join(work,'source.%(ext)s'),'--',platform.href],work,signal,55000);
      }catch{throw new Error('当前链接没有提供可读取的视频画面。可以把参考成片直接拖进右侧对话框，再说要怎么剪。');}
      const downloaded=(await fs.readdir(work)).find(n=>/^source\.(mp4|webm|mov|m4v|mkv)$/i.test(n));
      if(!downloaded)throw new Error('平台没有返回可读取的视频文件。');
      source=path.join(work,downloaded);
    }
    return await sampleFrames(source,work,options,signal);
  }finally {
    await fs.rm(work,{recursive:true,force:true}).catch(()=>{});
  }
}
