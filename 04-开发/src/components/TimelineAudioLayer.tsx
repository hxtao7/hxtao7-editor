import { useEffect, useRef } from 'react';
import type { TimelineClip } from '../types';
import { clipPlaybackRate, mediaTimeAt } from '../engine/timelineEditing';
import { syncTimelineMedia } from './TimelineVideoLayer';

interface Props {
  clip: TimelineClip;
  url: string;
  playhead: number;
  playing: boolean;
  gain: number;
  getContext: () => AudioContext | null;
}

interface AudioLayer {
  media: HTMLAudioElement;
  graph?: { source: MediaElementAudioSourceNode;amp: GainNode };
  resumeRequested: boolean;
}

export function TimelineAudioLayer({ clip, url, playhead, playing, gain, getContext }: Props) {
  const layerRef = useRef<AudioLayer | null>(null);
  useEffect(() => {
    const media = new Audio();
    const layer = { media, resumeRequested: false };
    media.preload = 'auto';
    media.src = url;
    layerRef.current = layer;
    return () => {
      const current = layerRef.current;
      media.pause();
      if (current?.media === media) {
        current.graph?.source.disconnect();
        current.graph?.amp.disconnect();
        layerRef.current = null;
      }
      media.removeAttribute('src');
      media.load();
    };
  }, [url]);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    if (!layer.graph && playing && gain > 1) {
      const context = getContext();
      if (context) {
        const amp = context.createGain();
        const source = context.createMediaElementSource(layer.media);
        source.connect(amp);
        amp.connect(context.destination);
        layer.graph = { source, amp };
      }
    }
    if (layer.graph) {
      layer.media.volume = 1;
      layer.graph.amp.gain.value = gain;
      const context = layer.graph.amp.context as AudioContext;
      if (playing && context.state === 'suspended' && !layer.resumeRequested) {
        layer.resumeRequested = true;
        void context.resume().catch(() => { layer.resumeRequested = false; });
      }
      if (!playing) layer.resumeRequested = false;
    } else {
      layer.media.volume = Math.min(1, gain);
    }
    const sourceTime = mediaTimeAt(clip, Math.max(clip.start, playhead));
    syncTimelineMedia(layer.media, sourceTime, playing, clipPlaybackRate(clip));
  }, [clip, url, playhead, playing, gain, getContext]);

  return null;
}
