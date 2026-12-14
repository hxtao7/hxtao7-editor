import { useEffect, useState } from 'react';
import type { ImageMotionClipData } from '../types';
import { evaluateImageMotionAt, getImageUrl } from '../engine/imageMotion';

interface Props {
  data: ImageMotionClipData;
  localTime: number;
  clipDuration: number;
  className?: string;
  testId?: string;
}

export function ImageMotionStage({
  data,
  localTime,
  clipDuration,
  className,
  testId = 'stage-image-motion',
}: Props) {
  const imageUrl = getImageUrl(data.imageId);
  const [loadState, setLoadState] = useState<'loading' | 'loaded' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    const probe = new Image();
    probe.onload = () => {
      const done = () => {
        if (!cancelled) setLoadState('loaded');
      };
      if (typeof probe.decode === 'function') {
        probe.decode().then(done, done);
      } else {
        done();
      }
    };
    probe.onerror = () => {
      if (!cancelled) setLoadState('error');
    };
    probe.src = imageUrl;
    if (probe.complete && probe.naturalWidth > 0) {
      if (typeof probe.decode === 'function') {
        probe.decode().then(
          () => {
            if (!cancelled) setLoadState('loaded');
          },
          () => {
            if (!cancelled) setLoadState('loaded');
          },
        );
      } else {
        setLoadState('loaded');
      }
    }
    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  const safeW = data.width > 0 ? data.width : 16;
  const safeH = data.height > 0 ? data.height : 9;
  const vbW = 1000;
  const still = data.focusPoints.length === 0;
  const vbH = still ? (vbW * safeH) / safeW : Math.max(100, Math.round(((1000 * safeH) / safeW) * 100) / 100);

  const frame = evaluateImageMotionAt(data, localTime, clipDuration);
  const cx = vbW / 2;
  const cy = vbH / 2;
  const clampZoom = Math.max(1, frame.zoom);
  const halfVisW = cx / clampZoom;
  const halfVisH = cy / clampZoom;
  const camX = Math.max(halfVisW, Math.min(vbW - halfVisW, frame.centerX * vbW));
  const camY = Math.max(halfVisH, Math.min(vbH - halfVisH, frame.centerY * vbH));

  const activePt = frame.activePoint;
  const showAnnotation = Boolean(activePt && frame.annotationOpacity > 0.01);

  let vx = cx;
  let vy = cy;
  if (activePt) {
    vx = cx + (activePt.x * vbW - camX) * frame.zoom;
    vy = cy + (activePt.y * vbH - camY) * frame.zoom;
  }

  const labelText = activePt?.label?.trim() ?? '';
  const ringR = Math.max(18, Math.min(vbW, vbH) * 0.042);
  const fontSize = Math.max(22, Math.min(30, vbW * 0.026));
  const pillH = fontSize * 1.75;
  const estCharW = fontSize * 0.92;
  const pillW = Math.min(vbW * 0.72, Math.max(110, labelText.length * estCharW + 34));
  const placeAbove = vy > vbH * 0.74;
  const padX = 16;
  const padY = 12;
  const rawPillY = placeAbove ? vy - ringR - pillH - 14 : vy + ringR + 14;
  const pillY = Math.max(padY, Math.min(Math.max(padY, vbH - pillH - padY), rawPillY));
  const pillX = Math.max(padX, Math.min(Math.max(padX, vbW - pillW - padX), vx - pillW / 2));

  return (
    <div
      className={'stage-image-motion' + (still ? ' stage-still-image' : '') + (className ? ' ' + className : '')}
      data-testid={testId}
      data-image-id={data.imageId}
      data-image-loaded={loadState}
      data-phase={frame.phase}
    >
      <svg
        className="stage-image-svg"
        viewBox={`0 0 ${vbW} ${vbH}`}
        preserveAspectRatio="xMidYMid meet"
        aria-label={data.displayName || '单图多焦点动效'}
      >
        <g transform={`translate(${cx} ${cy}) scale(${frame.zoom}) translate(${-camX} ${-camY})`}>
          <image
            href={imageUrl}
            x={0}
            y={0}
            width={vbW}
            height={vbH}
            preserveAspectRatio="none"
          />
        </g>

        {showAnnotation && activePt && (
          <g opacity={frame.annotationOpacity} className="im-annotation">
            {/* 底层暗底晕影与细框聚焦环 */}
            <circle
              cx={vx}
              cy={vy}
              r={ringR}
              fill="rgba(10, 12, 16, 0.18)"
              stroke="rgba(0, 0, 0, 0.65)"
              strokeWidth={5}
            />
            <circle
              cx={vx}
              cy={vy}
              r={ringR}
              fill="none"
              stroke="#ff8c2b"
              strokeWidth={2.5}
            />
            <circle cx={vx} cy={vy} r={4.5} fill="#ff8c2b" stroke="#0f1115" strokeWidth={1.5} />

            {labelText && (
              <g>
                <rect
                  x={pillX}
                  y={pillY}
                  width={pillW}
                  height={pillH}
                  rx={8}
                  fill="rgba(12, 14, 19, 0.86)"
                  stroke="rgba(255, 140, 43, 0.85)"
                  strokeWidth={1.8}
                />
                <text
                  x={pillX + pillW / 2}
                  y={pillY + pillH / 2}
                  fill="#f8fafc"
                  fontSize={fontSize}
                  fontWeight={600}
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {labelText}
                </text>
              </g>
            )}
          </g>
        )}
      </svg>
    </div>
  );
}
