export interface HeygenPart {
  kind:'avatar'|'voiceover';
  start:number;
  duration:number;
  script:string;
}

export interface HeygenExecution {
  avatarId:string;
  voiceId:string;
  aspectRatio:'16:9'|'9:16';
  slots:string[];
  jobs:{requestId:string; videoId?:string; speechStarted?:boolean}[];
}

export interface HeygenBatch {
  id:string;
  parts:HeygenPart[];
  status:'ready'|'running'|'done'|'failed'|'stale'|'cancelled';
  preparedReplyId?:string;
  sourceSignature?:string;
  completed:number;
  note?:string;
  execution?:HeygenExecution;
}

export function isHeygenBatchRequest(text:string) {
  return /数字人|heygen/i.test(text) && /开头|片头|首尾|结尾|片尾|中间|旁白/.test(text) && /生成|制作|做|安排|配/.test(text);
}
export function isHeygenBatchConfirmation(text:string) {
  return /^(?:确认(?:生成|开始|执行)?|(?:好的|好)[，,、 ]*确认(?:生成)?|开始生成)[。！! ]*$/.test(text.trim());
}

export function readHeygenParts(value:unknown):HeygenPart[] {
  if(!Array.isArray(value)||value.length<3||value.length>12)return [];
  const parts:HeygenPart[]=[];
  let ending=0;
  for(let i=0;i<value.length;i++){
    const part=value[i] as Partial<HeygenPart>|null;
    const kind=i===0||i===value.length-1?'avatar':'voiceover';
    if(!part||part.kind!==kind||typeof part.start!=='number'||!Number.isFinite(part.start)||part.start<ending-0.01||
      typeof part.duration!=='number'||!(part.duration>=0.5&&part.duration<=180)||part.start+part.duration>1800||
      typeof part.script!=='string'||!part.script.trim()||part.script.length>4800)return [];
    const start=Math.round(part.start*100)/100;
    const duration=Math.round(part.duration*100)/100;
    ending=start+duration;
    parts.push({kind,start,duration,script:part.script.trim()});
  }
  return parts;
}
