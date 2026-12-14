import { useRef } from 'react';

function changeTimelineHeight(separator: HTMLDivElement, desired: number, onResize: (height: number) => void) {
  const available = (separator.parentElement?.clientHeight ?? 480) - separator.offsetHeight;
  const maximum = Math.max(120, available - 110);
  const minimum = Math.min(150, maximum);
  onResize(Math.round(Math.max(minimum, Math.min(maximum, desired))));
}

export function TimelineSplitter({ onResize }: { onResize: (height: number) => void }) {
  const drag = useRef<{ pointerId: number; y: number; height: number } | null>(null);
  const height = (element: HTMLDivElement) => element.nextElementSibling?.getBoundingClientRect().height ?? 270;
  return (
    <div
      className="timeline-splitter"
      data-testid="timeline-splitter"
      role="separator"
      aria-label="调整预览与时间轴大小"
      aria-orientation="horizontal"
      tabIndex={0}
      title="上下拖动，调整预览和时间轴大小"
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        const element = event.currentTarget;
        drag.current = { pointerId: event.pointerId, y: event.clientY, height: height(element) };
        element.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const active = drag.current;
        if (active?.pointerId === event.pointerId) changeTimelineHeight(event.currentTarget, active.height + active.y - event.clientY, onResize);
      }}
      onPointerUp={event => { if (drag.current?.pointerId === event.pointerId) drag.current = null; }}
      onPointerCancel={event => { if (drag.current?.pointerId === event.pointerId) drag.current = null; }}
      onLostPointerCapture={event => { if (drag.current?.pointerId === event.pointerId) drag.current = null; }}
      onKeyDown={event => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        changeTimelineHeight(event.currentTarget, height(event.currentTarget) + (event.key === 'ArrowUp' ? 32 : -32), onResize);
      }}
    ><span /></div>
  );
}
