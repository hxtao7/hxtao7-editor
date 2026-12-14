import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { X } from 'lucide-react';
import { containedVideoBox, DEFAULT_SCREEN_FOCUS, readScreenFocus, type ScreenFocus } from '../engine/screenFocus';

const DEFAULTS_KEY = 'hxtao7-click-focus-defaults';

interface Props {
  url: string;
  label: string;
  start: number;
  end: number;
  initialTime: number;
  current?: ScreenFocus;
  onClose: () => void;
  onSave: (focus: ScreenFocus) => void;
}

function initialFocus(p: Props): ScreenFocus {
  if (p.current) return { ...p.current, sourceTime: Math.max(p.start, Math.min(p.end, p.current.sourceTime)) };
  const point = { x: .5, y: .5, sourceTime: p.initialTime };
  try {
    const previous = JSON.parse(localStorage.getItem(DEFAULTS_KEY) ?? 'null');
    return readScreenFocus({ ...DEFAULT_SCREEN_FOCUS, ...previous, ...point }) ?? { ...DEFAULT_SCREEN_FOCUS, ...point };
  } catch {
    return { ...DEFAULT_SCREEN_FOCUS, ...point };
  }
}

export function ScreenFocusEditor(p: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [draft, setDraft] = useState(() => initialFocus(p));
  const [pointChosen, setPointChosen] = useState(Boolean(p.current));
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [box, setBox] = useState({ x: 0, y: 0, width: 1, height: 1 });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const close = useRef(p.onClose);
  close.current = p.onClose;

  const seek = () => {
    if (video.current?.readyState) video.current.currentTime = draft.sourceTime;
  };
  useLayoutEffect(seek, [draft.sourceTime]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function pick(event: MouseEvent<HTMLButtonElement>) {
    if (!ready) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width - box.x) / box.width;
    const y = ((event.clientY - rect.top) / rect.height - box.y) / box.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    setDraft(current => ({ ...current, x, y }));
    setPointChosen(true);
  }

  function apply() {
    const focus = readScreenFocus(draft);
    if (!ready || !pointChosen || !focus) return;
    if (saveAsDefault) {
      try {
        const { zoom, lead, hold, release, ripple } = focus;
        localStorage.setItem(DEFAULTS_KEY, JSON.stringify({ zoom, lead, hold, release, ripple }));
      } catch {
        setError('本机无法保存默认参数。取消勾选后可应用到当前片段。');
        return;
      }
    }
    p.onSave(focus);
  }

  const controls = [
    { key: 'zoom', label: '放大倍率', min: 1, max: 2.5, step: .01, unit: '×' },
    { key: 'lead', label: '推进时长', min: .1, max: 2, step: .05, unit: '秒' },
    { key: 'hold', label: '停留时长', min: 0, max: 6, step: .05, unit: '秒' },
    { key: 'release', label: '拉回时长', min: .1, max: 2, step: .05, unit: '秒' },
  ] as const;

  return (
    <div className="screen-focus-backdrop">
      <section className="screen-focus-dialog" role="dialog" aria-modal="true"
        aria-labelledby="screen-focus-title" data-testid="screen-focus-editor">
        <header>
          <div><h2 id="screen-focus-title">点击推进</h2><span>{p.label}</span></div>
          <button type="button" className="mini-btn" aria-label="关闭" onClick={p.onClose}><X size={17} /></button>
        </header>
        <div className="screen-focus-editor-content">
          <div>
            <button type="button" className="screen-focus-picker" aria-label="选择点击位置" onClick={pick}
              data-testid="screen-focus-picker">
              <video ref={video} src={p.url} muted playsInline preload="auto"
                onLoadedMetadata={event => {
                  const { videoWidth, videoHeight } = event.currentTarget;
                  if (videoWidth && videoHeight) setBox(containedVideoBox(16 / 9, videoWidth / videoHeight));
                  seek();
                }} onLoadedData={() => setReady(true)} onError={() => setError('无法读取录屏。请重新关联或导入素材。')} />
              {pointChosen && <span className="screen-focus-target" aria-hidden="true"
                style={{ left: `${100 * (box.x + draft.x * box.width)}%`, top: `${100 * (box.y + draft.y * box.height)}%` }} />}
            </button>
            <label className="screen-focus-scrub">
              <span>点击帧 <output>{(draft.sourceTime - p.start).toFixed(2)} 秒</output></span>
              <input type="range" min={p.start} max={p.end} step=".01" value={draft.sourceTime}
                aria-label="点击帧" data-testid="screen-focus-time"
                onChange={event => setDraft(current => ({ ...current, sourceTime: Number(event.target.value) }))} />
            </label>
          </div>
          <div className="screen-focus-settings">
            <p>定位到鼠标点击的那一帧，再点预览中的目标位置。</p>
            {controls.map(({ key, label, min, max, step, unit }) => (
              <label key={key}>{label} <output>{draft[key].toFixed(2)} {unit}</output>
                <input type="range" aria-label={label} data-testid={`screen-focus-${key}`} min={min} max={max} step={step}
                  value={draft[key]} onChange={event => setDraft(current => ({ ...current, [key]: Number(event.target.value) }))} />
              </label>
            ))}
            <label className="screen-focus-check"><input type="checkbox" checked={draft.ripple}
              onChange={event => setDraft(current => ({ ...current, ripple: event.target.checked }))} /> 点击波纹</label>
            <label className="screen-focus-check"><input type="checkbox" checked={saveAsDefault}
              onChange={event => setSaveAsDefault(event.target.checked)} /> 保存效果参数为默认值</label>
          </div>
        </div>
        <footer>
          {error && <p role="alert">{error}</p>}
          <button type="button" className="mini-btn" onClick={p.onClose}>取消</button>
          <button type="button" className="mini-btn primary" disabled={!ready || !pointChosen}
            data-testid="screen-focus-apply" onClick={apply}>应用到片段</button>
        </footer>
      </section>
    </div>
  );
}
