import { useRef, useState, type PointerEvent } from 'react';
import { ChevronRight, Palette, RotateCcw } from 'lucide-react';
import {
  COLOR_CONTROLS, CURVE_CHANNELS, MAX_CURVE_POINTS, MIN_CURVE_POINT_DISTANCE,
  normalizeColorGrade, sampleColorCurve, type ClipColorGrade, type CurveChannel, type CurvePoint,
} from '../engine/colorGrade';
import { ScrubNumber } from './ScrubNumber';

type GradeChange = (grade: ClipColorGrade) => void;
interface Props {
  value?: ClipColorGrade;
  onCommit: GradeChange;
  onPreview?: (grade: ClipColorGrade | null) => void;
}

const CHANNEL_NAMES: Record<CurveChannel,string> = { master:'总曲线', red:'红', green:'绿', blue:'蓝' };
const CHANNEL_COLORS: Record<CurveChannel,string> = { master:'#dbeafe', red:'#ff8585', green:'#76e4a7', blue:'#75baff' };
const PADDING = 12;
const WIDTH = 256;
const HEIGHT = 162;
const round = (n: number) => Math.round(n * 1000) / 1000;
const px = (n: number) => PADDING + WIDTH * n;
const py = (n: number) => PADDING + HEIGHT * (1 - n);
const unit = (n: number) => Math.max(0, Math.min(1, n));

function CurveEditor({ grade, onCommit, onPreview }: { grade: ClipColorGrade; onCommit: GradeChange; onPreview?: Props['onPreview'] }) {
  const [channel, setChannel] = useState<CurveChannel>('master');
  const [selected, setSelected] = useState(-1);
  const [draft, setDraft] = useState<CurvePoint[] | null>(null);
  const gesture = useRef<{ id: number; index: number; points: CurvePoint[]; changed: boolean } | null>(null);
  const points = draft ?? grade.curves[channel];
  const graph = sampleColorCurve(points, 65).map((y, i) => `${px(i / 64)},${py(y)}`).join(' ');
  const replace = (next: CurvePoint[]) => ({ ...grade, curves: { ...grade.curves, [channel]: next } });
  const toCurvePoint = (event: PointerEvent<SVGSVGElement>): CurvePoint => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - bounds.left) * (WIDTH + PADDING * 2) / bounds.width - PADDING;
    const y = (event.clientY - bounds.top) * (HEIGHT + PADDING * 2) / bounds.height - PADDING;
    return [unit(x / WIDTH), unit(1 - y / HEIGHT)];
  };
  const drawPoint = (value: CurvePoint, curve: CurvePoint[], index: number) => {
    const [x,y] = value;
    const safeX = index === 0 ? 0 : index === curve.length - 1 ? 1 :
      Math.max(curve[index - 1][0] + MIN_CURVE_POINT_DISTANCE + .001,
        Math.min(curve[index + 1][0] - MIN_CURVE_POINT_DISTANCE - .001, x));
    return curve.map((point,i) => i === index ? [round(safeX), round(unit(y))] as const : point);
  };
  const publishPreview = (next: CurvePoint[]) => {
    setDraft(next);
    onPreview?.(replace(next));
  };
  const finish = (event: PointerEvent<SVGSVGElement>, save: boolean) => {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    gesture.current = null;
    setDraft(null);
    onPreview?.(null);
    if (save && active.changed) onCommit(replace(active.points));
    else if (!save && active.index >= grade.curves[channel].length) setSelected(-1);
  };
  const removeSelected = () => {
    if (selected <= 0 || selected >= points.length - 1) return;
    onCommit(replace(points.filter((_,i) => i !== selected)));
    setSelected(-1);
  };

  return (
    <div className="curve-editor">
      <div className="grade-channel-row" role="group" aria-label="曲线通道">
        {CURVE_CHANNELS.map((value) => (
          <button key={value} type="button" className="mini-btn" aria-pressed={value === channel}
            data-testid={`grade-curve-${value}`} onClick={() => { setChannel(value); setSelected(-1); }}>
            <span className="grade-channel-dot" style={{ background: CHANNEL_COLORS[value] }} />
            {CHANNEL_NAMES[value]}
          </button>
        ))}
      </div>
      <svg
        className="grade-curve-plot"
        data-testid="grade-curve-plot"
        viewBox={`0 0 ${WIDTH + 2 * PADDING} ${HEIGHT + 2 * PADDING}`}
        tabIndex={0}
        aria-label={CHANNEL_NAMES[channel] + '，点击加点，拖动调整'}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          const [x,y] = toCurvePoint(event);
          const target = event.target as SVGElement;
          const indexAttr = target.getAttribute('data-index');
          let index = indexAttr === null ? -1 : Number(indexAttr);
          let next = points;
          const adding = index < 0;
          if (adding) {
            if (points.length >= MAX_CURVE_POINTS) return;
            index = points.findIndex(([anchor]) => anchor > x);
            if (index <= 0 || x - points[index - 1][0] <= MIN_CURVE_POINT_DISTANCE + .001 ||
                points[index][0] - x <= MIN_CURVE_POINT_DISTANCE + .001) return;
            next = [...points.slice(0, index), [round(x),round(y)], ...points.slice(index)];
          }
          setSelected(index);
          event.currentTarget.focus({preventScroll:true});
          event.currentTarget.setPointerCapture(event.pointerId);
          gesture.current = { id:event.pointerId,index,points:next,changed:adding };
          if (adding) publishPreview(next);
        }}
        onPointerMove={(event) => {
          const active=gesture.current;
          if (!active || active.id !== event.pointerId) return;
          const next=drawPoint(toCurvePoint(event),active.points,active.index);
          const [beforeX,beforeY]=active.points[active.index];
          if (next[active.index][0] === beforeX && next[active.index][1] === beforeY) return;
          active.points=next;
          active.changed=true;
          publishPreview(next);
        }}
        onPointerUp={(event) => finish(event,true)}
        onPointerCancel={(event) => finish(event,false)}
        onLostPointerCapture={(event) => finish(event,false)}
        onKeyDown={(event) => {
          if (selected < 0 || !points[selected] || event.altKey || event.metaKey || event.ctrlKey) return;
          if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault();
            removeSelected();
            return;
          }
          const dx=event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
          const dy=event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0;
          if (!dx && !dy) return;
          event.preventDefault();
          const step=event.shiftKey ? .05 : .01;
          const [x,y]=points[selected];
          onCommit(replace(drawPoint([x+dx*step,y+dy*step],points,selected)));
        }}
      >
        <rect x={PADDING} y={PADDING} width={WIDTH} height={HEIGHT} rx="3" className="curve-grid-bg" />
        {[.25,.5,.75].map((n) => (
          <g key={n} className="curve-grid-line">
            <line x1={px(n)} x2={px(n)} y1={py(0)} y2={py(1)} />
            <line x1={px(0)} x2={px(1)} y1={py(n)} y2={py(n)} />
          </g>
        ))}
        <line x1={px(0)} x2={px(1)} y1={py(0)} y2={py(1)} className="curve-original" />
        <polyline points={graph} fill="none" stroke={CHANNEL_COLORS[channel]} strokeWidth="2.25" />
        {points.map(([x,y],index) => (
          <g key={index}>
            <circle cx={px(x)} cy={py(y)} r="4.5" fill={selected===index ? CHANNEL_COLORS[channel] : '#121923'}
              stroke={CHANNEL_COLORS[channel]} strokeWidth="1.5" pointerEvents="none" />
            <circle cx={px(x)} cy={py(y)} r="9" fill="transparent" data-index={index}
              data-testid={`grade-curve-point-${index}`} className="curve-anchor" />
          </g>
        ))}
      </svg>
      <div className="grade-curve-actions">
        <span>{selected >= 0 && points[selected] ? `输入 ${Math.round(points[selected][0]*100)} · 输出 ${Math.round(points[selected][1]*100)}` : '点击加点，拖动调整'}</span>
        <button type="button" className="mini-btn" disabled={selected <= 0 || selected >= points.length - 1}
          onClick={removeSelected}>删除点</button>
      </div>
    </div>
  );
}

