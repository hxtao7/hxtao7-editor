import { useLayoutEffect, useRef } from 'react';
import type { TimelineClip } from '../types';
import { clipPlaybackRate } from '../engine/timelineEditing';
import type { OverlayTransform } from '../engine/overlayTransform';
import { easeTitle, titleProgress, type TitleStyle } from '../engine/titleStyles';
import { TimelineVideoLayer } from './TimelineVideoLayer';

interface Props {
  clip: TimelineClip;
  title: TitleStyle;
  duration: number;
  playhead: number;
  time: number;
  playing: boolean;
  url: string;
  zoom: number;
  width: number;
  height: number;
  transform: OverlayTransform;
  z: number;
}

function setInkHeight(context: CanvasRenderingContext2D, text: string, font: string, height: number) {
  context.font = font.replace('{size}', String(height));
  const measure = context.measureText(text);
  const inkHeight = measure.actualBoundingBoxAscent + measure.actualBoundingBoxDescent;
  if (inkHeight > 0) {
    const scale = height / inkHeight;
    context.font = font.replace('{size}', String(height * scale));
  }
  const fitted = context.measureText(text);
  return { font: context.font, width: fitted.width, baseline: (fitted.actualBoundingBoxAscent - fitted.actualBoundingBoxDescent) / 2 };
}

export function SubjectTitleStage({ clip, title, duration, playhead, time, playing, url, zoom,
  width, height, transform, z }: Props) {
  const matte = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const video = matte.current;
    const context = canvas.current?.getContext('2d');
    if (!video || !context) return;
    function draw() {
      if (!context || !video) return;
      context.clearRect(0, 0, width, height);
      if (video.readyState < 2 || video.seeking || !video.videoWidth) return;
      const unit = width / 1280;
      const keyEntry = easeTitle(time / .28);
      const unitEntry = easeTitle((time - Math.min(.34, duration * .24)) / .24);
      const tail = titleProgress((duration - time) / .17);
      const offset = title.position === 'left' ? -.04 : title.position === 'right' ? .04 : 0;
      const planes = title.id === 'subject-planes';
      const words = title.id === 'subject-words';
      function transformType() {
        context!.translate(width * (.5 + offset + transform.x / 100), height * (.39 + transform.y / 100));
        context!.scale(transform.scale, transform.scale);
        context!.translate(-width * .5, -height * .39);
      }
      context.save();
      transformType();
      context.textBaseline = 'middle';
      if (planes && title.emphasis) {
        context.font = '700 ' + 145 * unit + 'px Bahnschrift, sans-serif';
        context.textAlign = 'center';
        context.lineWidth = 1.6 * unit;
        context.strokeStyle = title.accent;
        context.globalAlpha = .75 * keyEntry * tail;
        context.strokeText(title.emphasis, width / 2, height * .26, width * .9);
      }
      if (title.id === 'subject-headline' && title.equalHeight && title.secondary.trim()) {
        const center = height * (.344 + (1 - keyEntry) * .09);
        const inkHeight = 139 * unit;
        context.textBaseline = 'alphabetic';
        context.textAlign = 'left';
        context.fillStyle = '#fff5e2';
        context.globalAlpha = keyEntry * tail;
        const number = title.text.match(/^[0-9]+(?=\p{Script=Han})/u)?.[0];
        const parts = number ? [number, title.text.slice(number.length)] : [title.text];
        const headlineFont = '800 {size}px "Microsoft YaHei", sans-serif';
        const runs = parts.map(text => ({
          text, ...setInkHeight(context, text, headlineFont, inkHeight),
        }));
        const totalWidth = runs.reduce((sum, run) => sum + run.width, 0);
        context.save();
        context.translate(width * .438, 0);
        context.scale(Math.min(1, width * .41 / Math.max(1, totalWidth)), 1);
        let x = -totalWidth;
        for (const run of runs) {
          context.font = run.font;
          context.fillText(run.text, x, center + run.baseline);
          x += run.width;
        }
        context.restore();
        context.fillStyle = title.accent;
        context.globalAlpha = unitEntry * tail;
        const secondaryFont = /\p{Script=Han}/u.test(title.secondary)
          ? headlineFont
          : '{size}px Impact, "Microsoft YaHei", sans-serif';
        const secondary = setInkHeight(context, title.secondary, secondaryFont, inkHeight);
        context.fillText(title.secondary, width * (.602 + (1 - unitEntry) * .045), center + secondary.baseline, width * .37);
      } else {
        context.font = '800 ' + (words ? 142 : planes ? 160 : 208) * unit + 'px "Microsoft YaHei", sans-serif';
        context.textAlign = 'right';
        context.fillStyle = '#fff5e2';
        context.globalAlpha = keyEntry * tail;
        context.fillText(title.text, width * .46, height * ((planes ? .45 : .37) + (1 - keyEntry) * .09), width * .44);
        if (!planes && title.secondary) {
          context.font = (words ? 110 : 150) * unit + 'px Impact, "Microsoft YaHei", sans-serif';
          context.textAlign = 'left';
          context.fillStyle = title.accent;
          context.globalAlpha = unitEntry * tail;
          context.fillText(title.secondary, width * (.58 + (1 - unitEntry) * .055), height * .41, width * .39);
        }
      }
      context.restore();

      // Knock out only the letters. The original image remains the sole source of skin and hand pixels.
      const scale = Math.min(width / video.videoWidth, height / video.videoHeight) * zoom;
      const drawWidth = video.videoWidth * scale;
      const drawHeight = video.videoHeight * scale;
      context.save();
      context.globalCompositeOperation = 'destination-out';
      context.drawImage(video, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
      context.restore();

      if (planes && title.secondary) {
        context.save();
        transformType();
        const x = width * (.68 + (1 - unitEntry) * .05), y = height * .51;
        const badgeWidth = width * .23, badgeHeight = 59 * unit;
        context.globalAlpha = unitEntry * tail;
        context.fillStyle = title.accent;
        context.beginPath();
        context.roundRect(x, y, badgeWidth, badgeHeight, 10 * unit);
        context.fill();
        context.fillStyle = '#261a12';
        context.font = '700 ' + 36 * unit + 'px Bahnschrift, "Microsoft YaHei", sans-serif';
        context.textBaseline = 'middle';
        context.textAlign = 'center';
        context.fillText(title.secondary, x + badgeWidth / 2, y + badgeHeight / 2, badgeWidth * .84);
        context.restore();
      }
    }
    const frame = requestAnimationFrame(draw);
    video.addEventListener('seeked', draw);
    video.addEventListener('loadeddata', draw);
    return () => {
      cancelAnimationFrame(frame);
      video.removeEventListener('seeked', draw);
      video.removeEventListener('loadeddata', draw);
    };
  }, [title, duration, time, url, zoom, width, height, transform]);

  return <div className="title-subject-mask-layer" style={{ zIndex: z }}>
    <TimelineVideoLayer clip={clip} url={url} playhead={playhead} playing={playing} testId="stage-title-matte"
      adoptedRef={matte} viewAspect={width / height} playbackTolerance={Math.min(.055, .055 * clipPlaybackRate(clip))}
      style={{ opacity: 0, pointerEvents: 'none' }} />
    <canvas ref={canvas} width={width} height={height} data-testid="stage-title"
      aria-label={[title.text, title.secondary].filter(Boolean).join(' ')} />
  </div>;
}
