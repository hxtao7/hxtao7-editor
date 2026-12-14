import { useEffect, useRef } from 'react';
import { ChevronRight, ScanFace } from 'lucide-react';
import { normalizePortraitRetouch, PORTRAIT_CONTROLS, type PortraitRetouch } from '../engine/portraitRetouch';
import { ScrubNumber } from './ScrubNumber';

interface Props {
  value?: PortraitRetouch;
  onCommit: (value: PortraitRetouch) => void;
  onPreview: (value: PortraitRetouch | null) => void;
}

export function PortraitRetouchPanel({ value, onCommit, onPreview }: Props) {
  const settings = normalizePortraitRetouch(value);
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  useEffect(() => () => previewRef.current(null), []);

  function adjusted(key: typeof PORTRAIT_CONTROLS[number]['key'], strength: number): PortraitRetouch {
    return { ...settings, [key]: strength, enabled: true };
  }

  return (
    <details className="clip-grade-panel" data-testid="portrait-panel">
      <summary><ScanFace size={15} /> 人像美化 <ChevronRight size={13} className="grade-chevron" /></summary>
      <div className="clip-grade-content">
        {PORTRAIT_CONTROLS.map(({ key, label }) => (
          <ScrubNumber key={key} label={label} value={settings[key]} min={0} max={100}
            step={1} decimals={0} pixelsPerStep={2} suffix="%" testId={'portrait-' + key}
            onCommit={(strength) => onCommit(adjusted(key, strength))}
            onPreview={(strength) => onPreview(strength === null ? null : adjusted(key, strength))} />
        ))}
      </div>
    </details>
  );
}
