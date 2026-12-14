import type { MotionPlaybackRange } from '../types';
import { motionTimeAt } from '../engine/timelineEditing';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getCanvasSize, normalizeAspectRatio, type CanvasAspectRatio } from '../engine/canvasFormat';

interface Props {
  src: string;
  mode: 'loop' | 'timeline';
  /** timeline 模式：片段内相对时间（秒） */
  localTime?: number;
  /** timeline 模式：片段在时间轴上的时长，用来映射到模板原生时长 */
  clipDuration?: number;
  playing?: boolean;
  videoClock?: { clipId: string; expectedTime: number; rate: number };
  playbackRange?: MotionPlaybackRange;
  aspectRatio?: CanvasAspectRatio;
}

type Tl = {
  duration(): number;
  repeat(n: number): unknown;
  pause(): unknown;
  seek(t: number, suppress?: boolean): unknown;
  syncPreviewPlayback?(time: number, rate: number): void;
};

function withAspectParam(src: string, aspectRatio: CanvasAspectRatio): string {
  if (/[?&]aspect=/.test(src)) {
    return src.replace(/([?&]aspect=)[^&]*/, `$1${encodeURIComponent(aspectRatio)}`);
  }
  const sep = src.includes('?') ? '&' : '?';
  return `${src}${sep}aspect=${encodeURIComponent(aspectRatio)}`;
}

/** 原版模板放进 iframe，按画幅等比缩放铺满父容器；同一时刻最多挂载一个 */
export function MotionStageIframe({ src, mode, localTime = 0, clipDuration = 1, playing = false, videoClock, playbackRange, aspectRatio }: Props) {
  const resolvedAspect = normalizeAspectRatio(aspectRatio);
  const { width, height } = getCanvasSize(resolvedAspect);
  const targetSrc = withAspectParam(src, resolvedAspect);
  const wrap = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(0.3);
  const [liveSrc, setLiveSrc] = useState(targetSrc);
  const first = useRef(true);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const calc = () => setScale(Math.max(0.05, Math.min(el.clientWidth / width, el.clientHeight / height)));
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [width, height]);

  // 文案编辑轻量防抖
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => setLiveSrc(targetSrc), 140);
    return () => clearTimeout(t);
  }, [targetSrc]);

  const timeRef = useRef({ localTime, clipDuration, mode, playing, videoClock, playbackRange });
  timeRef.current = { localTime, clipDuration, mode, playing, videoClock, playbackRange };

  const seekNow = useCallback(() => {
    const { localTime: lt, clipDuration: cd, mode: m, playing: isPlaying, videoClock: clock, playbackRange: range } = timeRef.current;
    if (m !== 'timeline') return;
    const w = frame.current?.contentWindow as (Window & { __timelines?: { main?: Tl } }) | null | undefined;
    let tl: Tl | undefined;
    try { tl = w?.__timelines?.main; } catch { return; }
    if (!tl) return;
    const duration = tl.duration();
    const time = motionTimeAt(lt, cd, duration, range);
    if (isPlaying && tl.syncPreviewPlayback) {
      const end = motionTimeAt(cd, cd, duration, range);
      const start = motionTimeAt(0, cd, duration, range);
      const video = clock && wrap.current?.closest('.stage')?.querySelector<HTMLVideoElement>(
        `video[data-layer-clip-id="${CSS.escape(clock.clipId)}"]`,
      );
      const frameTime = clock && video && video.readyState >= 2
        ? lt + (video.currentTime - clock.expectedTime) / clock.rate
        : lt;
      tl.syncPreviewPlayback(motionTimeAt(frameTime, cd, duration, range), (end - start) / Math.max(0.1, cd));
      return;
    }
    tl.repeat(0);
    tl.pause();
    tl.seek(time, false);
  }, []);

  useEffect(() => { seekNow(); }, [localTime, clipDuration, mode, playing, playbackRange, videoClock, seekNow]);

  return (
    <div className="motion-wrap" ref={wrap} data-testid={mode === 'loop' ? 'motion-loop' : 'motion-stage'}>
      <iframe
        ref={frame}
        key={mode}
        title="GitHub 动效"
        src={liveSrc}
        className="motion-frame"
        style={{ width: `${width}px`, height: `${height}px`, transform: `translate(-50%, -50%) scale(${scale})` }}
        onLoad={() => { seekNow(); requestAnimationFrame(seekNow); setTimeout(seekNow, 120); }}
      />
    </div>
  );
}
