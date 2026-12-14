import type { CSSProperties } from 'react';
import './titleStyles.css';
import { easeTitle, isSubjectTitle, titleProgress, type TitleStyle } from '../engine/titleStyles';

// Motion patterns adapted from the Apache-2.0 HyperFrames registry by HeyGen.
export function TitleStage({ style, time, duration, sample = false, foreground = false }: {
  style: TitleStyle; time: number; duration: number; sample?: boolean; foreground?: boolean;
}) {
  const phase = titleProgress(time / Math.max(.01, duration));
  const entry = easeTitle(phase / .18);
  const opacity = titleProgress((1 - phase) / .1);
  const line = easeTitle((phase - .14) / .18);
  const swap = easeTitle((phase - .43) / .17);
  const markerIndex = style.emphasis ? style.text.indexOf(style.emphasis) : -1;
  const marker = easeTitle((phase - .24) / .22);
  const vars = { '--title-accent': style.accent, opacity } as CSSProperties;
  const subject = isSubjectTitle(style.id);
  const keyEntry = easeTitle(time / .28);
  const unitEntry = easeTitle((time - Math.min(.34, duration * .24)) / .24);

  return (
    <div className="title-stage" data-position={style.position} data-style={style.id}
      style={vars} data-testid={sample ? 'title-sample' : 'stage-title'} aria-hidden={sample || undefined}>
      {subject && !foreground && (
        <div className="title-subject">
          {style.id === 'subject-planes' && style.emphasis && (
            <span className="title-subject-outline" style={{ opacity: keyEntry * .82 }}>{style.emphasis}</span>
          )}
          <span className="title-subject-key" style={{ opacity: keyEntry, transform: 'translateY(' + (1 - keyEntry) * 42 + '%)' }}>{style.text}</span>
          {style.id !== 'subject-planes' && style.secondary && (
            <span className="title-subject-unit" style={{ opacity: unitEntry, transform: 'translateX(' + (1 - unitEntry) * 20 + '%)' }}>{style.secondary}</span>
          )}
        </div>
      )}
      {foreground && style.secondary && <div className="title-subject">
        <span className="title-subject-badge" style={{ opacity: unitEntry, transform: 'translateX(' + (1 - unitEntry) * 18 + '%)' }}>{style.secondary}</span>
      </div>}
      {style.id === 'mask-reveal' && (
        <div className="title-mask">
          <div style={{ clipPath: 'inset(0 ' + (1 - entry) * 100 + '% 0 0)' }}>{style.text}</div>
          {entry < .999 && <i style={{ left: entry * 100 + '%', opacity: Math.min(1, entry * 7, (1 - entry) * 14) }} />}
        </div>
      )}
      {style.id === 'line-swap' && (
        <div className="title-swap" style={{ opacity: entry }}>
          <div style={{ transform: 'translateY(' + -swap * 105 + '%)' }}>{style.text}</div>
          <div style={{ transform: 'translateY(' + (1 - swap) * 105 + '%)' }}>{style.secondary}</div>
        </div>
      )}
      {style.id === 'marker-highlight' && (
        <div className="title-marker" style={{ opacity: entry, transform: 'translateY(' + (1 - entry) * 14 + '%)' }}>
          {markerIndex === -1 ? style.text : <>
            {style.text.slice(0, markerIndex)}
            <span>{style.emphasis}<i style={{ transform: 'scaleX(' + marker + ') rotate(-2deg)' }} /></span>
            {style.text.slice(markerIndex + style.emphasis.length)}
          </>}
        </div>
      )}
      {style.id === 'dark-card' && (
        <div className="title-dark-card" style={{ opacity: entry, transform: 'translateY(' + (1 - entry) * 42 + '%)' }}>
          <div>{style.text}</div>
          {style.secondary && <small>{style.secondary}</small>}
          <i style={{ transform: 'scaleX(' + line + ')' }} />
        </div>
      )}
    </div>
  );
}
