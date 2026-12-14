import type { ReactNode } from 'react';
import { TRACKS, type PresetCardType, type ProjectState, type TimelineClip } from '../types';
import { canChangeClipSpeed, canScaleClip, clipAudioVolume, clipPlaybackRate, MAX_AUDIO_VOLUME, MAX_MEDIA_SCALE, MAX_SPEED, MIN_MEDIA_SCALE, MIN_SPEED, normalizeMediaScale } from '../engine/timelineEditing';
import { canColorGrade, type ClipColorGrade } from '../engine/colorGrade';
import type { PortraitRetouch } from '../engine/portraitRetouch';
import { PortraitRetouchPanel } from './PortraitRetouchPanel';
import { TITLE_POSITIONS, TITLE_STYLES, type TitleStyle } from '../engine/titleStyles';
import { ColorGradePanel } from './ColorGradePanel';
import { MAX_TRANSITION_SECONDS, MIN_TRANSITION_SECONDS, readVideoTransition, transitionPreset, transitionRanges, TRANSITION_STEP } from '../engine/videoTransitions';
import { ScrubNumber } from './ScrubNumber';
import { describePipClipData, validatePipPlacement } from '../engine/pipMotion';
import { screenFocusCue, screenFocusPoints } from '../engine/screenFocus';

interface Props {
  state: ProjectState;
  selected: TimelineClip | null;
  onCardChange: (id: string, patch: Partial<NonNullable<TimelineClip['packagingData']>>) => void;
  onClipChange: (id: string, patch: Partial<TimelineClip>) => void;
  onPortraitPreview?: (id: string, value: PortraitRetouch | null) => void;
  onGradePreview?: (id: string, value: ClipColorGrade | null) => void;
  onVolumePreview?: (id: string, volume: number | null) => void;
  onScalePreview?: (id: string, scale: number | null) => void;
  onSpeedChange?: (id: string, speed: number) => void;
  onEditImageMotion?: (clip: TimelineClip) => void;
  onEditPipMotion?: (clip: TimelineClip) => void;
  onEditScreenFocus?: (clip: TimelineClip, index?: number) => void;
  githubPanel?: ReactNode;
}

