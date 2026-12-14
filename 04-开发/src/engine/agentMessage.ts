export interface AgentMessageInput {
  camera?: string;
  voiceover?: string;
  script?: string;
  referenceUrl?: string;
  requirements?: string;
  greeting?: boolean;
}

const heading = /(?:^|\n|[；;])[^\S\n]*(?:我的)?(出镜(?:文稿|稿|口播)|旁白(?:文稿|稿)|口播(?:文稿|稿)|文稿|参考(?:视频(?:链接)?|链接|片)|对标(?:视频|链接)?|剪辑要求|要求|指令)[^\S\n]*[：:]/g;
const urlPattern = /https:\/\/[^\s<>，。；！？）】\])]+/i;
export function asksToReviewReference(text:string, hasVideo=false) {
  const review = /逐秒|按秒|抽帧|镜头拆解|(?:看|分析|拆解).{0,26}(?:视频风格|链接.{0,10}风格|参考视频|参考片|成片)/.test(text) ||
    (hasVideo && /看|分析|拆解|读一下|总结/.test(text));
  return review && !/(?:帮我|给我|开始|直接|照着|按照|按这个).{0,28}(?:剪辑|剪好|剪一|剪成|套用|加上|做特效)|按.{0,20}(?:帮我剪|去剪)|照着.{0,16}剪|套用模板/.test(text);
}
const requirementsStart = /^(?:请|帮我|我想|想要|能不能|剪成|剪个|做成|做个|时长|配上|按.+(?:剪|粗排)|横版|竖版|换成|把.+(?:换|改|删)|保留|突出)/;
const greetingOnly = /^(?:你好|您好|哈喽|嗨|在吗|hello|hi|hey)[\s!！?？.。,:，：]*$/i;

export function parseAgentMessage(raw:string, hasTranscript:boolean, inferScript = true):AgentMessageInput {
  const text=raw.trim().replace(/\r\n/g,'\n');
  if(!text)return {};
  if(greetingOnly.test(text))return {greeting:true};
  const out:AgentMessageInput={};
  const headings=[...text.matchAll(heading)];
  const written: string[]=[];
  function pickLink(value:string) {
    return value.match(urlPattern)?.[0].replace(/[.,;!?]+$/,'');
  }
  function maybePlain(value:string) {
    const detected=pickLink(value);
    const url=detected && (!/录屏|录制|录下|打开/.test(value) || /参考|对标/.test(value)) ? detected : undefined;
    const plain=url?value.replace(url,'').trim():value.trim();
    if(url&&!out.referenceUrl)out.referenceUrl=url;
    if(!plain)return;
    const scriptChars=plain.match(/[\p{L}\p{N}]/gu)?.length??0;
    if(inferScript&&!hasTranscript&&!out.script&&!out.camera&&!out.voiceover&&!requirementsStart.test(plain)&&scriptChars>=8)out.script=plain;
    else written.push(plain);
  }
  if(!headings.length)maybePlain(text);
  else {
    const leading=text.slice(0,headings[0].index).trim();
    for(const [i,match] of headings.entries()){
      const start=(match.index??0)+match[0].length;
      const body=text.slice(start,headings[i+1]?.index??text.length).trim();
      if(!body)continue;
      const label=match[1];
      if(label.startsWith('出镜'))out.camera=body;
      else if(label.startsWith('旁白'))out.voiceover=body;
      else if(label==='文稿'||label.startsWith('口播'))out.script=body;
      else if(label.startsWith('参考')||label.startsWith('对标')){
        const url=pickLink(body);
        if(url)out.referenceUrl=url;
      }else written.push(body);
    }
    if(leading)maybePlain(leading);
  }
  if(written.length)out.requirements=written.join('\n');
  return out;
}
