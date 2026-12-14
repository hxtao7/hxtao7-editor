import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye, EyeOff, LockKeyhole, LockKeyholeOpen, Magnet, Maximize2, Monitor, Scissors, SkipBack, Trash2, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import type { MediaAsset, ScreenRecording, TimelineClip } from '../types';
import { canSplitTimelineClip, canTrimClipLeft, clampClipStart, getLeftTrim, getRightTrimDuration } from '../engine/projectState';
import { clampLaneMove, clipPlaybackRate, DEFAULT_TIMELINE_LANES, findTimelineSnap, getTimelineLane, MAX_TIMELINE_LANE, type TimelinePositions } from '../engine/timelineEditing';
import { screenFocusCue, screenFocusPoints } from '../engine/screenFocus';
import { evaluateScreenGapCoverage } from '../engine/screenRecording';
import { fmtTime, fmtFrameTime } from '../engine/media';
import { transitionRanges } from '../engine/videoTransitions';
import { TimelineTransitionRange } from './TimelineTransitionRange';
import { assessRound, type TimelineRound } from '../engine/timelineRoundReview';
import { TimelineRoundReview } from './TimelineRoundReview';
import { TimelineSpeechText } from './TimelineSpeechText';
import type { SpeechAnchor, SpeechToken } from '../engine/speechAnchors';
import { EXPORT_FPS, findVisualGaps, formatVisualGap } from '../engine/exportClient';

interface Props {
  clips: TimelineClip[];
  assets: MediaAsset[];
  screenRecordings: ScreenRecording[];
  total: number;
  playhead: number;
  pps: number;
  selectedIds: string[];
  height: number | undefined;
  highlightId: string | null;
  canUndo: boolean;
  round: TimelineRound | null;
  speechTokens: SpeechToken[];
  projectEpoch: number;
  onBindSpeech: (anchor: SpeechAnchor | null) => void;
  onUndoRound: () => void;
  onSeekRound: (time: number, id?: string, keepSelection?: boolean) => void;
  isRecordingBusy: boolean;
  onPps: (n: number) => void;
  onSeek: (t: number) => void;
  onSelectMany: (ids: string[]) => void;
  onCommitClip: (id: string, patch: Pick<Partial<TimelineClip>, 'start' | 'duration' | 'transitionIn'>) => void;
  onCommitMove: (positions: TimelinePositions) => void;
  onCommitCopy: (positions: TimelinePositions) => void;
  onTrimLeft: (id: string, start: number) => void;
  onTrimRight: (id: string, duration: number) => void;
  onSplit: (id: string) => void;
  onDelete: (ids: string[]) => void;
  onSetClipFlag: (ids: string[], flag: 'locked' | 'disabled', value: boolean) => void;
  onUndoApply: () => void;
  onRecordGap: (clip: TimelineClip) => void;
  onImportFiles: (files: File[], time: number, lane?: number) => void;
  importingFiles: boolean;
}

const RULER_INSET = 16;
const RULER_HEIGHT = 22;
const LANE_HEIGHT = 34;
const DRAG_THRESHOLD_PX = 4;
const MIN_PPS = 1;
const MAX_PPS = 100;
const clampZoom = (n: number) => Math.min(MAX_PPS, Math.max(MIN_PPS, Math.round(n)));
type Point = { x: number; y: number };
type SelectionRect = { left: number; top: number; width: number; height: number };
type BackgroundDrag = { pointerId: number; start: Point; seekOffset: number | null; moved: boolean; baseIds: string[] };


interface DragSession {
  clipId: string;
  mode: 'move' | 'resize' | 'trim-left';
  copying: boolean;
  pointerId: number;
  startX: number;
  startY: number;
  scrollLeft: number;
  scrollTop: number;
  snapTargets: number[];
  origStart: number;
  origDuration: number;
  hasMoved: boolean;
  latestStart: number;
  latestDuration: number;
  laneDelta: number;
  clip: TimelineClip;
  members: TimelineClip[];
  earliestStart: number;
}

function Wave({ clip, assets, duration }: { clip: TimelineClip; assets: MediaAsset[]; duration: number }) {
  const a = assets.find((x) => x.id === clip.assetId);
  if (!a || !a.waveform.length || !a.duration) return null;
  const from = Math.floor(((clip.sourceStart ?? 0) / a.duration) * a.waveform.length);
  const to = Math.max(from + 1, Math.floor((((clip.sourceStart ?? 0) + duration * clipPlaybackRate(clip)) / a.duration) * a.waveform.length));
  const bars = a.waveform.slice(from, to);
  const w = bars.length;
  return (
    <svg className="wave" viewBox={`0 0 ${w} 2`} preserveAspectRatio="none">
      {bars.map((v, i) => (
        <rect key={i} x={i + 0.15} y={1 - v} width={0.7} height={v * 2} />
      ))}
    </svg>
  );
}