export function ClipInspector(p: Props) {
  const sel = p.selected;
  const d = sel?.packagingData;
  const title = sel?.titleStyle;
  const transition = readVideoTransition(sel?.transitionIn);
  const range = transition ? transitionRanges(p.state.clips).find(item => item.to.id === sel?.id) : undefined;
  function changeTitle(patch: Partial<TitleStyle>) {
    if (!sel || !title) return;
    const next = { ...title, ...patch };
    p.onClipChange(sel.id, { titleStyle: next, label: next.text.trim() || '标题' });
  }
  const rate = sel ? clipPlaybackRate(sel) : 1;
  const scale = normalizeMediaScale(sel?.mediaScale);
  const focusPoints = sel ? screenFocusPoints(sel) : [];
  return (
    <>
      {sel && (
        <div className="props" data-testid="props">
          <strong>选中项属性 · {sel.label}</strong>
          <div className="prop-meta">
            <span data-testid="prop-track">分类：{title ? '标题' : (TRACKS.find((t) => t.id === sel.track)?.label ?? sel.track)}</span>
            <span data-testid="prop-range">起止：{sel.start.toFixed(2)}s – {(sel.start + sel.duration).toFixed(2)}s</span>
            <span data-testid="prop-origin">{sel.locked ? '已锁定' : sel.origin === 'manual' ? '人工调整' : 'AI 自动排入'}{sel.disabled ? ' · 已禁用' : ''}</span>
          </div>
          <label>开始（秒）<input type="number" step={0.1} min={0} value={sel.start} disabled={sel.locked} data-testid="prop-start" onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) p.onClipChange(sel.id, { start: Math.max(0, v) }); }} /></label>
          <label>时长（秒）<input type="number" step={0.1} min={Math.min(0.5, sel.duration)} value={sel.duration} disabled={sel.locked} data-testid="prop-duration" onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) p.onClipChange(sel.id, { duration: v }); }} /></label>
          {(sel.track === 'camera' || (sel.track === 'screen_gap' && sel.screenRecordingId)) && (
            <label>画面布局<select value={sel.mediaFrame ?? ''} disabled={sel.locked}
              onChange={event => {
                const frame = event.target.value;
                p.onClipChange(sel.id, { mediaFrame: frame === 'circle' || frame === 'right-inset' ? frame : undefined });
              }}>
              <option value="">全画幅</option>
              <option value="circle">左下小圆出镜</option>
              <option value="right-inset">右上画中画</option>
            </select></label>
          )}
          {transition && (
            <div className="title-clip-controls" data-testid="clip-transition-settings">
              <strong>入场转场 · {transitionPreset(transition.id).label}</strong>
              <ScrubNumber key={sel.id + '-transition-length'} label="转场时长" value={range?.seconds ?? transition.seconds}
                min={MIN_TRANSITION_SECONDS} max={range?.maxSeconds ?? MAX_TRANSITION_SECONDS} step={TRANSITION_STEP} decimals={2} pixelsPerStep={5} suffix=" 秒"
                testId="prop-transition-length"
                onCommit={(seconds) => p.onClipChange(sel.id, { transitionIn: { ...transition, seconds } })} />
              <button type="button" className="mini-btn" onClick={() => p.onClipChange(sel.id, { transitionIn: undefined })}>移除转场</button>
            </div>
          )}
          {!sel.locked && p.onSpeedChange && canChangeClipSpeed(sel) && (
            <ScrubNumber key={sel.id + '-speed'} label="播放速度" value={rate}
              min={MIN_SPEED} max={MAX_SPEED} step={0.05} decimals={2} pixelsPerStep={5} suffix="×"
              testId="prop-playback-rate" onCommit={(next) => p.onSpeedChange?.(sel.id, next)} />
          )}
          {canChangeClipSpeed(sel) && (
            <ScrubNumber key={sel.id + '-volume'} label="音量" value={clipAudioVolume(sel)}
              min={0} max={MAX_AUDIO_VOLUME} step={1} decimals={0} pixelsPerStep={2} suffix="%"
              testId="prop-audio-volume" onCommit={(next) => p.onClipChange(sel.id, { audioVolume: next })}
              onPreview={(next) => p.onVolumePreview?.(sel.id, next)} />
          )}
          {canScaleClip(sel) && (
            <ScrubNumber key={sel.id + '-scale'} label="画面缩放" value={scale}
              min={MIN_MEDIA_SCALE} max={MAX_MEDIA_SCALE} step={1} decimals={0} pixelsPerStep={2} suffix="%"
              testId="prop-media-scale" onCommit={(next) => p.onClipChange(sel.id, { mediaScale: next })}
              onPreview={(next) => p.onScalePreview?.(sel.id, next)} />
          )}
          {canColorGrade(sel) && (
            <ColorGradePanel key={sel.id + '-grade'} value={sel.colorGrade}
              onCommit={(colorGrade) => p.onClipChange(sel.id, { colorGrade })}
              onPreview={(grade) => p.onGradePreview?.(sel.id, grade)} />
          )}
          {sel.track === 'camera' && canColorGrade(sel) && (
            <PortraitRetouchPanel key={sel.id + '-portrait'} value={sel.portraitRetouch}
              onCommit={(portraitRetouch) => p.onClipChange(sel.id, { portraitRetouch })}
              onPreview={(value) => p.onPortraitPreview?.(sel.id, value)} />
          )}
          {sel.track === 'subtitle' && (
            <>
            <label>字幕文案<input value={sel.subtitleText ?? ''} onChange={(e) => p.onClipChange(sel.id, { subtitleText: e.target.value, label: e.target.value })} /></label>
            <label>字幕颜色<input type="color" value={sel.subtitleColor ?? '#ffffff'}
              onChange={e => p.onClipChange(sel.id, { subtitleColor: e.target.value })} /></label>
            <label>字幕重点词<input aria-label="字幕重点词" placeholder="填入字幕原文里的词或短语" value={sel.subtitleEmphasis ?? ""} onChange={event => p.onClipChange(sel.id, { subtitleEmphasis: event.target.value })} /></label>
            </>
          )}
          {title && (
            <div className="title-clip-controls" data-testid="title-clip-controls">
              <strong>{TITLE_STYLES.find(style => style.id === title.id)?.name ?? '标题样式'}</strong>
              <label>标题文字<input maxLength={32} value={title.text} onChange={e => changeTitle({ text: e.target.value })} /></label>
              {(title.id === 'line-swap' || title.id === 'dark-card' || title.subject) &&
                <label>{title.id === 'line-swap' ? '第二句' : title.subject ? '第二组文字' : '副标题'}<input maxLength={32} value={title.secondary}
                  onChange={e => changeTitle({ secondary: e.target.value })} /></label>}
              {title.id === 'subject-planes' &&
                <label>背景描边字<input maxLength={16} value={title.emphasis} onChange={e => changeTitle({ emphasis: e.target.value })} /></label>}
              {title.subject && <label>卡点推进 {' +' + (title.punch ?? 0) + '%'}
                <input type="range" min={0} max={15} step={1} value={title.punch ?? 0}
                  onChange={e => changeTitle({ punch: Number(e.target.value) })} /></label>}
              {title.id === 'marker-highlight' &&
                <label>重点词<input maxLength={16} value={title.emphasis}
                  onChange={e => changeTitle({ emphasis: e.target.value })} /></label>}
              <label>位置<select value={title.position} onChange={e => changeTitle({ position: e.target.value as TitleStyle['position'] })}>
                {TITLE_POSITIONS.map(position => <option key={position.id} value={position.id}>{position.label}</option>)}
              </select></label>
              <label>强调色<input type="color" value={title.accent} onChange={e => changeTitle({ accent: e.target.value })} /></label>
            </div>
          )}
          {d && (
            <>
              <label>卡片类型
                <select value={d.presetType} onChange={(e) => p.onCardChange(sel.id, { presetType: e.target.value as PresetCardType })}>
                  <option value="chapter">章节</option>
                  <option value="big_number">大数字</option>
                  <option value="duration_cost">耗时</option>
                </select>
              </label>
              <label>顶部标签<input value={d.eyebrow} onChange={(e) => p.onCardChange(sel.id, { eyebrow: e.target.value })} /></label>
              <label>主文案 / 数字<input value={d.primaryText} data-testid="prop-primary" onChange={(e) => p.onCardChange(sel.id, { primaryText: e.target.value })} /></label>
              <label>副文案 / 单位<input value={d.secondaryText} data-testid="prop-secondary" onChange={(e) => p.onCardChange(sel.id, { secondaryText: e.target.value })} /></label>
              <label>底部说明<input value={d.captionText} onChange={(e) => p.onCardChange(sel.id, { captionText: e.target.value })} /></label>
              <label>标签胶囊<input value={d.badgeText} onChange={(e) => p.onCardChange(sel.id, { badgeText: e.target.value })} /></label>
              <label>强调色<input type="color" value={d.accentColor} onChange={(e) => p.onCardChange(sel.id, { accentColor: e.target.value })} /></label>
            </>
          )}
          {focusPoints.map((point, index) => {
            const cue = screenFocusCue(sel, point);
            return (
              <div key={index} className="im-prop-box" data-testid="screen-focus-property">
                <div className="seg-note">录屏动效 · 点击推进 · {cue === undefined ? '点击点已剪出片段' : cue.toFixed(2) + 's'}</div>
                <button type="button" className="mini-btn primary" disabled={sel.locked}
                  onClick={() => p.onEditScreenFocus?.(sel, index)}>编辑点击推进</button>
                <button type="button" className="mini-btn" disabled={sel.locked}
                  onClick={() => p.onClipChange(sel.id, sel.screenFocusPoints?.length
                    ? { screenFocusPoints: focusPoints.filter((_, i) => i !== index) }
                    : { screenFocus: undefined })}>移除</button>
              </div>
            );
          })}
          {sel.imageMotion && (
            <div className="im-prop-box">
              <div className="seg-note">
                图片：{sel.imageMotion.displayName}（{sel.imageMotion.width}×{sel.imageMotion.height} · {sel.imageMotion.focusPoints.length ? sel.imageMotion.focusPoints.length + ' 个焦点' : '静态'}）
              </div>
              {sel.imageMotion.focusPoints.length > 0 && <button
                type="button"
                className="mini-btn primary"
                data-testid="image-motion-edit"
                onClick={() => p.onEditImageMotion?.(sel)}
              >
                编辑图片动效
              </button>}
            </div>
          )}
          {sel.pictureInPicture && (() => {
            const pipCheck = validatePipPlacement(
              {
                clipId: sel.id,
                start: sel.start,
                duration: sel.duration,
                data: sel.pictureInPicture,
              },
              p.state,
            );
            return (
              <div className="im-prop-box">
                <div className="seg-note">
                  {describePipClipData(sel.pictureInPicture)}
                </div>
                {!pipCheck.ok && (
                  <div className="tr-error-line" data-testid="pip-prop-warning">
                    {pipCheck.error}
                  </div>
                )}
                <button
                  type="button"
                  className="mini-btn primary"
                  data-testid="pip-motion-edit"
                  onClick={() => p.onEditPipMotion?.(sel)}
                >
                  编辑画中画运镜
                </button>
              </div>
            );
          })()}
        </div>
      )}
      {p.githubPanel}
    </>
  );
}
