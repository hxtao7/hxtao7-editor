import type { ReferenceFrames } from './referenceVideo';

const MAX_GROUP_SHEETS = 12;
export function splitReferenceForAnalysis(reference:ReferenceFrames) {
  const groups:ReferenceFrames[]=[];
  for (let index=0;index<reference.frames.length;index+=MAX_GROUP_SHEETS) {
    groups.push({duration:reference.duration,frames:reference.frames.slice(index,index+MAX_GROUP_SHEETS)});
  }
  return groups;
}
export function referenceCoverage(reference:ReferenceFrames) {
  return reference.frames.reduce((total,frame)=>total+(frame.grid?.count??1),0);
}
function stamp(n:number) {
  return String(Math.floor(n/60)).padStart(2,'0')+':'+(n%60).toFixed(1).padStart(4,'0');
}

export class ReferenceSectionError extends Error {}

export async function summarizeReferenceSections(reference:ReferenceFrames, signal:AbortSignal,
  analyze:(section:ReferenceFrames, start:number, end:number)=>Promise<string>) {
  const groups=splitReferenceForAnalysis(reference);
  const results: {start:number;end:number;style:string}[]=[];
  for (let index=0;index<groups.length;index+=3) {
    signal.throwIfAborted();
    const chunk=await Promise.allSettled(groups.slice(index,index+3).map(async (section,offset)=>{
      const start=section.frames[0].time;
      const end=groups[index+offset+1]?.frames[0].time??reference.duration;
      try {
        const style=(await analyze(section,start,end)).trim();
        if(!style) throw new Error('没有返回画面分析。');
        return {start,end,style:style.slice(0,1600)};
      } catch(err) {
        const explanation=err instanceof Error ? err.message.slice(0,160) : '该段没有返回画面分析。';
        throw new ReferenceSectionError('参考片 '+stamp(start)+'–'+stamp(end)+' 读取未完成。'+explanation);
      }
    }));
    signal.throwIfAborted();
    for(const item of chunk) {
      if(item.status==='rejected') throw item.reason;
      results.push(item.value);
    }
  }
  return results;
}
export function formatReferenceCoverage(reference:ReferenceFrames, sections:number) {
  return '参考片 '+stamp(reference.duration)+'，已逐秒分析 '+referenceCoverage(reference)+' 个画面'+
    (sections>1?'，自动分 '+sections+' 段读取。':'。');
}
export function formatReferenceSection(section:{start:number;end:number;style:string}) {
  return '**'+stamp(section.start)+'–'+stamp(section.end)+'**\n\n'+section.style;
}
