import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Play } from 'lucide-react';
import { VIDEO_TRANSITIONS, transitionFrame, type VideoTransitionId } from '../engine/videoTransitions';
import './transitionStyles.css';

export function TransitionStyles({ open, onToggle, cut, onApply }: {
  open: boolean; onToggle: () => void; cut?: number; onApply: (preset: VideoTransitionId) => void;
}) {
  const [choice, setChoice] = useState<VideoTransitionId>('push-in');
  const [run, setRun] = useState(0);
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    if (!open || !run) return;
    const startedAt = performance.now();
    let tick: number;
    function frame(now: number) {
      const p = Math.max(0, Math.min(1, (now - startedAt - 160) / 850));
      setProgress(p);
      if (p < 1) tick = requestAnimationFrame(frame);
    }
    tick = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(tick);
  }, [open, run]);
  const motion = transitionFrame(choice, progress);
  return (
    <section className="subtitle-style-section" data-testid="transition-library">
      <h3 className="presets-heading">
        <button type="button" className="presets-toggle caption-library-heading" aria-expanded={open}
          aria-controls="transition-library-body" onClick={onToggle}>
          <span>转场</span>
          <span className="presets-toggle-action">{open ? '收起' : VIDEO_TRANSITIONS.length + ' 种'} {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
        </button>
      </h3>
      {open && <div id="transition-library-body" className="title-library-body">
        <div className="transition-demo" data-testid="transition-demo" data-preset={choice}>
          <div className="transition-demo-shot transition-demo-first" style={{
            scale: String(motion.outgoing.scale), filter: 'blur(' + motion.outgoing.blur + 'cqw)',
          }} />
          <div className="transition-demo-shot transition-demo-second" style={{
            scale: String(motion.incoming.scale), opacity: motion.incoming.opacity,
            filter: 'blur(' + motion.incoming.blur + 'cqw)',
            clipPath: 'inset(0 0 0 ' + ((1 - motion.incoming.reveal) * 100) + '%)',
          }} />
          {motion.light > 0 && <div className="transition-light" style={{ opacity: motion.light }} />}
          <button type="button" className="mini-btn title-replay" aria-label="播放转场预览"
            onClick={() => { setProgress(0); setRun(run + 1); }}><Play size={14} /></button>
        </div>
        <div className="title-library-choices" role="group" aria-label="转场模板">
          {VIDEO_TRANSITIONS.map(preset => (
            <button type="button" key={preset.id} className="mini-btn" aria-pressed={choice === preset.id}
              onClick={() => { setChoice(preset.id); setProgress(0); setRun(run + 1); }}>{preset.label}</button>
          ))}
        </div>
        <button type="button" className="mini-btn primary title-insert" disabled={cut === undefined}
          onClick={() => onApply(choice)}>应用到接点{cut !== undefined && ' · ' + cut.toFixed(2) + ' 秒'}</button>
        {cut === undefined && <div className="seg-note">将游标移到两段相接的视频附近。</div>}
      </div>}
    </section>
  );
}
