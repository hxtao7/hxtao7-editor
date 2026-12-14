import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { isSameOriginRequest } from './analysisApi';

interface Options {
  scriptPath: string;
  tempDir: string;
  recordingsDir: string;
  getTools: () => { playwrightPath?: string; chromePath?: string; ffmpegPath?: string };
}

function reply(res: ServerResponse, status: number, data: unknown): void {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readBody(req: IncomingMessage) {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > 32 * 1024) throw new Error('录屏步骤过长。');
    chunks.push(bytes);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

function runWorker(script: string, input: string, dir: string, signal: AbortSignal): Promise<{duration:number}> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, input], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, TEMP: dir, TMP: dir },
    });
    let stdout = '';
    const timer = setTimeout(() => child.kill(), 90000);
    const cancel = () => child.kill();
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
    child.stdout.setEncoding('utf8').on('data', (value: string) => {
      stdout += value;
      if (stdout.length > 16384) child.kill();
    });
    child.once('error', reject);
    child.once('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      if (code !== 0 || signal.aborted) { reject(new Error('无法录制指定网页或完成某个操作步骤。')); return; }
      try {
        const result = JSON.parse(stdout.trim().split('\n').at(-1) ?? '');
        if (!Number.isFinite(result.duration) || result.duration <= 0) throw new Error('invalid duration');
        resolve({ duration: result.duration });
      } catch {
        reject(new Error('录屏未生成有效文件。'));
      }
    });
  });
}

async function fitRecording(
  ffmpeg: string,
  input: string,
  output: string,
  targetDuration: number,
  measuredDuration: number,
  signal: AbortSignal,
): Promise<void> {
  const call = (args: string[], allowFailure = false): Promise<string> => new Promise((resolve,reject) => {
    const child=spawn(ffmpeg, ['-nostdin',...args], {windowsHide:true,stdio:['ignore','ignore','pipe'],signal});
    let stderr='';
    const timer=setTimeout(()=>child.kill(),40000);
    child.stderr.setEncoding('utf8').on('data',(line: string)=>{
      if(stderr.length<16000)stderr+=line;
    });
    child.once('error',reject);
    child.once('close',(code,terminated)=>{
      clearTimeout(timer);
      if(signal.aborted||terminated||(!allowFailure&&code!==0)){reject(new Error('无法适配录屏时长。'));return;}
      resolve(stderr);
    });
  });
  const probe=await call(['-hide_banner','-i',input],true);
  const matched=/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(probe);
  const length=matched ? Number(matched[1])*3600+Number(matched[2])*60+Number(matched[3]) : measuredDuration;
  const speedFactor=Math.min(1,Math.max(.05,(targetDuration*.82)/length));
  const filter=`setpts=${speedFactor.toFixed(5)}*PTS,tpad=stop_mode=clone:stop_duration=${targetDuration},fps=25`;
  await call(['-hide_banner','-loglevel','error','-y','-i',input,'-an','-vf',filter,'-t',String(targetDuration),
    '-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart',output]);
}

export function createAgentPageRecordingMiddleware(options: Options) {
  let busy = false;
  return async (req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> => {
    if ((req.url ?? '').split('?')[0] !== '/api/agent-page-recording') { next(); return; }
    if (!isSameOriginRequest(req)) { reply(res, 403, {error:'仅允许本机工作台调用。'}); return; }
    if (req.method !== 'POST') { reply(res, 405, {error:'录制仅接受 POST。'}); return; }
    if (busy) { reply(res, 409, {error:'已有网页录屏正在处理。'}); return; }
    const { playwrightPath, chromePath, ffmpegPath } = options.getTools();
    if (!playwrightPath || !chromePath || !ffmpegPath) { reply(res,503,{error:'缺少本机录屏运行环境配置。'}); return; }
    let body: Record<string, unknown>;
    try {
      body = await readBody(req);
      const url = typeof body?.url === 'string' ? new URL(body.url) : null;
      if (!url || url.protocol !== 'https:' || url.username || url.password ||
          !Array.isArray(body.steps) || body.steps.length > 12 ||
          typeof body.durationSec !== 'number' || body.durationSec < 1 || body.durationSec > 60) {
        throw new Error('invalid input');
      }
    } catch { reply(res,400,{error:'请输入公网 HTTPS 页面及有效录屏步骤，时长应为 1 至 60 秒。'}); return; }
    if (busy) { reply(res,409,{error:'已有网页录屏正在处理。'}); return; }
    busy = true;
    const controller = new AbortController();
    const cancel = () => { if (!res.writableFinished) controller.abort(); };
    res.once('close', cancel);
    let dir: string | undefined;
    try {
      await fs.mkdir(options.tempDir,{recursive:true});
      dir = await fs.mkdtemp(path.join(options.tempDir,'agent-page-'));
      const outputPath = path.join(dir,'capture.webm');
      const manifest = path.join(dir,'job.json');
      const portrait = body.aspectRatio === '9:16';
      await fs.writeFile(manifest,JSON.stringify({ playwrightPath, chromePath, outputPath,
        url:body.url, steps:body.steps, durationSec:body.durationSec,
        width:portrait?720:1280, height:portrait?1280:720,
      }));
      const result = await runWorker(options.scriptPath,manifest,dir,controller.signal);
      const duration = body.durationSec as number;
      const fittedPath = path.join(dir,'fit.mp4');
      await fitRecording(ffmpegPath,outputPath,fittedPath,duration,result.duration,controller.signal);
      const file = await fs.stat(fittedPath);
      if (!file.isFile() || !file.size || controller.signal.aborted) throw new Error('录屏没有有效画面。');
      const id = 'rec_' + randomBytes(8).toString('hex');
      const fileName = id + '.mp4';
      await fs.mkdir(options.recordingsDir,{recursive:true});
      await fs.rename(fittedPath,path.join(options.recordingsDir,fileName));
      reply(res,201,{id,fileName,name:'Agent 网页录屏',mimeType:'video/mp4',fileSize:file.size,duration,createdAt:new Date().toISOString()});
    } catch (error) {
      reply(res,502,{error:error instanceof Error && error.message.startsWith('无法录制') ? error.message : '网页录制失败，请检查页面和列出的步骤。'});
    } finally {
      res.removeListener('close', cancel);
      if (dir) await fs.rm(dir,{recursive:true,force:true}).catch(() => {});
      busy = false;
    }
  };
}
