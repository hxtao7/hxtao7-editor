import { autoAgentTemplate, buildAgentTemplateFields } from '../constants/agentTemplates';
import { clipLabel, isGithubTemplateId, makeGithubMotion } from '../constants/githubPresets';
import { PRESETS } from '../constants/presets';
import type { GithubStyleId, ProjectState, TimelineClip } from '../types';
import { alignExistingCaptions } from './alignExistingCaptions';
import { readReferenceMotion, REFERENCE_MOTION_SCHEMA } from './referenceMotion';
import { fmtTime } from './media';
import { uid } from './localPlanGenerator';

export const CUT_COMMAND = /^(?:(?:请|帮我|现在|直接)\s*)*(?:开始剪辑|开始精剪)(?:吧)?(?=\s|[，。,.！!：:；;]|$)/;

export function hasArrangedTimeline(state: ProjectState): boolean {
  return state.clips.length > 0 && (state.plan?.status === 'applied' ||
    state.clips.some(clip => clip.track === 'subtitle' || clip.track === 'packaging' || Boolean(clip.screenRecordingId)));
}

const protectedClip = (clip: TimelineClip) =>
  clip.origin !== 'ai' || Boolean(clip.screenRecordingId) || clip.track === 'screen_gap' ||
  clip.track === 'subtitle' || clip.track === 'pip';

const templateId = (clip: TimelineClip) => clip.githubMotion?.templateId ?? clip.packagingData?.presetType;
const overlaps = (a: TimelineClip, b: TimelineClip) =>
  Math.min(a.start + a.duration, b.start + b.duration) - Math.max(a.start, b.start) > 0.001;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const round = (value: number) => Math.round(value * 1000) / 1000;

export function timelineForAdjustment(state: ProjectState, selectedId: string | null, at: number) {
  const ordered = [...state.clips].sort((a,b) => {
    if (a.id === selectedId) return -1;
    if (b.id === selectedId) return 1;
    return Math.abs(a.start - at) - Math.abs(b.start - at);
  }).slice(0, 70).sort((a,b) => a.start - b.start);
  return JSON.stringify({
    duration: state.clips.reduce((end,c) => Math.max(end,c.start+c.duration),0),
    clips: ordered.map(clip => {
      const id = templateId(clip);
      const values = clip.githubMotion?.variables ?? clip.packagingData;
      return { id: clip.id, track: clip.track, label: clip.label.slice(0,80), start: round(clip.start),
        end: round(clip.start+clip.duration), sourceStart: clip.sourceStart, locked: protectedClip(clip),
        hasRecording: Boolean(clip.screenRecordingId), templateId: id, values, transparent: clip.githubMotion?.exportMode === 'transparent',
        speech: (clip.speechText || clip.subtitleText)?.slice(0,240), assetId:clip.assetId };
    }),
  });
}

export const TIMELINE_ADJUST_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['operations'],
  properties: {
    operations: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['kind','clipId','templateId','start','end','transparent','fields'],
      properties: {
        kind: { type: 'string', enum: ['trim','motion','add-motion'] },
        clipId: { type: 'string' }, templateId: { type: 'string' },
        start: { type: 'number' }, end: { type: 'number' }, transparent: { type: 'boolean' },
        fields: { type: 'array', items: {
          type: 'object', additionalProperties: false, required: ['key','value'],
          properties: { key: { type: 'string' }, value: { type: 'string' } },
        }},
      },
    }},
  },
};

const baseOperation = TIMELINE_ADJUST_SCHEMA.properties.operations.items;
export const REFERENCE_ADJUST_SCHEMA = {
  ...TIMELINE_ADJUST_SCHEMA,
  required:['operations','referenceNotes'],
  properties:{
    referenceNotes:{type:'array',items:{type:'object',additionalProperties:false,required:['start','end','style'],
      properties:{start:{type:'number'},end:{type:'number'},style:{type:'string'}}}},
    operations:{type:'array',items:{...baseOperation,
      required:[...baseOperation.required,'custom'],
      properties:{...baseOperation.properties,kind:{type:'string',enum:['trim','motion','add-motion','add-custom']},
        custom:REFERENCE_MOTION_SCHEMA},
    }},
  },
};

