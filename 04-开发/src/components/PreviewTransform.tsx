import { useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { normalizeMediaScale, scaleFromCornerDrag } from '../engine/timelineEditing';

interface Props {
  stage: RefObject<HTMLDivElement>;
  video: RefObject<HTMLVideoElement>;
  scale: number;
  onPreview: (value: number | null) => void;
  onCommit: (value: number) => void;
}

const CORNERS = [
  { id: 'nw', x: -1, y: -1, label: '左上角' },
  { id: 'ne', x: 1, y: -1, label: '右上角' },
  { id: 'sw', x: -1, y: 1, label: '左下角' },
  { id: 'se', x: 1, y: 1, label: '右下角' },
] as const;

interface Geometry {
  width: number;
  height: number;
  cx: number;
  cy: number;
  halfWidth: number;
  halfHeight: number;
}

export function PreviewTransform({ stage, video, scale, onPreview, onCommit }: Props) {
  const [geometry, setGeometry] = useState<Geometry | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; dx: number; dy: number; scale: number; next: number } | null>(null);

  useLayoutEffect(() => {
    const canvas = stage.current;
    const media = video.current;
    if (!canvas || !media) return;
    const measure = () => {
      const viewport = canvas.getBoundingClientRect();
      const videoBox = media.getBoundingClientRect();
      let w = videoBox.width / (scale / 100);
      let h = videoBox.height / (scale / 100);
      if (media.videoWidth > 0 && media.videoHeight > 0 && getComputedStyle(media).objectFit === 'contain') {
        const fit = Math.min(w / media.videoWidth, h / media.videoHeight);
        w = media.videoWidth * fit;
        h = media.videoHeight * fit;
      }
      setGeometry({
        width: viewport.width, height: viewport.height,
        cx: videoBox.left + videoBox.width / 2 - viewport.left,
        cy: videoBox.top + videoBox.height / 2 - viewport.top,
        halfWidth: w / 2, halfHeight: h / 2,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    observer.observe(media);
    media.addEventListener('loadedmetadata', measure);
    return () => {
      observer.disconnect();
      media.removeEventListener('loadedmetadata', measure);
    };
  }, [stage, video, scale]);

  const finish = (event: PointerEvent<HTMLButtonElement>, commit: boolean) => {
    const session = drag.current;
    if (!session || session.id !== event.pointerId) return;
    drag.current = null;
    onPreview(null);
    if (commit && session.next !== session.scale) onCommit(session.next);
  };

  if (!geometry) return null;
  const limit = (number: number, size: number) => Math.max(9, Math.min(size - 9, number));
  const { cx, cy, width, height, halfWidth, halfHeight } = geometry;
  const left = limit(cx - halfWidth * scale / 100, width);
  const right = limit(cx + halfWidth * scale / 100, width);
  const top = limit(cy - halfHeight * scale / 100, height);
  const bottom = limit(cy + halfHeight * scale / 100, height);

  return (
    <div className="preview-transform" data-testid="preview-transform" role="group" aria-label="拖动四角等比例缩放">
      <div className="preview-transform-frame" style={{ left, top, width: right - left, height: bottom - top }} />
      {CORNERS.map((corner) => (
        <button
          type="button"
          key={corner.id}
          aria-label={corner.label + '缩放控制点'}
          className={'preview-transform-corner corner-' + corner.id}
          data-testid={'transform-handle-' + corner.id}
          style={{ left: corner.x === -1 ? left : right, top: corner.y === -1 ? top : bottom }}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {
              id: event.pointerId, x: event.clientX, y: event.clientY,
              dx: corner.x * halfWidth, dy: corner.y * halfHeight, scale, next: scale,
            };
          }}
          onPointerMove={(event) => {
            const session = drag.current;
            if (!session || session.id !== event.pointerId) return;
            session.next = scaleFromCornerDrag(session.scale, session.dx, session.dy, event.clientX - session.x, event.clientY - session.y);
            onPreview(session.next);
          }}
          onPointerUp={(event) => finish(event, true)}
          onPointerCancel={(event) => finish(event, false)}
          onLostPointerCapture={(event) => finish(event, false)}
          onKeyDown={(event) => {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            const direction = ['ArrowRight', 'ArrowUp'].includes(event.key) ? 1 :
              ['ArrowLeft', 'ArrowDown'].includes(event.key) ? -1 : 0;
            if (!direction) return;
            event.preventDefault();
            const next = normalizeMediaScale(scale + direction * (event.shiftKey ? 10 : 1));
            if (next !== scale) onCommit(next);
          }}
        />
      ))}
    </div>
  );
}
