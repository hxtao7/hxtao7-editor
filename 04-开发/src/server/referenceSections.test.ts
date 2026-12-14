import {describe,expect,it} from 'vitest';
import {formatReferenceCoverage,splitReferenceForAnalysis,summarizeReferenceSections} from './referenceSections';
import {asksToReviewReference} from '../engine/agentMessage';

const source={duration:497.21,frames:Array.from({length:56},(_,i)=>({time:i*9,dataUrl:'data:image/jpeg;base64,dGVzdA==',
  grid:{columns:3,count:Math.min(9,498-i*9)}}))};

describe('long reference review',()=>{
  it('covers all 498 moments and reaches the last partial section',async ()=>{
    expect(splitReferenceForAnalysis(source).map(section=>section.frames.length)).toEqual([12,12,12,12,8]);
    const output=await summarizeReferenceSections(source,new AbortController().signal,async (_,start,end)=>start+' to '+end);
    expect(output.map(section=>[section.start,section.end])).toEqual([[0,108],[108,216],[216,324],[324,432],[432,497.21]]);
    expect(formatReferenceCoverage(source,output.length)).toContain('498 个画面，自动分 5 段读取');
    expect(asksToReviewReference('请看我上传的附件，简单说说有哪些画面、可以怎样用在剪辑里。',true)).toBe(true);
    expect(asksToReviewReference('照着刚发的成片帮我剪，按秒分析。',true)).toBe(false);
  });

  it('reports a failed time range rather than whole-video success',async()=>{
    await expect(summarizeReferenceSections(source,new AbortController().signal,async (_,start)=>{
      if(start===108)throw new Error('模型超时');
      return '画面笔记';
    })).rejects.toThrow('01:48.0–03:36.0 读取未完成');
  });
});