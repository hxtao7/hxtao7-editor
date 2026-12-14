import { useRef, useState, type PointerEvent } from 'react';
import { ArrowLeftRight } from 'lucide-react';

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  decimals: number;
  pixelsPerStep: number;
  suffix: string;
  testId: string;
  onCommit: (value: number) => void;
  onPreview?: (value: number | null) => void;
}

type Drag = { id: number; startX: number; base: number; value: number; moved: boolean };

export function ScrubNumber({ label, value, min, max, step, decimals, pixelsPerStep, suffix, testId, onCommit, onPreview }: Props) {
  const drag = useRef<Drag | null>(null);
  const cancelledEdit = useRef(false);
  const [scrubbed, setScrubbed] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const normalize = (number: number) => Math.min(max, Math.max(min, Number(number.toFixed(decimals))));
  const commit = (next: number) => { if (next !== value) onCommit(next); };

  const finish = (event: PointerEvent<HTMLButtonElement>, apply: boolean) => {
    const session = drag.current;
    if (!session || event.pointerId !== session.id) return;
    drag.current = null;
    setScrubbed(null);
    onPreview?.(null);
    if (!apply) return;
    if (session.moved) commit(session.value);
    else {
      cancelledEdit.current = false;
      setEditing(true);
    }
  };

  return (
    <div className="scrub-number">
      <span>{label}</span>
      {editing ? (
        <input
          type="number"
          autoFocus
          aria-label={label}
          min={min}
          max={max}
          step={step}
          data-testid={testId + '-input'}
          defaultValue={value}
          onFocus={(event) => event.currentTarget.select()}
          onBlur={(event) => {
            const next = event.currentTarget.valueAsNumber;
            setEditing(false);
            if (!cancelledEdit.current && Number.isFinite(next)) commit(normalize(next));
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              cancelledEdit.current = true;
              event.currentTarget.blur();
            }
            if (event.key === 'Enter') {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
      ) : (
        <button
          type="button"
          className="scrub-value"
          role="spinbutton"
          aria-label={label}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={scrubbed ?? value}
          title="左右拖动调整 · 单击输入具体数值"
          data-testid={testId}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { id: event.pointerId, startX: event.clientX, base: value, value, moved: false };
          }}
          onPointerMove={(event) => {
            const session = drag.current;
            if (!session || event.pointerId !== session.id) return;
            const delta = event.clientX - session.startX;
            if (!session.moved && Math.abs(delta) < 4) return;
            session.moved = true;
            session.value = normalize(session.base + Math.round(delta / pixelsPerStep) * step);
            setScrubbed(session.value);
            onPreview?.(session.value);
          }}
          onPointerUp={(event) => finish(event, true)}
          onPointerCancel={(event) => finish(event, false)}
          onLostPointerCapture={(event) => finish(event, false)}
          onKeyDown={(event) => {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              cancelledEdit.current = false;
              setEditing(true);
              return;
            }
            const direction = ['ArrowRight', 'ArrowUp'].includes(event.key) ? 1 :
              ['ArrowLeft', 'ArrowDown'].includes(event.key) ? -1 : 0;
            if (direction) {
              event.preventDefault();
              commit(normalize(value + step * direction));
            }
          }}
        >
          <span>{Number((scrubbed ?? value).toFixed(decimals))}{suffix}</span>
          <ArrowLeftRight aria-hidden="true" size={15} />
        </button>
      )}
    </div>
  );
}
