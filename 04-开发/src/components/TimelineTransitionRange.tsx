import { useRef, useState, type PointerEvent } from 'react';
import { MIN_TRANSITION_SECONDS, resizeTransitionSeconds, TRANSITION_STEP, transitionPreset,
  type TransitionRange, type VideoTransition } from '../engine/videoTransitions';
import './timelineTransitionRange.css';

type Edge = 'left' | 'right';

interface Props {
  range: TransitionRange;
  center: number;
  top: number;
  pixelsPerSecond: number;
  scrollLeft: () => number;
  selected: boolean;
  onSelect: () => void;
  onCommit: (value: VideoTransition) => void;
}

export function TimelineTransitionRange({ range, center, top, pixelsPerSecond, scrollLeft, selected, onSelect, onCommit }: Props) {
  const [draft, setDraft] = useState<number>();
  const active = useRef<{ pointer: number; x: number; scroll: number; edge: Edge; seconds: number; next: number }>();
  const seconds = draft ?? range.seconds;
  const width = seconds * pixelsPerSecond;
  const label = transitionPreset(range.spec.id).label;
  const time = Number(seconds.toFixed(2)) + ' 秒';

  function commit(next: number) {
    const value = resizeTransitionSeconds(next, range.maxSeconds);
    if (value !== range.seconds) onCommit({ ...range.spec, seconds: value });
  }

  function begin(event: PointerEvent<HTMLButtonElement>, edge: Edge) {
    if (!event.isPrimary || event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    active.current = { pointer: event.pointerId, x: event.clientX, scroll: scrollLeft(), edge, seconds: range.seconds, next: range.seconds };
    onSelect();
    setDraft(range.seconds);
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const drag = active.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    event.stopPropagation();
    const direction = drag.edge === 'left' ? -1 : 1;
    const change = (event.clientX - drag.x + scrollLeft() - drag.scroll) * direction * (range.anchored ? 1 : 2);
    drag.next = resizeTransitionSeconds(drag.seconds + change / pixelsPerSecond, range.maxSeconds);
    setDraft(drag.next);
  }

  function finish(event: PointerEvent<HTMLButtonElement>, save: boolean) {
    const drag = active.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    event.stopPropagation();
    active.current = undefined;
    setDraft(undefined);
    if (save) commit(drag.next);
  }

  return (
    <div className="tl-transition-range" data-testid="clip-transition-marker" data-transition-clip={range.to.id}
      data-seconds={seconds} data-selected={selected || undefined}
      style={{ left: range.anchored ? center : center - width / 2, top, width }}
      title={label + ' · ' + time}>
      <span className="tl-transition-fill" aria-hidden="true" />
      <span className="tl-transition-midpoint" aria-hidden="true" style={range.anchored ? { left: 0 } : undefined} />
      <span className="tl-transition-duration" aria-hidden="true">{time}</span>
      {(['left', 'right'] as const).filter(edge => !range.anchored || edge === 'right').map(edge => (
        <button type="button" key={edge} className="tl-transition-handle" data-edge={edge}
          role="slider" aria-label={label + (edge === 'left' ? '左边缘' : '右边缘')}
          aria-valuemin={MIN_TRANSITION_SECONDS} aria-valuemax={range.maxSeconds} aria-valuenow={seconds} aria-valuetext={time}
          title={label + ' · ' + time + ' · 拖动改变时长'} data-testid={'transition-edge-' + edge}
          onPointerDown={event => begin(event, edge)} onPointerMove={move}
          onPointerUp={event => finish(event, true)} onPointerCancel={event => finish(event, false)}
          onLostPointerCapture={event => finish(event, false)}
          onKeyDown={event => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            event.stopPropagation();
            const extendsRange = (event.key === 'ArrowRight') === (edge === 'right');
            onSelect();
            commit(seconds + (extendsRange ? TRANSITION_STEP : -TRANSITION_STEP));
          }} />
      ))}
    </div>
  );
}
