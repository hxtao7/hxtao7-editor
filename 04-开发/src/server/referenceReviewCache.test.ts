import {expect,it} from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {createReferenceReviewCache} from './referenceReviewCache';

it('reloads completed local reviews after recreating the cache and keeps video IDs separate',async ()=>{
  const folder=await fs.mkdtemp(path.resolve('reference-cache-test-'));
  const id='rec_1234567890abcdef';
  const long={duration:497.21,frameCount:498,sections:[{start:0,end:497.21,style:'全片画面笔记'}]};
  try {
    const previous=createReferenceReviewCache(Date.now,folder);
    await previous.save('media:'+id,long);
    const restarted=createReferenceReviewCache(Date.now,folder);
    expect(await restarted.load('media:'+id)).toEqual(long);
    expect(await restarted.load('media:rec_2345678901abcdef')).toBeUndefined();
    expect(await restarted.load('media:../'+id)).toBeUndefined();
    await restarted.save('media:rec_2345678901abcdef',{...long,frameCount:7});
    expect(await restarted.load('media:rec_2345678901abcdef')).toBeUndefined();
  } finally {
    await fs.unlink(path.join(folder,id+'.json')).catch(()=>{});
    await fs.rmdir(folder);
  }
});
