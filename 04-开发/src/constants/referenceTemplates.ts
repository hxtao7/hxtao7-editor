import type { GithubTemplateId } from '../types';
import { AUTO_MOTION_TEMPLATE_IDS } from './githubPresets';

const EXTRA = ['card-ring-spin','card-flip-reveal'] as const;
const LANDSCAPE = ['shot-brand-ink','shot-orbit-title','shot-stroke-build','shot-word-roll','shot-riso','shot-spotlight'] as const;

export function referenceTemplateIds(aspectRatio?: string): readonly GithubTemplateId[] {
  return [...AUTO_MOTION_TEMPLATE_IDS,...EXTRA,...(aspectRatio==='16:9'?LANDSCAPE:[])];
}

export function isReferenceTemplate(id: unknown, aspectRatio?: string): id is GithubTemplateId {
  return typeof id==='string' && (referenceTemplateIds(aspectRatio) as readonly string[]).includes(id);
}

export function referenceMotionVariables(id: GithubTemplateId, motion:{title:string;subtitle:string;items?:string[]}) {
  const title=typeof motion.title==='string'?motion.title.trim().slice(0,100):'';
  if(!title)return null;
  const subtitle=typeof motion.subtitle==='string'?motion.subtitle.trim().slice(0,120):'';
  const values=Array.isArray(motion.items)?motion.items.filter(x=>typeof x==='string'&&x.trim()).slice(0,6).map(x=>x.trim().slice(0,40)):[];
  const pairs=(prefix:string,count:number)=>Object.fromEntries(Array.from({length:count},(_,i)=>[
    prefix+(i+1),values[i%values.length]??'',
  ]));
  switch(id) {
    case 'card-ring-spin':return values.length>=3 ? {title,subtitle,...pairs('card',6)} : null;
    case 'card-flip-reveal':return values.length>=2 ? {title,subtitle,...pairs('card',2)} : null;
    case 'shot-orbit-title':return values.length>=3 ? {title,subtitle,...pairs('word',6)} : null;
    case 'shot-word-roll':return values.length>=2 ? {title,...pairs('word',6)} : null;
    case 'shot-brand-ink':
    case 'shot-riso':
    case 'shot-spotlight':
      return {title,subtitle};
    case 'shot-stroke-build':return {title};
    default:return null;
  }
}
