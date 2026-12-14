import { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Play } from 'lucide-react';
import { CAPTION_PRESETS, DEFAULT_CAPTION_STYLE, normalizeCaptionStyle, type CaptionPresetId, type CaptionStyle } from '../constants/captionStyles';
import { StageCaption } from './StageCaption';

const DEMO_SECONDS = 2.4;
const isTimed = (id: CaptionPresetId) => id === 'reveal-words' || id === 'follow-words';

export function CaptionStyles({ open, onToggle, value, onChange, timingBusy, canRefreshTiming, onRefreshTiming }: {
  open: boolean;
  onToggle: () => void;
  value?: CaptionStyle;
  onChange: (style: CaptionStyle) => void;
  timingBusy: boolean;
  canRefreshTiming: boolean;
  onRefreshTiming: () => void;
}) {
  const [preview, setPreview] = useState<{ id: CaptionPresetId }>();
  const [time, setTime] = useState(0);
  const style = normalizeCaptionStyle(value);
  const play = (id: CaptionPresetId) => {
    setTime(0);
    setPreview({ id });
  };
  useEffect(() => {
    if (!preview || !open) return;
    const start = performance.now();
    let animation = 0;
    const frame = (now: number) => {
      const seconds = (now - start) / 1000;
      setTime(Math.min(DEMO_SECONDS, seconds));
      if (seconds < DEMO_SECONDS) animation = requestAnimationFrame(frame);
    };
    animation = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(animation);
  }, [preview, open]);
  return (
    <section className="subtitle-style-section" data-testid="caption-styles">
      <h3 className="presets-heading">
        <button className="presets-toggle caption-library-heading" type="button" aria-controls="caption-style-settings"
          aria-expanded={open} onClick={() => { onToggle(); setPreview(undefined); }}>
          <span>字幕样式</span>
          <span className="presets-toggle-action">{open ? '收起' : CAPTION_PRESETS.length + ' 种'} {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
        </button>
      </h3>
      {open && <div id="caption-style-settings">
        <div className="caption-library-grid" role="group" aria-label="全部字幕样式">
          {CAPTION_PRESETS.map(preset => {
            const timed = isTimed(preset.id);
            const selected = style.preset === preset.id;
            const text = preset.id === 'reveal-words' ? '逐字弹出' : preset.id === 'follow-words' ? '跟读高亮' : 'Aa 字幕';
            return <button key={preset.id} className="caption-library-card" type="button" aria-label={preset.name}
              aria-pressed={selected} data-timed={timed || undefined} data-testid={'caption-style-' + preset.id}
              onMouseEnter={() => { if (timed) play(preset.id); }}
              onMouseLeave={() => { if (timed) setPreview(item => item?.id === preset.id ? undefined : item); }}
              onClick={() => { onChange({ ...style, preset: preset.id }); play(preset.id); }}>
              {timed && <span className="caption-library-motion" aria-hidden="true">动</span>}
              <div className="caption-library-sample" aria-hidden="true">
                <StageCaption text={text} style={{ ...style, preset: preset.id }}
                  localTime={preview?.id === preset.id ? time : timed ? (preset.id === 'reveal-words' ? 1.35 : 1.05) : 1}
                  duration={DEMO_SECONDS} aspectRatio="16:9" sample />
              </div>
              <span className="caption-library-name">{preset.name}</span>
              {selected && <span className="caption-library-check" aria-hidden="true"><Check size={9} strokeWidth={3} /></span>}
            </button>;
          })}
        </div>
        <div className="caption-library-controls">
          <button className="mini-btn" type="button" aria-label="播放字幕动效示例" onClick={() => play(style.preset)}>
            <Play size={12} /> 播放所选样式
          </button>
          {isTimed(style.preset) && <div className="caption-timing-note">
            新转写可按语音时间对齐，旧字幕按片段估算。
            {(timingBusy || canRefreshTiming) && <button className="mini-btn" type="button" disabled={timingBusy} onClick={onRefreshTiming}>
              {timingBusy ? '正在识别…' : '识别词级节奏'}
            </button>}
          </div>}
          <label className="subtitle-style-control">
            <span>字号 <strong>{style.scale}%</strong></span>
            <input type="range" aria-label="字幕字号" min={65} max={165} value={style.scale} onChange={event => onChange({ ...style, scale: Number(event.currentTarget.value) })} />
          </label>
          <label className="subtitle-style-control">
            <span>离底部 <strong>{style.bottom}%</strong></span>
            <input type="range" aria-label="字幕离底部" min={4} max={25} value={style.bottom} onChange={event => onChange({ ...style, bottom: Number(event.currentTarget.value) })} />
          </label>
          <div className="subtitle-style-footer">
            <span>应用到本项目全部字幕</span>
            <button type="button" className="mini-btn" onClick={() => { onChange(DEFAULT_CAPTION_STYLE); setPreview(undefined); }}>恢复默认</button>
          </div>
        </div>
      </div>}
    </section>
  );
}
