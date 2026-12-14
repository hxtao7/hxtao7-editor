import { promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

export interface CachedReferenceReview {
  duration:number;
  frameCount:number;
  sections:{start:number;end:number;style:string}[];
}
function isCompleteReview(value:unknown):value is CachedReferenceReview {
  if(!value||typeof value!=='object')return false;
  const review=value as CachedReferenceReview;
  return Number.isFinite(review.duration)&&review.duration>0&&review.duration<=600&&
    Number.isInteger(review.frameCount)&&review.frameCount===Math.ceil(review.duration)&&
    Array.isArray(review.sections)&&review.sections.length>0&&review.sections.length<=12&&
    review.sections.every(section=>Number.isFinite(section?.start)&&Number.isFinite(section.end)&&
      section.start>=0&&section.end>=section.start&&section.end<=review.duration&&
      typeof section.style==='string'&&section.style.length>0&&section.style.length<=6000);
}

export function createReferenceReviewCache(now=Date.now, directory?:string) {
  const entries=new Map<string,{until:number;review:CachedReferenceReview}>();
  const ttl=30*60*1000;
  const fileFor=(key:string)=>directory&&/^media:rec_[a-f0-9]{16}$/.test(key)?path.join(directory,key.slice(6)+'.json'):undefined;
  function get(key:string) {
    const entry=entries.get(key);
    if(!entry)return;
    entries.delete(key);
    if(entry.until<=now())return;
    entries.set(key,entry);
    return entry.review;
  }
  function put(key:string,review:CachedReferenceReview) {
    if(!key||!isCompleteReview(review))return;
    entries.delete(key);
    if(entries.size>=8) {
      const oldest=entries.keys().next().value;
      if(oldest!==undefined)entries.delete(oldest);
    }
    entries.set(key,{until:now()+ttl,review});
  }
  return {
    get,
    put,
    async load(key:string) {
      const cached=get(key);
      if(cached)return cached;
      const file=fileFor(key);
      if(!file)return;
      try {
        const info=await fs.stat(file);
        if(!info.isFile()||info.size>96*1024)return;
        const record=JSON.parse(await fs.readFile(file,'utf8')) as {version?:number;review?:unknown};
        if(record.version!==1||!isCompleteReview(record.review))return;
        put(key,record.review);
        return record.review;
      } catch { return undefined; }
    },
    async save(key:string,review:CachedReferenceReview) {
      if(!isCompleteReview(review))return;
      put(key,review);
      const file=fileFor(key);
      if(!file||!directory)return;
      const temp=file+'.'+randomUUID()+'.tmp';
      try {
        await fs.mkdir(directory,{recursive:true});
        await fs.writeFile(temp,JSON.stringify({version:1,review}),{flag:'wx'});
        await fs.rename(temp,file);
      } catch {
        await fs.unlink(temp).catch(()=>{});
      }
    },
  };
}