export function Timeline(p: Props) {
  const section = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [clipMenu, setClipMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!clipMenu || !menu) return;
    menu.style.left = Math.max(8, Math.min(clipMenu.x, window.innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(clipMenu.y, window.innerHeight - menu.offsetHeight - 8)) + 'px';
    menu.querySelector('button')?.focus({ preventScroll: true });
  }, [clipMenu]);
  useEffect(() => {
    if (!clipMenu) return;
    const close = () => setClipMenu(null);
    const closeOutside = (event: Event) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) close();
    };
    window.addEventListener('pointerdown', closeOutside, true);
    window.addEventListener('scroll', closeOutside, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', closeOutside, true);
      window.removeEventListener('scroll', closeOutside, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [clipMenu]);
  const scroller = useRef<HTMLDivElement>(null);
  const scrollAfterZoom = useRef<{ pps: number; left: number } | null>(null);
  const zoomState = useRef({ pps: p.pps, onPps: p.onPps });
  zoomState.current = { pps: p.pps, onPps: p.onPps };
  useLayoutEffect(() => {
    const pending = scrollAfterZoom.current;
    if (pending?.pps === p.pps && scroller.current) {
      scroller.current.scrollLeft = pending.left;
      scrollAfterZoom.current = null;
    }
  }, [p.pps]);
  useEffect(() => {
    const timeline = section.current;
    if (!timeline) return;
    const wheelZoom = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const panel = scroller.current;
      if (!panel || event.deltaY === 0) return;
      const pending = scrollAfterZoom.current;
      const current = pending?.pps ?? zoomState.current.pps;
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1);
      const factor = Math.exp(-Math.max(-280, Math.min(280, delta)) * .002);
      const rounded = clampZoom(current * factor);
      const next = rounded === current ? clampZoom(current - Math.sign(delta)) : rounded;
      if (next === current) return;
      const bounds = panel.getBoundingClientRect();
      const x = Math.max(0, Math.min(bounds.width, event.clientX - bounds.left) - RULER_INSET);
      const previousLeft = pending?.left ?? panel.scrollLeft;
      const timeUnderPointer = (previousLeft + x) / current;
      scrollAfterZoom.current = { pps: next, left: Math.max(0, timeUnderPointer * next - x) };
      zoomState.current.onPps(next);
    };
    timeline.addEventListener('wheel', wheelZoom, { passive: false });
    return () => timeline.removeEventListener('wheel', wheelZoom);
  }, []);
  const playheadDrag = useRef<{ pointerId: number; offset: number } | null>(null);
  const backgroundDrag = useRef<BackgroundDrag | null>(null);
  const [marquee, setMarquee] = useState<SelectionRect | null>(null);
  const [showVisualCheck, setShowVisualCheck] = useState(false);
  const visualGaps = useMemo(() => showVisualCheck
    ? findVisualGaps({clips:p.clips, assets:p.assets, screenRecordings:p.screenRecordings}) : [],
    [showVisualCheck, p.clips, p.assets, p.screenRecordings]);
  const [fileDrag, setFileDrag] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [snapGuide, setSnapGuide] = useState<number | null>(null);
  const dragSessionRef = useRef<DragSession | null>(null);
  const [dragPreview, setDragPreview] = useState<ReadonlyMap<string, { start: number; duration: number; lane: number }> | null>(null);
  const copyingDrag = Boolean(dragPreview && dragSessionRef.current?.copying);

  const transitions = useMemo(() => transitionRanges(dragPreview && !copyingDrag
    ? p.clips.map(clip => ({ ...clip, ...dragPreview.get(clip.id) }))
    : p.clips), [p.clips, dragPreview, copyingDrag]);
  const lastLane = Math.min(MAX_TIMELINE_LANE, Math.max(DEFAULT_TIMELINE_LANES - 1, ...p.clips.map(getTimelineLane)) + 1);
  const laneRows = Array.from({ length: lastLane + 1 }, (_, index) => index);
  const effectiveTotal = Math.max(p.total, ...Array.from(dragPreview?.values() ?? [], clip => clip.start + clip.duration));
  const width = effectiveTotal * p.pps;
  const ticks: number[] = [];
  const step = [1, 2, 5, 10, 15, 30, 60, 120].find((interval) => interval * p.pps >= 40) ?? 120;
  for (let t = 0; t <= effectiveTotal; t += step) ticks.push(t);

  const seekFromEvent = (e: { clientX: number }) => {
    const rect = scroller.current!.getBoundingClientRect();
    const x = e.clientX - rect.left + scroller.current!.scrollLeft - RULER_INSET;
    p.onSeek(Math.max(0, Math.min(effectiveTotal, x / p.pps)));
  };

  const finishPlayheadDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (playheadDrag.current?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    playheadDrag.current = null;
  };

  const getPoint = (element: HTMLElement, event: { clientX: number; clientY: number }): Point => {
    const bounds = element.getBoundingClientRect();
    return { x: Math.max(RULER_INSET, event.clientX - bounds.left), y: event.clientY - bounds.top };
  };
  const toRect = (a: Point, b: Point): SelectionRect => ({
    left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y),
  });
  const beginBackground = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    section.current?.focus({ preventScroll: true });
    const point = getPoint(event.currentTarget, event);
    const fromPlayhead = point.x - (RULER_INSET + p.playhead * p.pps);
    const ruler = event.pointerType === 'touch' || Boolean((event.target as HTMLElement).closest('.ruler'));
    const seekOffset = Math.abs(fromPlayhead) <= 8 ? fromPlayhead : ruler ? 0 : null;
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    backgroundDrag.current = { pointerId: event.pointerId, start: point, seekOffset,
      moved: false, baseIds: additive ? p.selectedIds : [] };
    event.currentTarget.setPointerCapture(event.pointerId);
    if (seekOffset !== null) seekFromEvent({ clientX: event.clientX - seekOffset });
  };
  const moveBackground = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = backgroundDrag.current;
    const point = getPoint(event.currentTarget,event);
    if (!active) {
      const onPlayhead = Math.abs(point.x - (RULER_INSET + p.playhead * p.pps)) <= 8;
      event.currentTarget.style.cursor = onPlayhead ? 'ew-resize' : '';
      return;
    }
    if (active.pointerId !== event.pointerId) return;
    if (active.seekOffset !== null) {
      seekFromEvent({ clientX: event.clientX - active.seekOffset });
      return;
    }
    const rect = toRect(active.start, point);
    if (!active.moved && Math.max(rect.width,rect.height) < DRAG_THRESHOLD_PX) return;
    active.moved = true;
    setMarquee(rect);
  };
  const endBackground = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = backgroundDrag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    backgroundDrag.current = null;
    setMarquee(null);
    if (active.seekOffset !== null) {
      seekFromEvent({ clientX: event.clientX - active.seekOffset });
      return;
    }
    if (!active.moved) { p.onSelectMany(active.baseIds); seekFromEvent(event); return; }
    const origin = event.currentTarget.getBoundingClientRect();
    const selection = toRect(active.start, getPoint(event.currentTarget,event));
    const left = origin.left + selection.left;
    const top = origin.top + selection.top;
    const ids = new Set(active.baseIds);
    event.currentTarget.querySelectorAll<HTMLElement>('[data-clip-id]').forEach(element => {
      const clip = element.getBoundingClientRect();
      const id = element.dataset.clipId;
      if (id && clip.left < left + selection.width && clip.right > left && clip.top < top + selection.height && clip.bottom > top) ids.add(id);
    });
    p.onSelectMany([...ids]);
  };
  const cancelBackground = (event: React.PointerEvent<HTMLDivElement>) => {
    if (backgroundDrag.current?.pointerId !== event.pointerId) return;
    backgroundDrag.current = null;
    setMarquee(null);
  };
  const startClipDrag = (e: React.PointerEvent<HTMLElement>, clip: TimelineClip, requestedMode: DragSession['mode']) => {
    if (!e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    section.current?.focus({ preventScroll: true });
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      p.onSelectMany(p.selectedIds.includes(clip.id) ? p.selectedIds.filter(id => id !== clip.id) : [...p.selectedIds, clip.id]);
      return;
    }
    const copying = e.altKey;
    const mode = copying ? 'move' : requestedMode;
    const group = mode === 'move' && p.selectedIds.includes(clip.id);
    const ids = group ? p.selectedIds : [clip.id];
    if (!group) p.onSelectMany(ids);
    if (clip.locked && !copying) return;
    const members = p.clips.filter(member => (copying || !member.locked) && ids.includes(member.id));
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    dragSessionRef.current = {
      clipId: clip.id,
      mode,
      copying,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      scrollTop: scroller.current?.scrollTop ?? 0,
      scrollLeft: scroller.current?.scrollLeft ?? 0,
      snapTargets: [0, p.playhead, ...p.clips.filter((entry) => entry.locked || !ids.includes(entry.id))
        .flatMap((entry) => [entry.start, entry.start + entry.duration])],
      origStart: clip.start,
      origDuration: clip.duration,
      hasMoved: false,
      latestStart: clip.start,
      latestDuration: clip.duration,
      laneDelta: 0,
      clip,
      members,
      earliestStart: Math.min(...members.map(member => member.start)),
    };
  };

  const moveClipDrag = (e: React.PointerEvent<HTMLElement>) => {
    const sess = dragSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dx = e.clientX - sess.startX + (scroller.current?.scrollLeft ?? 0) - sess.scrollLeft;
    const dy = sess.mode === 'move'
      ? e.clientY - sess.startY + (scroller.current?.scrollTop ?? 0) - sess.scrollTop : 0;
    if (!sess.hasMoved && Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_THRESHOLD_PX) return;
    sess.hasMoved = true;
    const dt = dx / p.pps;
    const snap = (edges: number[]) => snapEnabled && (!e.altKey || sess.copying)
      ? findTimelineSnap(edges, sess.snapTargets, p.pps)
      : null;
    let guide: number | null = null;
    if (sess.mode === 'move') {
      const horizontalMove = Math.abs(dx) >= DRAG_THRESHOLD_PX;
      const delta = horizontalMove ? Math.max(-sess.earliestStart, dt) : 0;
      const match = horizontalMove ? snap(sess.members.flatMap((member) => [member.start + delta, member.start + member.duration + delta])) : null;
      sess.laneDelta = clampLaneMove(sess.members.map(getTimelineLane), dy / LANE_HEIGHT, lastLane);
      const adjustment = match && sess.earliestStart + delta + match.delta >= -1e-8 ? match : null;
      const nextDelta = horizontalMove ? clampClipStart(sess.earliestStart + delta + (adjustment?.delta ?? 0)) - sess.earliestStart : 0;
      sess.latestStart = sess.origStart + nextDelta;
      sess.latestDuration = sess.origDuration;
      guide = adjustment?.target ?? null;
    } else if (sess.mode === 'trim-left') {
      const initial = getLeftTrim(sess.clip, sess.origStart + dt);
      const match = snap([initial.start]);
      const trim = match ? getLeftTrim(sess.clip, match.target) : initial;
      sess.latestStart = trim.start;
      sess.latestDuration = trim.duration;
      if (match && Math.abs(trim.start - match.target) < .01) guide = match.target;
    } else {
      const initial = getRightTrimDuration(sess.clip, sess.origDuration + dt, p.assets, p.screenRecordings);
      const match = snap([sess.origStart + initial]);
      sess.latestStart = sess.origStart;
      sess.latestDuration = match ? getRightTrimDuration(sess.clip, match.target - sess.origStart, p.assets, p.screenRecordings) : initial;
      if (match && Math.abs(sess.origStart + sess.latestDuration - match.target) < .01) guide = match.target;
    }
    setSnapGuide(guide);
    const delta = sess.latestStart - sess.origStart;
    setDragPreview(new Map(sess.members.map(member => [member.id, {
      start: member.start + delta, lane: getTimelineLane(member) + sess.laneDelta, duration: sess.mode === 'move' ? member.duration : sess.latestDuration,
    }])));
  };

  const endClipDrag = (e: React.PointerEvent<HTMLElement>) => {
    const sess = dragSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    dragSessionRef.current = null;
    setDragPreview(null);
    setSnapGuide(null);
    if (sess.hasMoved) {
      if (sess.mode === 'move') {
        const delta = sess.latestStart - sess.origStart;
        if (delta !== 0 || sess.laneDelta !== 0) {
          const positions = new Map(sess.members.map((member) => [member.id, {
            start: member.start + delta, lane: getTimelineLane(member) + sess.laneDelta,
          }]));
          if (sess.copying) p.onCommitCopy(positions);
          else p.onCommitMove(positions);
        }
      } else if (sess.mode === 'trim-left') {
        p.onTrimLeft(sess.clipId, sess.latestStart);
      } else {
        p.onTrimRight(sess.clipId, sess.latestDuration);
      }
    }
  };

  const cancelClipDrag = (e: React.PointerEvent<HTMLElement>) => {
    const sess = dragSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    dragSessionRef.current = null;
    setDragPreview(null);
    setSnapGuide(null);
  };

  const gapClips = p.clips.filter((c) => !c.disabled && c.track === 'screen_gap' && Boolean(c.gapInfo));
  let pendingGaps = 0;
  let filledGaps = 0;
  for (const g of gapClips) {
    const cov = evaluateScreenGapCoverage(g, p.screenRecordings);
    if (cov.status === 'full') filledGaps += 1;
    else pendingGaps += 1;
  }

  const selected = new Set(p.selectedIds);
  const selectedCount = p.clips.filter(clip => selected.has(clip.id)).length;
  const deletableIds = p.clips.filter(clip => selected.has(clip.id) && !clip.locked).map(clip => clip.id);
  const menuClip = clipMenu && p.clips.find(clip => clip.id === clipMenu.id);
  const menuIds = menuClip && (selected.has(menuClip.id) ? p.selectedIds : [menuClip.id]);
  const runMenuAction = (action: () => void) => {
    setClipMenu(null);
    section.current?.focus({ preventScroll: true });
    action();
  };
  const selectedClip = selectedCount === 1 ? p.clips.find(clip => selected.has(clip.id)) ?? null : null;
  const selectedGapCov =
    selectedClip && selectedClip.track === 'screen_gap' && selectedClip.gapInfo
      ? evaluateScreenGapCoverage(selectedClip, p.screenRecordings)
      : null;
  const splitId = selectedClip && canSplitTimelineClip(selectedClip, p.playhead) ? selectedClip.id : null;
  const changeZoom = (value: number) => {
    scrollAfterZoom.current = null;
    p.onPps(clampZoom(value));
  };
  const canRecordSelectedGap =
    selectedClip !== null && !selectedClip.disabled && selectedGapCov !== null && selectedGapCov.status !== 'full';

  return (
    <section
      className="timeline"
      ref={section}
      aria-label="剪辑时间轴"
      tabIndex={0}
      style={p.height === undefined ? undefined : { '--timeline-height': p.height + 'px' } as React.CSSProperties}
      onKeyDown={event => {
        const target = event.target;
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.repeat ||
            clipMenu || dragSessionRef.current || backgroundDrag.current || playheadDrag.current ||
            (target instanceof Element && target.closest('input, textarea, select, [contenteditable], [role="textbox"]'))) return;
        if (event.key === 'Delete' && deletableIds.length) { event.preventDefault(); p.onDelete(deletableIds); }
        if (event.key === 'Escape' && selectedCount) { event.preventDefault(); p.onSelectMany([]); }
      }}
    >
      <div className="tl-bar">
        <strong>时间轴</strong>
        <button type="button" className="tool-btn timeline-snap-toggle" data-testid="timeline-snap-toggle"
          aria-pressed={snapEnabled} title="自动吸附片段边缘与游标，按住 Alt 临时关闭" onClick={() => setSnapEnabled((enabled) => !enabled)}>
          <Magnet size={15} /> 吸附
        </button>
        <button type="button" className="tool-btn" data-testid="timeline-split" disabled={!splitId}
          onClick={() => { if (splitId) p.onSplit(splitId); }}
          title="在游标处切开选中片段（Ctrl+B）"><Scissors size={15} /> 分割</button>
        <button className="tool-btn" disabled={!p.canUndo} onClick={p.onUndoApply} data-testid="undo-apply" title="撤销上一步（Ctrl+Z）"><Undo2 size={15} /> 撤销</button>
        <button className="tool-btn" disabled={!deletableIds.length} onClick={() => p.onDelete(deletableIds)} data-testid="delete-clip"><Trash2 size={15} /> {deletableIds.length > 1 ? "删除选中（" + deletableIds.length + "）" : "删除选中"}</button>
        {gapClips.length > 0 && (
          <span className="tl-gap-summary" data-testid="timeline-gap-summary">
            待补 {pendingGaps} · 已补 {filledGaps}
          </span>
        )}
        {canRecordSelectedGap && selectedClip && (
          <button
            className="tool-btn"
            disabled={p.isRecordingBusy}
            onClick={() => p.onRecordGap(selectedClip)}
            data-testid="timeline-record-gap"
          >
            <Monitor size={15} /> 录制此段
          </button>
        )}
        <button type="button" className="tool-btn" aria-expanded={showVisualCheck} data-testid="timeline-visual-check"
          disabled={!p.clips.length} onClick={() => setShowVisualCheck((open) => !open)}>检查画面</button>
        <span className="spacer" />
        <button type="button" className="icon-btn" aria-label="缩小时间轴" title="缩小时间轴" onClick={() => changeZoom(p.pps / 1.25)}><ZoomOut size={15} /></button>
        <input type="range" min={MIN_PPS} max={MAX_PPS} value={p.pps} onChange={(e) => changeZoom(Number(e.target.value))} aria-label="时间轴缩放" title="鼠标在时间轴上按 Ctrl 并滚动，也可缩放" data-testid="timeline-zoom" />
        <button type="button" className="icon-btn" aria-label="放大时间轴" title="放大时间轴" onClick={() => changeZoom(p.pps * 1.25)}><ZoomIn size={15} /></button>
        <button type="button" className="icon-btn" aria-label="显示完整时间轴" title="显示完整时间轴" data-testid="timeline-fit"
          onClick={() => {
            if (!scroller.current) return;
            changeZoom(Math.floor((scroller.current.clientWidth - RULER_INSET - 2) / p.total));
            scroller.current.scrollLeft = 0;
          }}><Maximize2 size={15} /></button>
        <span className="tl-time" data-testid="timeline-timecode" title="分:秒:帧 · 暂停时 ←/→ 逐帧，Shift + ←/→ 跳 1 秒">{fmtFrameTime(p.playhead, EXPORT_FPS)}</span>
      </div>
      <TimelineSpeechText key={p.projectEpoch} tokens={p.speechTokens} onBind={p.onBindSpeech}
        clips={p.clips} selectedIds={p.selectedIds}
        onSeek={(time) => {
          p.onSeekRound(time, undefined, true);
          if (scroller.current) {
            scroller.current.scrollLeft = Math.max(0, RULER_INSET + time * p.pps - scroller.current.clientWidth / 2);
          }
        }}
      />
      {p.round && (
        <TimelineRoundReview round={p.round} status={assessRound(p.clips, p.round)}
          onUndo={p.onUndoRound}
          onSeek={(time, id) => {
            p.onSeekRound(time, id);
            if (scroller.current) {
              scroller.current.scrollLeft = Math.max(0, RULER_INSET + time * p.pps - scroller.current.clientWidth / 2);
            }
          }}
        />
      )}
      {showVisualCheck && p.clips.length > 0 && (
        <div className="timeline-visual-check-result" role="status" data-testid="timeline-visual-check-result">
          {visualGaps.length === 0 ? '主画面时间轴连续' : (
            <>
              <span>画面空档 {visualGaps.length} 处</span>
              {visualGaps.map((gap) => (
                <button key={gap.start} type="button" className="tool-btn" onClick={() => {
                  const time = (gap.start + gap.end) / 2;
                  p.onSeek(time);
                  if (scroller.current) scroller.current.scrollLeft = Math.max(0, RULER_INSET + time * p.pps - scroller.current.clientWidth / 2);
                }}>{formatVisualGap(gap)}</button>
              ))}
            </>
          )}
        </div>
      )}
      <div className="timeline-import-note" data-testid="timeline-import-note" role="status">
        {p.importingFiles ? '正在后台读取素材，可以继续拖入和剪辑' : '素材可上下换轨 · Ctrl+滚轮缩放 · 空白处拖动框选 · Alt+拖动复制 · Delete 删除'}
      </div>
      <div
        className={'tl-scroll' + (fileDrag ? ' timeline-file-drag' : '')}
        ref={scroller}
        onDragOver={event => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
          setFileDrag(true);
        }}
        onDragLeave={event => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFileDrag(false);
        }}
        onDrop={event => {
          const files = Array.from(event.dataTransfer.files);
          if (!files.length && !event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          setFileDrag(false);
          if (!files.length) return;
          const panel = event.currentTarget;
          const x = event.clientX - panel.getBoundingClientRect().left + panel.scrollLeft - RULER_INSET;
          const proposedStart = Math.max(0, x / p.pps);
          const targets = [0, p.playhead, ...p.clips.flatMap((clip) => [clip.start, clip.start + clip.duration])];
          const match = snapEnabled && !event.altKey ? findTimelineSnap([proposedStart], targets, p.pps) : null;
          const y = event.clientY - panel.getBoundingClientRect().top + panel.scrollTop;
          const lane = y >= RULER_HEIGHT ? Math.min(lastLane, Math.floor((y - RULER_HEIGHT) / LANE_HEIGHT)) : undefined;
          p.onImportFiles(files, match?.target ?? proposedStart, lane);
        }}
      >
        <div
          className="tl-inner"
          style={{ width: width + RULER_INSET }}
          data-testid="timeline-area"
          onPointerDown={beginBackground}
          onPointerMove={moveBackground}
          onPointerUp={endBackground}
          onPointerCancel={cancelBackground}
          onLostPointerCapture={cancelBackground}
        >
          <div className="ruler">
            {ticks.map((t) => (
              <div key={t} className="tick" style={{ left: RULER_INSET + t * p.pps }}>{fmtTime(t).slice(0, 5)}</div>
            ))}
          </div>
          {laneRows.map((lane) => (
            <div key={lane} className="lane" data-testid={'timeline-lane-' + lane}>
              {p.clips
                .filter((c) => getTimelineLane(c) === lane)
                .map((c) => {
                  const preview = dragPreview?.get(c.id);
                  const isDragging = Boolean(preview);
                  const speed = clipPlaybackRate(c);
                  const displayStart = preview?.start ?? c.start;
                  const displayDuration = preview?.duration ?? c.duration;
                  const focusCues = screenFocusPoints(c).flatMap(point => screenFocusCue(c, point) ?? []);
                  const cov = c.track === 'screen_gap' ? evaluateScreenGapCoverage(c, p.screenRecordings) : null;
                  const isFilled = cov?.status === 'full' || cov?.status === 'short';
                  const shortPct =
                    cov?.status === 'short' && displayDuration > 0
                      ? Math.max(5, Math.min(100, (cov.coveredSeconds / displayDuration) * 100))
                      : null;
                  const clipLabelText =
                    cov?.status === 'short'
                      ? `${c.label}（素材不足 ${cov.coveredSeconds.toFixed(1)}s/${displayDuration.toFixed(1)}s）`
                      : cov?.status === 'missing_ref'
                        ? `${c.label}（关联失效）`
                        : isFilled
                          ? `已回填 · ${cov.recording.name}`
                          : c.label;
                  return (
                    <Fragment key={c.id}>
                    {copyingDrag && isDragging && (
                      <div className={`clip clip-${c.track} clip-copy-source${c.disabled ? ' clip-disabled' : ''}`}
                        style={{ left: RULER_INSET + c.start * p.pps, width: Math.max(1, c.duration * p.pps) }} aria-hidden="true">
                        <span className="clip-label">{clipLabelText}</span>
                      </div>
                    )}
                    <div
                      data-testid={'clip-' + c.track}
                      data-clip-id={c.id}
                      data-track={c.track}
                      data-lane={preview?.lane ?? lane}
                      data-origin={c.origin ?? 'legacy'}
                      data-locked={Boolean(c.locked)}
                      data-disabled={Boolean(c.disabled)}
                      data-start={displayStart.toFixed(2)}
                      data-duration={displayDuration.toFixed(2)}
                      data-end={(displayStart + displayDuration).toFixed(2)}
                      className={
                        'clip clip-' +
                        c.track +
                        (isFilled ? ' clip-screen_filled' : '') +
                        (cov?.status === 'short' ? ' clip-screen_short' : '') +
                        (cov?.status === 'missing_ref' ? ' clip-screen_broken' : '') +
                        (c.githubMotion ? ' clip-gh' : '') +
                        (selected.has(c.id) ? ' selected' : '') +
                        (p.highlightId === c.id ? ' flash' : '') +
                        (c.locked ? ' clip-locked' : '') +
                        (c.disabled ? ' clip-disabled' : '') +
                        (isDragging ? (copyingDrag ? ' dragging clip-copy-preview' : ' dragging') : '')
                      }
                      data-template={c.githubMotion?.templateId}
                      data-style={c.githubMotion?.styleId}
                      style={{
                        left: RULER_INSET + displayStart * p.pps,
                        width: Math.max(1, displayDuration * p.pps),
                        top: preview ? 3 + (preview.lane - lane) * LANE_HEIGHT : undefined,
                      }}
                      onPointerDown={(e) => startClipDrag(e, c, 'move')}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        if (!selected.has(c.id)) p.onSelectMany([c.id]);
                        setClipMenu({ id: c.id, x: event.clientX, y: event.clientY });
                      }}
                      onPointerMove={moveClipDrag}
                      onPointerUp={endClipDrag}
                      onPointerCancel={cancelClipDrag}
                      onLostPointerCapture={cancelClipDrag}
                      title={`${clipLabelText} (${displayStart.toFixed(1)}s–${(displayStart + displayDuration).toFixed(1)}s)${c.locked ? ' · 已锁定' : ''}${c.disabled ? ' · 已禁用' : ''}`}
                    >
                      {shortPct !== null && (
                        <span className="screen-short-fill" style={{ width: `${shortPct}%` }} />
                      )}
                      {(c.track === 'camera' || c.track === 'voiceover') && (
                        <Wave clip={c} assets={p.assets} duration={displayDuration} />
                      )}
                      {c.locked && <LockKeyhole className="clip-status-icon" size={12} aria-label="已锁定" />}
                      {c.disabled && <EyeOff className="clip-status-icon" size={12} aria-label="已禁用" />}
                      <span className="clip-label">{clipLabelText}</span>
                      {focusCues.filter(cue => cue - c.start < displayDuration).map((focusCue, index) => (
                        <span key={index} className="clip-screen-focus-marker" data-testid="timeline-screen-focus"
                          style={{ left: `${100 * (focusCue - c.start) / displayDuration}%` }}
                          aria-label="点击推进" />
                      ))}
                      {speed !== 1 && <span className="clip-rate">{speed}×</span>}
                      {canTrimClipLeft(c) && (
                        <div className="clip-resize-handle clip-trim-left" data-testid={'clip-trim-left-' + c.track} title="拖动左边缘裁剪入点"
                          onPointerDown={(event) => startClipDrag(event, c, 'trim-left')}
                          onPointerMove={moveClipDrag} onPointerUp={endClipDrag}
                          onPointerCancel={cancelClipDrag} onLostPointerCapture={cancelClipDrag} />
                      )}
                      {!c.locked && <div
                        className="clip-resize-handle"
                        data-testid={'clip-resize-' + c.track}
                        title="拖动右边缘调整时长"
                        onPointerDown={(e) => startClipDrag(e, c, 'resize')}
                        onPointerMove={moveClipDrag}
                        onPointerUp={endClipDrag}
                        onPointerCancel={cancelClipDrag}
                        onLostPointerCapture={cancelClipDrag}
                      />}
                    </div>
                    </Fragment>
                  );
                })}
            </div>
          ))}
          {transitions.map(range => <TimelineTransitionRange key={range.to.id} range={range}
            center={RULER_INSET + range.to.start * p.pps}
            top={RULER_HEIGHT + getTimelineLane(range.to) * LANE_HEIGHT + 4}
            pixelsPerSecond={p.pps} scrollLeft={() => scroller.current?.scrollLeft ?? 0}
            selected={selected.has(range.to.id)} onSelect={() => p.onSelectMany([range.to.id])}
            onCommit={transitionIn => p.onCommitClip(range.to.id, { transitionIn })} />)}
          {snapGuide !== null && <div className="timeline-snap-guide" data-testid="timeline-snap-guide" aria-hidden="true" style={{ left: RULER_INSET + snapGuide * p.pps }} />}
          {marquee && <div className="timeline-marquee" data-testid="timeline-marquee" style={marquee} />}
          <div
            className="playhead"
            style={{ left: RULER_INSET + p.playhead * p.pps }}
            data-testid="playhead"
            title="拖动播放头 · ←/→ 逐帧，Shift + ←/→ 跳 1 秒"
            role="slider"
            tabIndex={0}
            aria-label="时间轴播放头"
            aria-valuemin={0}
            aria-valuemax={effectiveTotal}
            aria-valuenow={p.playhead}
            aria-valuetext={fmtFrameTime(p.playhead, EXPORT_FPS)}
            onPointerDown={event => {
              if (event.button !== 0 || !event.isPrimary) return;
              event.stopPropagation();
              event.preventDefault();
              const handle = event.currentTarget;
              const bounds = handle.getBoundingClientRect();
              playheadDrag.current = { pointerId: event.pointerId, offset: event.clientX - bounds.left - bounds.width / 2 };
              handle.focus({ preventScroll: true });
              handle.setPointerCapture(event.pointerId);
            }}
            onPointerMove={event => {
              const active = playheadDrag.current;
              if (!active || active.pointerId !== event.pointerId) return;
              event.stopPropagation();
              seekFromEvent({ clientX: event.clientX - active.offset });
            }}
            onPointerUp={event => {
              const active = playheadDrag.current;
              if (!active || active.pointerId !== event.pointerId) return;
              event.stopPropagation();
              seekFromEvent({ clientX: event.clientX - active.offset });
              playheadDrag.current = null;
            }}
            onPointerCancel={finishPlayheadDrag}
            onLostPointerCapture={finishPlayheadDrag}
          />
        </div>
      </div>
      {menuClip && menuIds && createPortal(
        <div className="timeline-clip-menu" role="menu" aria-label="片段操作" ref={menuRef}
          onContextMenu={event => event.preventDefault()}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              runMenuAction(() => undefined);
              return;
            }
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
            const index = items.findIndex(item => item === document.activeElement);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
              : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
            items[next]?.focus();
          }}>
          {menuIds.length > 1 && <div className="timeline-clip-menu-count">已选 {menuIds.length} 个片段</div>}
          <button type="button" role="menuitem" onClick={() => runMenuAction(() => p.onSetClipFlag(menuIds, 'locked', !menuClip.locked))}>
            {menuClip.locked ? <LockKeyholeOpen size={15} /> : <LockKeyhole size={15} />}
            {menuClip.locked ? '解锁' : '锁定'}
          </button>
          <button type="button" role="menuitem" onClick={() => runMenuAction(() => p.onSetClipFlag(menuIds, 'disabled', !menuClip.disabled))}>
            {menuClip.disabled ? <Eye size={15} /> : <EyeOff size={15} />}
            {menuClip.disabled ? '启用' : '禁用'}
          </button>
          <button type="button" role="menuitem" onClick={() => runMenuAction(() => p.onSeek(menuClip.start))}>
            <SkipBack size={15} /> 跳到片段开头
          </button>
          <button type="button" role="menuitem" disabled={menuIds.length !== 1 || !canSplitTimelineClip(menuClip, p.playhead)}
            onClick={() => runMenuAction(() => p.onSplit(menuClip.id))}>
            <Scissors size={15} /> 在游标处分割
          </button>
          <button type="button" role="menuitem" className="timeline-clip-menu-delete"
            disabled={!p.clips.some(clip => menuIds.includes(clip.id) && !clip.locked)}
            onClick={() => runMenuAction(() => p.onDelete(menuIds))}>
            <Trash2 size={15} /> 删除
          </button>
        </div>, document.body,
      )}
    </section>
  );
}