function fieldEdits(value: unknown) {
  if (!Array.isArray(value) || value.length > 25) return [];
  return value.filter(item => typeof item?.key === 'string' && typeof item.value === 'string')
    .map(item => ({key: item.key.slice(0,35) as string, value: item.value.slice(0,180) as string}));
}

function motionData(clip: TimelineClip, id: string, fields: ReturnType<typeof fieldEdits>, state: ProjectState,
  style: GithubStyleId, transparent: boolean, grounded: string): TimelineClip | undefined {
  const template = autoAgentTemplate(id, state.aspectRatio);
  if (!template) return;
  const old = clip.githubMotion?.variables ?? clip.packagingData;
  const propertyNames = new Set([...template.required.split(' '), ...(template.optional ?? '').split(' ')]);
  const fieldsByName = new Map(Object.entries(old ?? {}).filter(([key]) => propertyNames.has(key)).map(([key,value]) => [key,String(value)]));
  for (const {key,value} of fields) if (propertyNames.has(key)) fieldsByName.set(key,value);
  const data = buildAgentTemplateFields(template, [...fieldsByName].map(([key,value])=>({key,value})), grounded);
  if (!data) return;
  if (isGithubTemplateId(id)) {
    if (clip.packagingData) return;
    const background = transparent ? 'transparent' : clip.githubMotion?.exportMode ?? 'mp4';
    return { ...clip, label: clipLabel(id,data), githubMotion: makeGithubMotion(id,clip.githubMotion?.styleId ?? style,background,
      { ...clip.githubMotion?.variables, ...data }) };
  }
  const preset = PRESETS.find(item=>item.type===id);
  if (!preset || clip.githubMotion) return;
  const {primaryText='',secondaryText='',eyebrow='',captionText='',badgeText=''} = data;
  return { ...clip, label: preset.name + ' · ' + (secondaryText || primaryText),
    packagingData: { ...(clip.packagingData ?? preset.data), primaryText: String(primaryText), secondaryText: String(secondaryText),
      eyebrow: String(eyebrow), captionText: String(captionText), badgeText: String(badgeText) } };
}

