import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Play, Plus } from 'lucide-react';
import { isSubjectTitle, TITLE_STYLES, titlePreset, type TitleStyle } from '../engine/titleStyles';
import { TitleStage } from './TitleStage';

export function TitleStyles({ open, onToggle, onInsert, preparing }: {
  open: boolean; onToggle: () => void; onInsert: (style: TitleStyle, duration: number) => void; preparing?: boolean;
}) {
  const [selected, setSelected] = useState(0);
  const [run, setRun] = useState(0);
  const [time, setTime] = useState(.85);
  const preset = TITLE_STYLES[selected];
  const style = titlePreset(preset.id);
  const sampleVideo = useRef<HTMLVideoElement>(null);
  const subject = isSubjectTitle(preset.id);

  useEffect(() => {
    if (!open || !run) return;
    if (subject) {
      const video = sampleVideo.current;
      if (video) {
        video.currentTime = 0;
        void video.play().catch(() => undefined);
      }
      return;
    }
    let animation: number;
    const start = performance.now();
    function frame(now: number) {
      const seconds = Math.min((now - start) / 1000, preset.duration);
      setTime(seconds === preset.duration ? preset.duration * .75 : seconds);
      if (seconds < preset.duration) animation = requestAnimationFrame(frame);
    }
    animation = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(animation);
  }, [preset, open, run, subject]);

  return (
    <section className="subtitle-style-section" data-testid="title-styles">
      <h3 className="presets-heading">
        <button className="presets-toggle caption-library-heading" type="button"
          aria-controls="title-style-library" aria-expanded={open} onClick={onToggle}>
          <span>标题样式</span>
          <span className="presets-toggle-action">{open ? '收起' : TITLE_STYLES.length + ' 种'} {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
        </button>
      </h3>
      {open && <div id="title-style-library" className="title-library-body">
        <div className="title-library-preview">
          {subject
            ? <video key={preset.id} ref={sampleVideo} className="title-library-video" src={'/api/template-demos/' + preset.id}
              muted playsInline preload="auto" onEnded={event => { event.currentTarget.currentTime = 2.35; }} />
            : <TitleStage style={style} time={time} duration={preset.duration} sample />}
          <button type="button" className="mini-btn title-replay" aria-label="播放标题样片"
            onClick={() => setRun(number => number + 1)}><Play size={14} /></button>
        </div>
        <div className="title-library-choices" role="group" aria-label="标题模板">
          {TITLE_STYLES.map((item, index) => (
            <button type="button" key={item.id} className="mini-btn" aria-pressed={preset.id === item.id}
              onClick={() => { setSelected(index); setRun(number => number + 1); }}>
              {item.name}
            </button>
          ))}
        </div>
        <button type="button" className="mini-btn title-insert" disabled={preparing} onClick={() => onInsert(style, preset.duration)}>
          <Plus size={14} /> {preparing ? '生成人物遮罩中…' : '插入到游标'}
        </button>
      </div>}
    </section>
  );
}
