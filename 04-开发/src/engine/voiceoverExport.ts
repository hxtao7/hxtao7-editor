import { clipPlaybackRate } from './timelineEditing';
import type { MediaAsset, ProjectState, TimelineClip } from '../types';

export function resolveVoiceoverAsset(assets: MediaAsset[], clip: TimelineClip): MediaAsset | undefined {
  if (clip.assetId) return assets.find((asset) => asset.role === 'voiceover' && asset.id === clip.assetId);
  return assets.find((asset) => asset.role === 'voiceover' && asset.sourceKind !== 'microphone' && asset.sourceKind !== 'sound-effect')
    ?? assets.find((asset) => asset.role === 'voiceover' && asset.sourceKind !== 'sound-effect');
}

const RATE = 48000;
const BYTES_PER_FRAME = 4;

export async function packVoiceoverSources(snapshot: ProjectState, signal: AbortSignal) {
  const clips = snapshot.clips.filter((clip) => !clip.disabled && clip.track === 'voiceover' && clip.duration > 0);
  const groups = new Map<string, {url: string; slices: Array<{clip: TimelineClip; cursor: number; length: number}>}>();
  const offsets = new Map<string, number>();
  let frames = 0;
  for (const clip of clips) {
    const asset = resolveVoiceoverAsset(snapshot.assets, clip);
    if (!asset?.objectUrl) throw new Error('有旁白素材无法读取，请先重新关联。');
    let group = groups.get(asset.id);
    if (!group) { group = {url:asset.objectUrl, slices:[]}; groups.set(asset.id, group); }
    const length = Math.ceil(clip.duration * clipPlaybackRate(clip) * RATE);
    offsets.set(clip.id, frames / RATE);
    group.slices.push({clip,cursor:frames,length});
    frames += length;
  }
  const size = frames * BYTES_PER_FRAME;
  if (!frames || size > 200 * 1024 * 1024) throw new Error('旁白合计太长，建议分段导出。');
  const output = new ArrayBuffer(44 + size);
  const wav = new DataView(output);
  const writeTag = (start: number, value: string) => {
    for (let i=0; i<value.length; i++) wav.setUint8(start+i, value.charCodeAt(i));
  };
  writeTag(0,'RIFF'); wav.setUint32(4,36+size,true); writeTag(8,'WAVE');
  writeTag(12,'fmt '); wav.setUint32(16,16,true); wav.setUint16(20,1,true); wav.setUint16(22,2,true);
  wav.setUint32(24,RATE,true); wav.setUint32(28,RATE*BYTES_PER_FRAME,true);
  wav.setUint16(32,BYTES_PER_FRAME,true); wav.setUint16(34,16,true);
  writeTag(36,'data'); wav.setUint32(40,size,true);
  const decoder = new OfflineAudioContext(2, 1, RATE);
  for (const {url,slices} of groups.values()) {
    signal.throwIfAborted();
    const response = await fetch(url,{signal});
    if (!response.ok) throw new Error('无法读取用于导出的旁白。');
    const decoded = await decoder.decodeAudioData(await response.arrayBuffer());
    signal.throwIfAborted();
    const left = decoded.getChannelData(0);
    const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : left;
    for (const {clip,cursor,length} of slices) {
      const from = Math.max(0, Math.round((clip.sourceStart ?? 0) * RATE));
      const count = Math.max(0, Math.min(length,left.length-from));
      for (let i=0; i<count; i++) {
        const pos = 44 + (cursor+i)*BYTES_PER_FRAME;
        wav.setInt16(pos, Math.round(Math.max(-1,Math.min(1,left[from+i]))*32767), true);
        wav.setInt16(pos+2, Math.round(Math.max(-1,Math.min(1,right[from+i]))*32767), true);
      }
    }
  }
  return {
    blob:new Blob([output],{type:'audio/wav'}),
    snapshot:{...snapshot, clips:snapshot.clips.map((clip) => {
      const sourceStart=offsets.get(clip.id);
      return sourceStart === undefined ? clip : {...clip,sourceStart};
    })},
  };
}