export function applyTimelineAdjustments(state: ProjectState, raw: unknown, style: GithubStyleId, request: string, byReference=false) {
  const list = raw && typeof raw === 'object' ? (raw as {operations?:unknown}).operations : undefined;
  const operations = Array.isArray(list) ? list.slice(0,byReference ? 32 : 12) : [];
  const clips = [...state.clips];
  const receipts: string[] = [];
  const end = clips.reduce((max,c) => Math.max(max,c.start+c.duration),0);
  const grounded = [request, state.transcripts?.camera, state.transcripts?.voiceover,
    ...(byReference?state.assets.map(asset=>asset.sourceTranscript):[]),
    ...state.clips.flatMap(c=>[c.speechText,c.subtitleText,JSON.stringify(c.githubMotion?.variables ?? c.packagingData ?? '')])].join('\n');
  let skipped = 0;
  let additions = 0;
  for (const op of operations) {
    const custom = byReference && op?.kind==='add-custom';
    if (!op || typeof op !== 'object' || (!custom && !['trim','motion','add-motion'].includes(op.kind))) {skipped++;continue;}
    const adding = op.kind === 'add-motion' || custom;
    const index = clips.findIndex(clip=>clip.id === op.clipId);
    const original = clips[index];
    if (!adding && (!original || protectedClip(original))) {skipped++;continue;}
    if (adding && additions >= (byReference ? 16 : 2)) {skipped++;continue;}
    if (!finite(op.start) || !finite(op.end) || op.start < 0 || op.end > end + 0.001 || op.end-op.start < 0.35) {skipped++;continue;}
    const start = round(op.start);
    const duration = round(op.end - start);
    const previous = adding ? null : original;
    let next: TimelineClip = previous ? {...previous,start,duration} :
      {id:uid('fine'),track:'packaging',label:'',start,duration,origin:'ai'};
    if (op.kind === 'trim') {
      if (next.track !== 'camera' && next.track !== 'voiceover') {skipped++;continue;}
      if (start < original.start - 0.001 || op.end > original.start + original.duration + 0.001 ||
        Math.abs(original.start - start) > 2.001 || Math.abs(original.start + original.duration - op.end) > 2.001) {skipped++;continue;}
      next = {...next,sourceStart:round((original.sourceStart ?? 0) + start-original.start)};
      if (byReference) {
        const words = state.assets.find(asset=>asset.id===original.assetId)?.sourceWords ?? [];
        const sourceStart = original.sourceStart ?? 0;
        const sourceEnd = sourceStart + original.duration;
        const nextSourceStart = next.sourceStart ?? sourceStart;
        const nextSourceEnd = nextSourceStart + next.duration;
        // The reference's rhythm may guide a trim, but speech markers bound what can be cut.
        if (!words.some(word=>word.start<sourceEnd && word.end>sourceStart) ||
          words.some(word=>word.start<sourceEnd && word.end>sourceStart &&
            (word.start < nextSourceStart-.035 || word.end > nextSourceEnd+.035))) {skipped++;continue;}
      }
    } else if (custom) {
      const motion = readReferenceMotion(op.custom);
      if (!motion || duration>12 || clips.some(other=>other.track==='packaging'&&overlaps(next,other))) {skipped++;continue;}
      next = {...next,label:'自制动效 · '+motion.name,referenceMotion:motion};
    } else {
      if (next.track !== 'packaging' || (!adding && (Math.abs(start-original.start)>3.001 || Math.abs(duration-original.duration)>3.001))) {skipped++;continue;}
      if (duration > 12) {skipped++;continue;}
      const id = adding ? String(op.templateId ?? '') : templateId(original) ?? '';
      const overRecording = clips.some(clip=>Boolean(clip.screenRecordingId) && overlaps(clip,next));
      const hasFields = fieldEdits(op.fields);
      const built = !adding && !hasFields.length && original.githubMotion ?
        { ...next, githubMotion:{...original.githubMotion,exportMode:overRecording || op.transparent===true ? 'transparent' as const : original.githubMotion.exportMode} } :
        motionData(next,id,hasFields,state,style,overRecording || op.transparent===true,grounded);
      if (!built || (overRecording && !built.githubMotion)) {skipped++;continue;}
      next = built;
      if (clips.some((other,i)=>i!==index && other.track==='packaging' && overlaps(next,other) && (!previous || !overlaps(previous,other)))) {
        skipped++;continue;
      }
    }
    if (previous && JSON.stringify(previous) === JSON.stringify(next)) continue;
    if (adding) {clips.push(next);additions++;}
    else clips[index]=next;
    const range = fmtTime(next.start) + '–' + fmtTime(next.start+next.duration);
    const detail = custom ? '自制动效' : adding ? '套用模板' : op.kind === 'trim' ? '调整切点' : '调整动效';
    const transparency = next.githubMotion?.exportMode === 'transparent' && previous?.githubMotion?.exportMode !== 'transparent' ? '（透明叠加）' : '';
    receipts.push(range + ' ' + detail + '「' + next.label + '」' + transparency);
  }
  const captions = byReference || /对齐.{0,8}字幕|字幕.{0,8}(?:对齐|错位|同步)/.test(request)
    ? alignExistingCaptions(state,clips) : undefined;
  if(captions)receipts.push(...captions.receipts);
  return { clips: receipts.length ? captions?.clips??clips : state.clips, receipts, skipped, unresolvedCaptions:captions?.unresolved??0 };
}
