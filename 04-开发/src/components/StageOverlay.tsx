import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { normalizeOverlayTransform, type OverlayTransform } from '../engine/overlayTransform';
import './stageOverlay.css';

interface Props {
  id: string;
  z: number;
  target: string;
  anchor: string;
  value: OverlayTransform;
  selected: boolean;
  onSelect?: () => void;
  onCommit?: (value: OverlayTransform) => void;
  children: ReactNode;
}

type Box = { left: number; top: number; width: number; height: number };
type Drag = {
  pointerId: number; startX: number; startY: number; width: number; height: number;
  original: OverlayTransform; next: OverlayTransform; centerX: number; centerY: number; resize: boolean;
};

export function StageOverlay({ id, z, target, anchor, value, selected, onSelect, onCommit, children }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const gesture = useRef<Drag>();
  const [draft, setDraft] = useState<OverlayTransform>();
  const [box, setBox] = useState<Box>();
  const transform = draft ?? value;
  const editable = Boolean(onSelect && onCommit);

  useLayoutEffect(() => {
    if (!editable || !root.current) return;
    const rootEl = root.current;
    let targets = Array.from(rootEl.querySelectorAll(target));
    function measure() {
      if (!targets.length) { setBox(undefined); return; }
      const parent = rootEl.getBoundingClientRect();
      const boxes = targets.map(element => element.getBoundingClientRect());
      const left = Math.min(...boxes.map(rect => rect.left));
      const top = Math.min(...boxes.map(rect => rect.top));
      const rect = {
        left, top,
        width: Math.max(...boxes.map(box => box.right)) - left,
        height: Math.max(...boxes.map(box => box.bottom)) - top,
      };
      if (!parent.width || !parent.height || !rect.width || !rect.height) return;
      const next = {
        left: (rect.left - parent.left) / parent.width * 100,
        top: (rect.top - parent.top) / parent.height * 100,
        width: rect.width / parent.width * 100,
        height: rect.height / parent.height * 100,
      };
      setBox(previous => previous && Object.keys(next).every(key =>
        Math.abs(next[key as keyof Box] - previous[key as keyof Box]) < .05) ? previous : next);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(rootEl);
    targets.forEach(element => observer.observe(element));
    const mutations = new MutationObserver(() => {
      const next = Array.from(rootEl.querySelectorAll(target));
      if (next.length === targets.length && next.every((element, index) => targets[index] === element)) return;
      targets.forEach(element => observer.unobserve(element));
      targets = next;
      targets.forEach(element => observer.observe(element));
      measure();
    });
    mutations.observe(rootEl, { childList: true, subtree: true });
    return () => { observer.disconnect(); mutations.disconnect(); };
  }, [editable, target, transform.x, transform.y, transform.scale, anchor, children]);

  function begin(event: PointerEvent<HTMLDivElement | HTMLButtonElement>, resize: boolean) {
    if (event.button !== 0 || !root.current || !box || !editable) return;
    event.stopPropagation();
    const rect = root.current.getBoundingClientRect();
    const centerX = rect.left + (box.left + box.width / 2) / 100 * rect.width;
    const centerY = rect.top + (box.top + box.height / 2) / 100 * rect.height;
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = {
      pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      width: rect.width, height: rect.height, centerX, centerY, resize,
      original: value, next: value,
    };
    onSelect?.();
  }

  function move(event: PointerEvent) {
    const drag = gesture.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.resize) {
      drag.next = normalizeOverlayTransform({
        ...drag.original, x: drag.original.x + dx / drag.width * 100, y: drag.original.y + dy / drag.height * 100,
      });
    } else {
      const x = drag.startX - drag.centerX;
      const y = drag.startY - drag.centerY;
      const radiusSquared = Math.max(64, x * x + y * y);
      drag.next = normalizeOverlayTransform({
        ...drag.original, scale: drag.original.scale * (1 + (dx * x + dy * y) / radiusSquared),
      });
    }
    setDraft(drag.next);
  }

  function finish(event: PointerEvent, commit: boolean) {
    const drag = gesture.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    gesture.current = undefined;
    setDraft(undefined);
    if (commit && (drag.next.x !== value.x || drag.next.y !== value.y || drag.next.scale !== value.scale)) {
      onCommit?.(drag.next);
    }
  }

  const location = box && { left: box.left + '%', top: box.top + '%', width: box.width + '%', height: box.height + '%' };
  return (
    <div className="stage-overlay" ref={root} style={{ zIndex: z }}
      onPointerMove={move} onPointerUp={event => finish(event, true)}
      onPointerCancel={event => finish(event, false)} onLostPointerCapture={event => finish(event, false)}>
      <div className="stage-overlay-content" style={{
        transformOrigin: anchor,
        transform: transform.x || transform.y || transform.scale !== 1
          ? 'translate(' + transform.x + '%, ' + transform.y + '%) scale(' + transform.scale + ')' : undefined,
      }}>
        {children}
      </div>
      {editable && location && (
        <div className={'stage-overlay-hit' + (selected ? ' is-selected' : '')} style={location}
          data-testid="stage-overlay-hit" data-overlay-id={id} onPointerDown={event => begin(event, false)}>
          {selected && ['nw','ne','sw','se'].map(corner => (
            <button key={corner} type="button" className={'preview-transform-corner corner-' + corner}
              style={{ left: corner.endsWith('w') ? 0 : '100%', top: corner.startsWith('n') ? 0 : '100%' }}
              aria-label="缩放选中元素" data-testid={'overlay-resize-' + corner}
              onPointerDown={event => begin(event, true)} />
          ))}
        </div>
      )}
    </div>
  );
}
