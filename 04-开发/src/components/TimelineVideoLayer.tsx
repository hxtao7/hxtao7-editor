import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { PortraitRetouch } from '../engine/portraitRetouch';
import { usePortraitVideo } from './usePortraitVideo';
import { useColorGradeFilter } from './VideoGradeFilter';
import type { ClipColorGrade } from '../engine/colorGrade';
import type { TimelineClip } from '../types';
import { clipPlaybackRate, mediaTimeAt } from '../engine/timelineEditing';
import { evaluateScreenFocus } from '../engine/screenFocus';

export function syncTimelineMedia(media: HTMLMediaElement, time: number, playing: boolean, rate = 1, playbackTolerance = .28) {
  if (!Number.isFinite(time)) return;
  const rateChanged = media.playbackRate !== rate;
  if (rateChanged) media.playbackRate = rate;
  if (Math.abs(media.currentTime - time) > (playing && !rateChanged ? playbackTolerance : .015)) {
    try { media.currentTime = Math.max(0, time); } catch { /* Metadata may still be loading. */ }
  }
  if (playing && media.paused) void media.play().catch(() => undefined);
  if (!playing && !media.paused) media.pause();
}

interface Props {
  clip: TimelineClip;
  url: string;
  playhead: number;
  playing: boolean;
  testId: string;
  style?: CSSProperties;
  colorGrade?: ClipColorGrade;
  portraitRetouch?: PortraitRetouch;
  extended?: boolean;
  holdFrame?: boolean;
  onFrameReady?: (id: string, url: string, ready: boolean) => void;
  adoptedRef?: RefObject<HTMLVideoElement>;
  onSelect?: () => void;
  viewAspect?: number;
  playbackTolerance?: number;
}

export function TimelineVideoLayer({ clip, url, playhead, playing, testId, style, colorGrade, portraitRetouch, extended, holdFrame, adoptedRef, onSelect, onFrameReady, viewAspect = 16 / 9, playbackTolerance }: Props) {
  const grade = useColorGradeFilter(colorGrade ?? clip.colorGrade);
  const localRef = useRef<HTMLVideoElement>(null);
  const ref = adoptedRef ?? localRef;
  const reportedUrl = useRef<string>();
  const [videoAspect, setVideoAspect] = useState<number>();
  const sync = () => {
    const video = ref.current;
    if (!video) return;
    if (holdFrame && video.readyState >= 2 && !video.seeking) {
      video.pause();
      return;
    }
    // Repeatedly seeking during a pending playback seek can prevent the decoder
    // from ever delivering a frame at the cut.
    if (playing && video.seeking) return;
    const time = mediaTimeAt(clip, playhead);
    const limit = Number.isFinite(video.duration) && video.duration > 0 ? Math.max(0, video.duration - .018) : Infinity;
    const hold = extended && (time < 0 || time > limit);
    syncTimelineMedia(video, extended ? Math.max(0, Math.min(limit, time)) : time, playing && !hold, clipPlaybackRate(clip), playbackTolerance);
  };
  const reportFrame = () => {
    const video = ref.current;
    if (!video || reportedUrl.current === url || video.readyState < 2 || video.seeking) return;
    const last = Number.isFinite(video.duration) ? Math.max(0, video.duration - .018) : Infinity;
    const target = Math.max(0, Math.min(last, mediaTimeAt(clip, playhead)));
    if (playing || Math.abs(video.currentTime - target) <= .035) {
      reportedUrl.current = url;
      onFrameReady?.(clip.id, url, true);
    }
  };
  useLayoutEffect(() => {
    sync();
    reportFrame();
  }, [clip, playhead, playing, url, ref, extended, holdFrame, onFrameReady]);
  useLayoutEffect(() => () => {
    reportedUrl.current = undefined;
    onFrameReady?.(clip.id, url, false);
  }, [clip.id, url, onFrameReady]);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const retouchActive = usePortraitVideo(ref, overlayRef, portraitRetouch, url);
  const focus = evaluateScreenFocus(clip, playhead, viewAspect, videoAspect ?? viewAspect, Number(style?.scale) || 1);

  const media = (
    <>
    {grade.definition}
    <video ref={ref} src={url} preload="auto" muted playsInline className="stage-video timeline-video"
      data-testid={testId} data-layer-clip-id={clip.id}
      style={{ ...style, filter: grade.url, cursor: onSelect ? 'pointer' : undefined }}
      onClick={onSelect} onLoadedMetadata={(event) => {
        const { videoWidth, videoHeight } = event.currentTarget;
        if (videoWidth && videoHeight) setVideoAspect(videoWidth / videoHeight);
        sync();
      }} onLoadedData={reportFrame}
      onCanPlay={reportFrame} onSeeked={reportFrame} onError={() => onFrameReady?.(clip.id, url, false)} />
    {retouchActive && <canvas ref={overlayRef} className="portrait-video-frame" aria-hidden="true"
      data-testid="portrait-overlay" style={{ ...style, filter: grade.url }} />}
    </>
  );
  if (!clip.screenFocus && !clip.screenFocusPoints?.length) return media;
  return (
    <div className="screen-focus-world" data-testid="screen-focus-world" data-active={Boolean(focus)} style={{ transform: focus?.transform }}>
      {media}
      {focus?.rings.map((ring, index) => (
        <span key={index} className="screen-focus-ripple" aria-hidden="true"
          data-testid="screen-focus-ripple"
          style={{ left: `${100 * focus.x}%`, top: `${100 * focus.y}%`, transform: `translate(-50%, -50%) scale(${ring.scale})`, opacity: ring.opacity }} />
      ))}
    </div>
  );
}
