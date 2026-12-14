import {describe,it,expect} from 'vitest';
import {emptyProject} from './projectState';
import {applyTimelineAdjustments} from './timelineAdjustment';
import {asksToReviewReference,parseAgentMessage} from './agentMessage';
import {readReferenceMotion,referenceLayerFrame} from './referenceMotion';
import {referenceImageBlocks} from '../server/referenceImageBlocks';

const custom={name:'光框引导',layers:[{shape:'frame',animation:'draw',text:'',color:'#e6a64c',opacity:.9,
  x:10,y:20,width:80,height:60,size:3,delay:0}]};
const customOp={kind:'add-custom',clipId:'',templateId:'',start:4,end:6,transparent:true,fields:[],custom};
const template={kind:'add-motion',clipId:'',templateId:'chapter-title',start:1,end:3,transparent:true,
  fields:[{key:'title',value:'快速上手'}]};
describe('reference edits',()=>{
  it('applies the custom effect and skips an excluded library template without changing the user clip',()=>{
    const manual={id:'manual',track:'camera' as const,origin:'manual' as const,label:'出镜',start:0,duration:8};
    const state={...emptyProject(),clips:[manual]};
    const result=applyTimelineAdjustments(state,{operations:[template,customOp,{...customOp,start:2,end:3}]},
      'classic-orange','快速上手',true);
    expect(result.clips[0]).toBe(manual);
    expect(result.clips[1].referenceMotion?.name).toBe('光框引导');
    expect(result.skipped).toBe(1);
    expect(applyTimelineAdjustments(state,{operations:[customOp]},'classic-orange','').clips).toBe(state.clips);
  });
  it('validates bounded motion data and renders by playhead time',()=>{
    const motion=readReferenceMotion(custom);
    expect(motion).toBeDefined();
    expect(referenceLayerFrame(motion!.layers[0],0,2).opacity).toBe(0);
    expect(referenceLayerFrame(motion!.layers[0],1,2).opacity).toBeGreaterThan(.8);
    expect(readReferenceMotion({...custom,layers:[{...custom.layers[0],color:'url(https://example.com)'}]})).toBeUndefined();
  });
  it('passes ordered frame times and keeps a review distinct from an edit',()=>{
    const blocks=referenceImageBlocks({duration:10,frames:[{time:9,dataUrl:'img',grid:{columns:3,count:1}}]},'参考片');
    expect(blocks[0].text).toContain('从 9 秒开始，1 格');
    expect(asksToReviewReference('你去看一下 这个抖音链接的视频风格 按秒抽帧')).toBe(true);
    expect(asksToReviewReference('按这个参考视频逐秒看，然后帮我剪好')).toBe(false);
    expect(parseAgentMessage('[参考](https://example.com/demo.mp4) 按照它帮我剪',true).referenceUrl).toBe('https://example.com/demo.mp4');
  });
});