export function ColorGradePanel({ value, onCommit, onPreview }: Props) {
  const [section, setSection] = useState<'basic'|'curve'>('basic');
  const grade = normalizeColorGrade(value);
  return (
    <details className="clip-grade-panel" data-testid="color-grade-panel">
      <summary><Palette size={15} /> 调色 <ChevronRight size={13} className="grade-chevron" /></summary>
      <div className="clip-grade-content">
        <div className="grade-tabs" role="group" aria-label="调色设置">
          <button type="button" className="mini-btn" aria-pressed={section==='basic'} onClick={()=>setSection('basic')}>基础</button>
          <button type="button" data-testid="grade-curve-tab" className="mini-btn" aria-pressed={section==='curve'} onClick={()=>setSection('curve')}>曲线</button>
          <button type="button" className="mini-btn grade-reset" data-testid="grade-reset" onClick={()=>onCommit(normalizeColorGrade())}>
            <RotateCcw size={12} /> 恢复原色
          </button>
        </div>
        {section === 'basic' ? COLOR_CONTROLS.map(({key,label,min,max}) => (
          <ScrubNumber key={key} label={label} value={grade[key]} min={min} max={max}
            step={1} decimals={0} pixelsPerStep={2} suffix="" testId={`grade-${key}`}
            onCommit={(next) => onCommit({...grade,[key]:next})}
            onPreview={(next) => onPreview?.(next === null ? null : {...grade,[key]:next})} />
        )) : <CurveEditor grade={grade} onCommit={onCommit} onPreview={onPreview} />}
      </div>
    </details>
  );
}
