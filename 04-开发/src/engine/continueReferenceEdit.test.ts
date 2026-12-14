import {describe,it,expect} from 'vitest';
import {emptyProject} from './projectState';
import {applyTimelineAdjustments} from './timelineAdjustment';
import type {MediaAsset,TimelineClip} from '../types';
import {createReferenceReviewCache} from '../server/referenceReviewCache';

describe('continue reference edit',()=>{
  it('aligns the automatic subtitle to matching source words without moving manual clips',()=>{
    const asset:MediaAsset={id:'voice',role:'voiceover',name:'旁白',fileName:'voice.wav',fileSize:200,mimeType:'audio/wav',
      lastModified:0,duration:12,waveform:[],relinkStatus:'ready',sourceWords:[{text:'实际费用',start:5.1,end:6.1}]};
    const voice:TimelineClip={id:'v',track:'voiceover',start:3,duration:8,sourceStart:2,label:'手调旁白',assetId:asset.id,origin:'manual'};
    const sub:TimelineClip={id:'s',track:'subtitle',start:5,duration:1.6,label:'字幕',subtitleText:'实际费用',origin:'ai'};
    const locked:TimelineClip={...sub,id:'m',start:8.8,origin:'manual'};
    const state={...emptyProject(),assets:[asset],clips:[voice,sub,locked]};
    const edited=applyTimelineAdjustments(state,{operations:[]},'classic-orange','继续剪辑',true);
    expect(edited.clips[0]).toBe(voice);
    expect(edited.clips[1]).toMatchObject({start:6.1,duration:1});
    expect(edited.clips[2]).toBe(locked);
    expect(edited.receipts[0]).toContain('对齐字幕');
  });
  it('uses only a completed review for the same reference and expires it',()=>{
    let time=0;
    const cache=createReferenceReviewCache(()=>time);
    const review={duration:130,frameCount:130,sections:[{start:0,end:130,style:'参考笔记'}]};
    cache.put('media:one',review);
    expect(cache.get('media:two')).toBeUndefined();
    expect(cache.get('media:one')).toBe(review);
    time=31*60*1000;
    expect(cache.get('media:one')).toBeUndefined();
  });
});
