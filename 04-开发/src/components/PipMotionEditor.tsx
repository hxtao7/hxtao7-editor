import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Bookmark, Crosshair, Pause, Play, PictureInPicture2, RotateCcw, X } from 'lucide-react';
import type { PictureInPictureClipData, PipCorner, PipPresetId, PipSplitSide, ProjectState } from '../types';
import {
  consumePendingPipPreset,
  DEFAULT_BROWSER_PADDING_PCT,
  DEFAULT_BROWSER_TITLE,
  DEFAULT_BROWSER_URL,
  DEFAULT_PIP_DURATION,
  DEFAULT_PIP_LAYOUT,
  DEFAULT_SPLIT_RATIO_PCT,
  evaluatePipMotionAt,
  getAvailablePipPresets,
  getCameraCoverageAt,
  getPipPresetMeta,
  hasPersonFootage,
  loadPipLayoutPreset,
  MAX_BROWSER_PADDING_PCT,
  MAX_FOCUS_SCALE,
  MAX_PIP_TRANSITION,
  MAX_SPLIT_RATIO_PCT,
  MIN_BROWSER_PADDING_PCT,
  MIN_FOCUS_SCALE,
  MIN_PIP_DURATION,
  MIN_PIP_TRANSITION,
  MIN_SPLIT_RATIO_PCT,
  NEUTRAL_SCREEN_FOCUS,
  pipPresetRequiresCamera,
  resolvePipPreset,
  sanitizeBrowserTitle,
  sanitizeBrowserUrl,
  savePipLayoutPreset,
  validatePipPlacement,
} from '../engine/pipMotion';
import { getScreenRecordingUrl } from '../engine/screenRecording';
import { fmtTime } from '../engine/media';
import { TemplateDemoVideo } from './TemplateDemoVideo';
import { PipPresetDemoStage } from './PipPresetDemoStage';

interface Props {
  open: boolean;
  projectEpoch: number;
  projectState: ProjectState;
  playhead: number;
  editingClipId: string | null;
  initialData: PictureInPictureClipData | null;
  initialStart?: number;
  initialDuration?: number;
  aspectRatio?: '16:9' | '9:16';
  onClose: () => void;
  onSubmit: (data: PictureInPictureClipData, duration: number, editingClipId: string | null) => void;
}

const CORNER_OPTIONS: { value: PipCorner; label: string }[] = [
  { value: 'bottom-right', label: '右下角' },
  { value: 'bottom-left', label: '左下角' },
  { value: 'top-right', label: '右上角' },
  { value: 'top-left', label: '左上角' },
];

export function PipMotionEditor({
  open,
  projectEpoch,
  projectState,
  playhead,
  editingClipId,
  initialData,
  initialStart,
  initialDuration,
  aspectRatio,
  onClose,
  onSubmit,
}: Props) {
  const camPreviewRef = useRef<HTMLVideoElement>(null);
  const scrPreviewRef = useRef<HTMLVideoElement>(null);

  const [preset, setPreset] = useState<PipPresetId>('corner-shrink');
  const [screenRecordingId, setScreenRecordingId] = useState('');
  const [corner, setCorner] = useState<PipCorner>(DEFAULT_PIP_LAYOUT.corner);
  const [offsetX, setOffsetX] = useState<number>(DEFAULT_PIP_LAYOUT.offsetX);
  const [offsetY, setOffsetY] = useState<number>(DEFAULT_PIP_LAYOUT.offsetY);
  const [sizePct, setSizePct] = useState<number>(DEFAULT_PIP_LAYOUT.sizePct);
  const [borderRadius, setBorderRadius] = useState<number>(DEFAULT_PIP_LAYOUT.borderRadius);
  const [transitionSec, setTransitionSec] = useState<number>(DEFAULT_PIP_LAYOUT.transitionSec);
  const [duration, setDuration] = useState<number>(DEFAULT_PIP_DURATION);

  const [browserUrl, setBrowserUrl] = useState<string>(DEFAULT_BROWSER_URL);
  const [browserStyle, setBrowserStyle] = useState<NonNullable<PictureInPictureClipData['browserStyle']>>('classic');
  const [browserTitle, setBrowserTitle] = useState<string>(DEFAULT_BROWSER_TITLE);
  const [framePaddingPct, setFramePaddingPct] = useState<number>(DEFAULT_BROWSER_PADDING_PCT);

  const [splitRatioPct, setSplitRatioPct] = useState<number>(DEFAULT_SPLIT_RATIO_PCT);
  const [splitSide, setSplitSide] = useState<PipSplitSide>('right');

  const [useCustomFocus, setUseCustomFocus] = useState<boolean>(false);
  const [focusX, setFocusX] = useState<number>(NEUTRAL_SCREEN_FOCUS.focusX);
  const [focusY, setFocusY] = useState<number>(NEUTRAL_SCREEN_FOCUS.focusY);
  const [focusScale, setFocusScale] = useState<number>(NEUTRAL_SCREEN_FOCUS.focusScale);

  const [previewTime, setPreviewTime] = useState(0);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [presetSavedHint, setPresetSavedHint] = useState('');

  const screenRecordings = projectState.screenRecordings ?? [];
  const targetStart = editingClipId ? (initialStart ?? 0) : Math.max(0, Math.round(playhead * 100) / 100);
  const camAsset = projectState.assets.find((a) => a.role === 'camera');
  const camCoverage = getCameraCoverageAt(targetStart, projectState.clips);
  const selectedRec = screenRecordings.find((r) => r.id === screenRecordingId) ?? null;
  const hasCamPreview = Boolean(camAsset && camAsset.relinkStatus !== 'missing_file' && camAsset.objectUrl);
  const needsCamera = pipPresetRequiresCamera(preset);
  const hasPreviewAssets = Boolean(selectedRec && (!needsCamera || hasCamPreview));

  const availablePresets = getAvailablePipPresets(projectState.assets);
  const editorPresets =
    initialData && resolvePipPreset(initialData.preset) === 'person-split' && !availablePresets.some((p) => p.id === 'person-split')
      ? [...availablePresets, getPipPresetMeta('person-split')]
      : availablePresets;

  useEffect(() => {
    setPreviewTime(0);
    setPreviewPlaying(false);
    setPresetSavedHint('');

    if (!open) return;

    if (initialData) {
      const nextPreset = resolvePipPreset(initialData.preset);
      setPreset(nextPreset);
      setScreenRecordingId(initialData.screenRecordingId);
      setCorner(initialData.corner);
      setOffsetX(initialData.offsetX);
      setOffsetY(initialData.offsetY);
      setSizePct(initialData.sizePct);
      setBorderRadius(initialData.borderRadius);
      setTransitionSec(initialData.transitionSec);
      setDuration(initialDuration && initialDuration > 0 ? initialDuration : DEFAULT_PIP_DURATION);

      setBrowserUrl(initialData.browserUrl ?? DEFAULT_BROWSER_URL);
      setBrowserStyle(initialData.browserStyle ?? 'classic');
      setBrowserTitle(initialData.browserTitle ?? DEFAULT_BROWSER_TITLE);
      setFramePaddingPct(initialData.framePaddingPct ?? DEFAULT_BROWSER_PADDING_PCT);

      setSplitRatioPct(initialData.splitRatioPct ?? DEFAULT_SPLIT_RATIO_PCT);
      setSplitSide(initialData.splitSide === 'left' ? 'left' : 'right');

      const hasCustom =
        initialData.focusX !== undefined ||
        initialData.focusY !== undefined ||
        initialData.focusScale !== undefined;
      setUseCustomFocus(hasCustom);
      setFocusX(initialData.focusX ?? NEUTRAL_SCREEN_FOCUS.focusX);
      setFocusY(initialData.focusY ?? NEUTRAL_SCREEN_FOCUS.focusY);
      setFocusScale(initialData.focusScale ?? NEUTRAL_SCREEN_FOCUS.focusScale);
    } else {
      const pending = consumePendingPipPreset();
      const canUseSplit = hasPersonFootage(projectState.assets);
      const nextPreset: PipPresetId =
        pending && (pending !== 'person-split' || canUseSplit)
          ? pending
          : 'corner-shrink';
      const meta = getPipPresetMeta(nextPreset);
      const savedLayout = loadPipLayoutPreset(typeof window !== 'undefined' ? window.localStorage : null);
      const firstRec = screenRecordings[0];

      setPreset(nextPreset);
      setScreenRecordingId(firstRec?.id ?? '');
      setCorner(savedLayout.corner);
      setOffsetX(savedLayout.offsetX);
      setOffsetY(savedLayout.offsetY);
      setSizePct(savedLayout.sizePct);
      setBorderRadius(nextPreset === 'corner-shrink' ? savedLayout.borderRadius : nextPreset === 'screen-focus' ? 0 : 14);
      setTransitionSec(nextPreset === 'corner-shrink' ? savedLayout.transitionSec : meta.defaultTransitionSec);

      setBrowserStyle('classic');
      setBrowserUrl(DEFAULT_BROWSER_URL);
      setBrowserTitle(DEFAULT_BROWSER_TITLE);
      setFramePaddingPct(DEFAULT_BROWSER_PADDING_PCT);

      setSplitRatioPct(DEFAULT_SPLIT_RATIO_PCT);
      setSplitSide('right');

      setUseCustomFocus(false);
      setFocusX(NEUTRAL_SCREEN_FOCUS.focusX);
      setFocusY(NEUTRAL_SCREEN_FOCUS.focusY);
      setFocusScale(NEUTRAL_SCREEN_FOCUS.focusScale);

      const recAvail = firstRec && firstRec.duration > 0 ? firstRec.duration : meta.defaultDuration;
      const suggested = meta.requiresCamera
        ? Math.max(
            MIN_PIP_DURATION,
            Math.min(
              meta.defaultDuration,
              getCameraCoverageAt(playhead, projectState.clips)?.remainingSeconds ?? meta.defaultDuration,
              recAvail,
            ),
          )
        : Math.max(MIN_PIP_DURATION, Math.min(meta.defaultDuration, recAvail));
      setDuration(Math.round(suggested * 100) / 100);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingClipId, initialData, projectEpoch]);

  const safeDuration = Number.isFinite(duration) ? Math.max(MIN_PIP_DURATION, duration) : DEFAULT_PIP_DURATION;

  useEffect(() => {
    if (!open || !previewPlaying || !hasPreviewAssets) return;
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setPreviewTime((t) => {
        const next = t + dt;
        if (next >= safeDuration) {
          setPreviewPlaying(false);
          return safeDuration;
        }
        return next;
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [open, previewPlaying, safeDuration, hasPreviewAssets]);

  const draftData: PictureInPictureClipData = {
    ...(preset === 'corner-shrink' && !initialData?.preset ? {} : { preset }),
    screenRecordingId,
    corner,
    offsetX,
    offsetY,
    sizePct,
    borderRadius,
    transitionSec,
    sourceStart: initialData?.sourceStart ?? 0,
    ...(preset === 'browser-window'
      ? {
          browserUrl: sanitizeBrowserUrl(browserUrl),
          browserTitle: sanitizeBrowserTitle(browserTitle),
          browserStyle,
          framePaddingPct,
        }
      : {}),
    ...(preset === 'person-split'
      ? {
          splitRatioPct,
          splitSide,
        }
      : {}),
    ...(preset === 'screen-focus' && useCustomFocus
      ? {
          focusX,
          focusY,
          focusScale,
        }
      : {}),
  };

  // 同步模态框内预览视频位置
  useEffect(() => {
    if (!open) return;
    const camEl = camPreviewRef.current;
    if (camEl && needsCamera && camAsset?.objectUrl && camCoverage) {
      const camOffset = (camCoverage.clip.sourceStart ?? 0) + (targetStart - camCoverage.clip.start) + previewTime;
      if (Math.abs(camEl.currentTime - camOffset) > (previewPlaying ? 0.28 : 0.04)) {
        try {
          camEl.currentTime = Math.max(0, camOffset);
        } catch {
          /* ignore */
        }
      }
      camEl.muted = true;
      if (previewPlaying && camEl.paused) camEl.play().catch(() => undefined);
      if (!previewPlaying && !camEl.paused) camEl.pause();
    }

    const scrEl = scrPreviewRef.current;
    if (scrEl && screenRecordingId) {
      const scrOffset = (draftData.sourceStart ?? 0) + previewTime;
      if (Math.abs(scrEl.currentTime - scrOffset) > (previewPlaying ? 0.28 : 0.04)) {
        try {
          scrEl.currentTime = Math.max(0, scrOffset);
        } catch {
          /* ignore */
        }
      }
      scrEl.muted = true;
      if (previewPlaying && scrEl.paused) scrEl.play().catch(() => undefined);
      if (!previewPlaying && !scrEl.paused) scrEl.pause();
    }
  }, [open, previewTime, previewPlaying, needsCamera, camAsset?.objectUrl, camCoverage, targetStart, screenRecordingId, draftData.sourceStart]);

  if (!open) return null;

  const presetMeta = getPipPresetMeta(preset);
  const validation = validatePipPlacement(
    {
      clipId: editingClipId,
      start: targetStart,
      duration: safeDuration,
      data: draftData,
    },
    projectState,
    { requireReadyAsset: true },
  );

  const effectiveAspectRatio = aspectRatio ?? projectState.aspectRatio ?? '9:16';
  const isLandscape = effectiveAspectRatio === '16:9';
  const frame = evaluatePipMotionAt(
    draftData,
    Math.min(previewTime, Math.max(0, safeDuration - 0.001)),
    safeDuration,
    effectiveAspectRatio,
  );

  const handleSelectPreset = (nextId: PipPresetId) => {
    const meta = getPipPresetMeta(nextId);
    setPreset(nextId);
    setTransitionSec(meta.defaultTransitionSec);
    if (nextId === 'screen-focus') {
      setBorderRadius(0);
    } else if (borderRadius === 0) {
      setBorderRadius(14);
    }
    setPreviewPlaying(false);
    setPreviewTime(0);
    setPresetSavedHint('');
  };

  const handleStageFocusClick = (e: MouseEvent<HTMLDivElement>) => {
    if (preset !== 'screen-focus') return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0.05, Math.min(0.95, (e.clientY - rect.top) / rect.height));
    setUseCustomFocus(true);
    setFocusX(Math.round(nx * 100) / 100);
    setFocusY(Math.round(ny * 100) / 100);
    if (!useCustomFocus && focusScale <= NEUTRAL_SCREEN_FOCUS.focusScale) {
      setFocusScale(1.65);
    }
  };

  const renderScreenVideo = () =>
    selectedRec ? (
      <video
        ref={scrPreviewRef}
        src={getScreenRecordingUrl(selectedRec.id)}
        muted
        playsInline
        preload="auto"
        className="pip-preview-screen"
        style={{ opacity: preset === 'corner-shrink' ? frame.screenOpacity : 1 }}
      />
    ) : (
      <div className="pip-preview-screen pip-preview-placeholder">未选择录屏</div>
    );

  const pipStage = (
    <div
      className={`pip-preview-stage${preset === 'screen-focus' ? ' is-focus-pickable' : ''}`}
      data-aspect-ratio={effectiveAspectRatio}
      data-pip-preset={preset}
      data-browser-style={frame.browserFrame?.style}
      title={preset === 'screen-focus' ? '点击画面可直接设置聚焦目标位置' : undefined}
      onClick={handleStageFocusClick}
      style={{
        aspectRatio: isLandscape ? '16 / 9' : '9 / 16',
        width: isLandscape ? '100%' : 'auto',
        height: isLandscape ? 'auto' : '100%',
      }}
    >
      {frame.backdropOpacity > 0 && (
        <div
          className={`pip-stage-backdrop pip-backdrop-${preset}`}
          style={{ opacity: frame.backdropOpacity }}
        />
      )}

      {preset === 'browser-window' && frame.browserFrame ? (
        <div
          className="pip-browser-window stage-pip-layer"
          style={{
            left: `${frame.browserFrame.leftPct}%`,
            top: `${frame.browserFrame.topPct}%`,
            width: `${frame.browserFrame.widthPct}%`,
            height: `${frame.browserFrame.heightPct}%`,
            borderRadius: `${frame.browserFrame.borderRadiusPx}px`,
            opacity: frame.browserFrame.opacity,
            transform: `translateY(${frame.browserFrame.translateYPct}%) scale(${frame.browserFrame.scale})`,
          }}
        >
          <div className="pip-browser-chrome">
            <div className="pip-browser-dots" aria-hidden="true">
              <span className="dot-r" />
              <span className="dot-y" />
              <span className="dot-g" />
            </div>
            <div className="pip-browser-url">
              {frame.browserFrame.titleText ? `${frame.browserFrame.titleText} · ` : ''}
              {frame.browserFrame.urlText}
            </div>
          </div>
          <div className="pip-browser-viewport">{renderScreenVideo()}</div>
        </div>
      ) : preset === 'person-split' ? (
        <div
          className="pip-split-screen-pane stage-pip-layer"
          style={{
            left: `${frame.screenRect.leftPct}%`,
            top: `${frame.screenRect.topPct}%`,
            width: `${frame.screenRect.widthPct}%`,
            height: `${frame.screenRect.heightPct}%`,
            borderRadius: `${frame.screenRect.borderRadiusPx}px`,
            opacity: frame.screenRect.opacity,
          }}
        >
          {renderScreenVideo()}
        </div>
      ) : preset === 'screen-focus' && frame.screenFocus ? (
        <div className="pip-focus-viewport stage-pip-layer">
          <div
            className="pip-focus-transform"
            style={{
              transform: `translate(${frame.screenFocus.translateXPct}%, ${frame.screenFocus.translateYPct}%) scale(${frame.screenFocus.scale})`,
            }}
          >
            {renderScreenVideo()}
          </div>
          {frame.screenFocus.ringOpacity > 0.01 && (
            <div
              className="pip-focus-pulse"
              style={{
                left: `${frame.screenFocus.targetX * 100}%`,
                top: `${frame.screenFocus.targetY * 100}%`,
                opacity: frame.screenFocus.ringOpacity,
              }}
            />
          )}
          <div
            className="pip-focus-editor-pin"
            style={{
              left: `${frame.screenFocus.targetX * 100}%`,
              top: `${frame.screenFocus.targetY * 100}%`,
            }}
          />
        </div>
      ) : (
        renderScreenVideo()
      )}

      {frame.showCamera && (
        <div
          className="pip-preview-camera-box"
          style={{
            left: `${frame.leftPct}%`,
            top: `${frame.topPct}%`,
            width: `${frame.widthPct}%`,
            height: `${frame.heightPct}%`,
            borderRadius: `${frame.borderRadiusPx}px`,
          }}
        >
          {camAsset?.objectUrl ? (
            <video
              ref={camPreviewRef}
              src={camAsset.objectUrl}
              muted
              playsInline
              preload="auto"
              className={`pip-preview-camera-video${frame.cameraObjectFit === 'cover' ? ' is-cover' : ''}`}
            />
          ) : (
            <div className="pip-preview-placeholder">出镜画面</div>
          )}
        </div>
      )}
    </div>
  );

  const handleSavePreset = () => {
    savePipLayoutPreset(
      { corner, offsetX, offsetY, sizePct, borderRadius, transitionSec },
      typeof window !== 'undefined' ? window.localStorage : null,
    );
    setPresetSavedHint('已保存当前布局参数为默认预设（仅保存位置与动效参数）');
  };

  const handleSubmit = () => {
    if (!validation.ok) return;
    onSubmit(draftData, Math.round(safeDuration * 100) / 100, editingClipId);
  };

  return (
    <div
      className="image-motion-backdrop"
      data-testid="pip-motion-editor"
      role="dialog"
      aria-modal="true"
      aria-label="画中画运镜编辑器"
    >
      <div className="image-motion-modal pip-motion-modal">
        <div className="image-motion-head">
          <div className="image-motion-title">
            <PictureInPicture2 size={16} />
            <span>{presetMeta.name} · 画中画运镜</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} data-testid="pip-motion-close">
            <X size={14} /> 关闭
          </button>
        </div>

        <div className="image-motion-body">
          <div className="image-motion-canvas-col">
            {needsCamera && (!camAsset || camAsset.relinkStatus === 'missing_file') ? (
              <div className="image-motion-error" data-testid="pip-motion-error">
                请先在左侧导入并关联「人物出镜视频」，再使用「{presetMeta.name}」；或切换为无需人物的「浏览器窗口展开 / 录屏局部聚焦」。
              </div>
            ) : needsCamera && !camCoverage ? (
              <div className="image-motion-error" data-testid="pip-motion-error">
                当前游标（{fmtTime(targetStart).slice(0, 5)}）未落在出镜视频片段上，请将游标置于出镜段内，或切换无需人物的预设。
              </div>
            ) : screenRecordings.length === 0 ? (
              <div className="image-motion-error" data-testid="pip-motion-error">
                工作台素材库暂无录屏，请先在左侧「导入本地录屏」或点击顶部「录屏」。
              </div>
            ) : !validation.ok ? (
              <div className="image-motion-error" data-testid="pip-motion-error">
                {validation.error}
              </div>
            ) : (
              <div className="pip-coverage-ok" data-testid="pip-coverage-info">
                覆盖区间：{targetStart.toFixed(1)}s – {(targetStart + safeDuration).toFixed(1)}s（
                {needsCamera && camCoverage ? `出镜剩余可用 ${camCoverage.remainingSeconds.toFixed(1)}s` : '无需出镜，可配独立旁白'}
                {selectedRec && selectedRec.duration > 0 ? ` · 录屏 ${selectedRec.duration.toFixed(1)}s` : ''}）
              </div>
            )}

            {!hasPreviewAssets && (
              <div className="image-motion-toolbar">
                <span className="demo-badge small">动画示例</span>
                <span className="seg-note">
                  {needsCamera
                    ? '当前缺少出镜视频或录屏，主预览区展示实时动画示例（调整右侧参数即时生效，不写入项目）'
                    : '当前暂无录屏素材，主预览区展示实时动画示例（调整右侧参数即时生效，不写入项目）'}
                </span>
              </div>
            )}

            <div className="image-motion-stage-box">
              {hasPreviewAssets ? (
                pipStage
              ) : preset === 'corner-shrink' ? (
                <TemplateDemoVideo
                  src={isLandscape ? '/api/template-demos/pip-motion-landscape' : '/api/template-demos/pip-motion'}
                  title={presetMeta.name}
                  testId="pip-motion-editor-demo"
                  className="pip-preview-stage template-demo-modal-stage"
                  fallback={
                    <PipPresetDemoStage
                      preset="corner-shrink"
                      aspectRatio={effectiveAspectRatio}
                      customData={draftData}
                      modal
                    />
                  }
                />
              ) : (
                <PipPresetDemoStage
                  preset={preset}
                  aspectRatio={effectiveAspectRatio}
                  customData={draftData}
                  modal
                  testId={`pip-motion-editor-demo-${preset}`}
                />
              )}
            </div>

            {hasPreviewAssets && (
              <div className="image-motion-preview-ctrl">
                <button
                  type="button"
                  className="mini-btn primary"
                  onClick={() => {
                    if (!previewPlaying && previewTime >= safeDuration - 0.05) setPreviewTime(0);
                    setPreviewPlaying((v) => !v);
                  }}
                  data-testid="pip-preview-play"
                >
                  {previewPlaying ? <Pause size={13} /> : <Play size={13} />}
                  {previewPlaying ? '暂停' : '预览'}
                </button>
                <input
                  type="range"
                  min={0}
                  max={safeDuration}
                  step={0.02}
                  value={Math.min(previewTime, safeDuration)}
                  onChange={(e) => {
                    setPreviewPlaying(false);
                    setPreviewTime(Number(e.target.value));
                  }}
                  aria-label="画中画预览进度"
                />
                <span className="seg-note">
                  {previewTime.toFixed(1)}s / {safeDuration.toFixed(1)}s
                </span>
              </div>
            )}
          </div>

          <div className="image-motion-side-col">
            <div className="im-field">
              <span>选择画中画动效预设</span>
              <div className="pip-preset-picker" role="group" aria-label="画中画预设" data-testid="pip-motion-preset-picker">
                {editorPresets.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`pip-preset-tab${preset === item.id ? ' on' : ''}`}
                    aria-pressed={preset === item.id}
                    data-testid={`pip-preset-option-${item.id}`}
                    onClick={() => handleSelectPreset(item.id)}
                  >
                    <strong>{item.name}</strong>
                    <span>{item.requiresCamera ? '含人物出镜' : '支持无人物/旁白'}</span>
                  </button>
                ))}
              </div>
              <span className="seg-note">{presetMeta.summary}</span>
            </div>

            <label className="im-field">
              <span>选择录屏（来自工作台现有素材库）</span>
              <select
                value={screenRecordingId}
                data-testid="pip-motion-recording"
                onChange={(e) => {
                  setScreenRecordingId(e.target.value);
                  setPreviewTime(0);
                }}
              >
                {screenRecordings.length === 0 ? (
                  <option value="">暂无可用录屏</option>
                ) : (
                  screenRecordings.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}（{r.duration > 0 ? `${r.duration.toFixed(1)}s` : '未知时长'}）
                    </option>
                  ))
                )}
              </select>
            </label>

            <div className="im-field-grid">
              <label className="im-field">
                <span>片段长度（秒）</span>
                <input
                  type="number"
                  min={MIN_PIP_DURATION}
                  max={120}
                  step={0.1}
                  value={duration}
                  data-testid="pip-motion-duration"
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) setDuration(Math.max(0.1, v));
                  }}
                />
              </label>

              <label className="im-field">
                <span>过渡速度（{transitionSec.toFixed(2)}s）</span>
                <input
                  type="range"
                  min={MIN_PIP_TRANSITION}
                  max={MAX_PIP_TRANSITION}
                  step={0.05}
                  value={transitionSec}
                  data-testid="pip-motion-transition"
                  onChange={(e) => setTransitionSec(Number(e.target.value))}
                />
              </label>
            </div>

            {preset === 'corner-shrink' && (
              <>
                <label className="im-field">
                  <span>小窗位置</span>
                  <select
                    value={corner}
                    data-testid="pip-motion-corner"
                    onChange={(e) => setCorner(e.target.value as PipCorner)}
                  >
                    {CORNER_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="im-field-grid">
                  <label className="im-field">
                    <span>水平偏移（{offsetX}%）</span>
                    <input
                      type="range"
                      min={0}
                      max={25}
                      step={1}
                      value={offsetX}
                      onChange={(e) => setOffsetX(Number(e.target.value))}
                    />
                  </label>
                  <label className="im-field">
                    <span>垂直偏移（{offsetY}%）</span>
                    <input
                      type="range"
                      min={0}
                      max={25}
                      step={1}
                      value={offsetY}
                      onChange={(e) => setOffsetY(Number(e.target.value))}
                    />
                  </label>
                </div>

                <div className="im-field-grid">
                  <label className="im-field">
                    <span>小窗大小（{sizePct}%）</span>
                    <input
                      type="range"
                      min={15}
                      max={50}
                      step={1}
                      value={sizePct}
                      data-testid="pip-motion-size"
                      onChange={(e) => setSizePct(Number(e.target.value))}
                    />
                  </label>
                  <label className="im-field">
                    <span>圆角（{borderRadius}px）</span>
                    <input
                      type="range"
                      min={0}
                      max={32}
                      step={1}
                      value={borderRadius}
                      onChange={(e) => setBorderRadius(Number(e.target.value))}
                    />
                  </label>
                </div>

                <div className="pip-preset-row">
                  <button
                    type="button"
                    className="mini-btn"
                    data-testid="pip-motion-save-preset"
                    onClick={handleSavePreset}
                  >
                    <Bookmark size={13} /> 保存为默认预设
                  </button>
                  {presetSavedHint && <span className="seg-note">{presetSavedHint}</span>}
                </div>
              </>
            )}

            {preset === 'browser-window' && (
              <>
                <label className="im-field">
                  <span>窗口风格</span>
                  <select value={browserStyle} data-testid="pip-browser-style" onChange={(e) => { const value = e.target.value; setBrowserStyle(value === 'amber' || value === 'blue-glass' ? value : 'classic'); }}>
                    <option value="classic">经典</option>
                    <option value="blue-glass">蓝色玻璃</option>
                    <option value="amber">炭黑琥珀</option>
                  </select>
                </label>
                <label className="im-field">
                  <span>地址栏文案</span>
                  <input
                    type="text"
                    value={browserUrl}
                    maxLength={120}
                    placeholder={DEFAULT_BROWSER_URL}
                    data-testid="pip-browser-url"
                    onChange={(e) => setBrowserUrl(e.target.value)}
                  />
                </label>

                <label className="im-field">
                  <span>窗口标题（选填）</span>
                  <input
                    type="text"
                    value={browserTitle}
                    maxLength={60}
                    placeholder="如：功能演示"
                    data-testid="pip-browser-title"
                    onChange={(e) => setBrowserTitle(e.target.value)}
                  />
                </label>

                <div className="im-field-grid">
                  <label className="im-field">
                    <span>外边距（{framePaddingPct}%）</span>
                    <input
                      type="range"
                      min={MIN_BROWSER_PADDING_PCT}
                      max={MAX_BROWSER_PADDING_PCT}
                      step={1}
                      value={framePaddingPct}
                      data-testid="pip-browser-padding"
                      onChange={(e) => setFramePaddingPct(Number(e.target.value))}
                    />
                  </label>
                  <label className="im-field">
                    <span>窗口圆角（{borderRadius}px）</span>
                    <input
                      type="range"
                      min={0}
                      max={32}
                      step={1}
                      value={borderRadius}
                      onChange={(e) => setBorderRadius(Number(e.target.value))}
                    />
                  </label>
                </div>
                <span className="seg-note">
                  底部自动预留字幕安全区，适合有旁白无人物的软件操作讲解。
                </span>
              </>
            )}

            {preset === 'person-split' && (
              <>
                <div className="im-field">
                  <span>当前画幅自适应：{isLandscape ? '16:9 侧栏布局' : '9:16 上下布局'}</span>
                  <select
                    value={splitSide}
                    data-testid="pip-split-side"
                    onChange={(e) => setSplitSide(e.target.value as PipSplitSide)}
                  >
                    <option value="right">
                      {isLandscape ? '录屏在左 · 人物在右侧栏' : '录屏在上 · 人物在下（字幕上方）'}
                    </option>
                    <option value="left">
                      {isLandscape ? '人物在左侧栏 · 录屏在右' : '人物在上 · 录屏在下（字幕上方）'}
                    </option>
                  </select>
                </div>

                <div className="im-field-grid">
                  <label className="im-field">
                    <span>人物占比（{splitRatioPct}%）</span>
                    <input
                      type="range"
                      min={MIN_SPLIT_RATIO_PCT}
                      max={MAX_SPLIT_RATIO_PCT}
                      step={1}
                      value={splitRatioPct}
                      data-testid="pip-split-ratio"
                      onChange={(e) => setSplitRatioPct(Number(e.target.value))}
                    />
                  </label>
                  <label className="im-field">
                    <span>圆角（{borderRadius}px）</span>
                    <input
                      type="range"
                      min={0}
                      max={32}
                      step={1}
                      value={borderRadius}
                      onChange={(e) => setBorderRadius(Number(e.target.value))}
                    />
                  </label>
                </div>
                <span className="seg-note">
                  同一工程切换 16:9 / 9:16 或双画幅导出时会自动适配侧栏与上下布局。
                </span>
              </>
            )}

            {preset === 'screen-focus' && (
              <>
                <div className="pip-focus-hint-row">
                  <span className="seg-note">
                    {useCustomFocus
                      ? `自定义目标：X ${Math.round(focusX * 100)}% · Y ${Math.round(focusY * 100)}% · ${focusScale.toFixed(2)}×`
                      : `中立设置：居中偏上 ${NEUTRAL_SCREEN_FOCUS.focusScale.toFixed(2)}×（自动避开边缘截断）`}
                  </span>
                  {useCustomFocus ? (
                    <button
                      type="button"
                      className="mini-btn"
                      data-testid="pip-focus-reset-neutral"
                      onClick={() => {
                        setUseCustomFocus(false);
                        setFocusX(NEUTRAL_SCREEN_FOCUS.focusX);
                        setFocusY(NEUTRAL_SCREEN_FOCUS.focusY);
                        setFocusScale(NEUTRAL_SCREEN_FOCUS.focusScale);
                      }}
                    >
                      <RotateCcw size={12} /> 恢复中立
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="mini-btn"
                      data-testid="pip-focus-enable-custom"
                      onClick={() => {
                        setUseCustomFocus(true);
                        setFocusScale(1.65);
                      }}
                    >
                      <Crosshair size={12} /> 自定义聚焦点
                    </button>
                  )}
                </div>

                <div className="im-field-grid">
                  <label className="im-field">
                    <span>目标水平 X（{Math.round(focusX * 100)}%）</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={Math.round(focusX * 100)}
                      data-testid="pip-focus-x"
                      onChange={(e) => {
                        setUseCustomFocus(true);
                        setFocusX(Math.round(Number(e.target.value)) / 100);
                      }}
                    />
                  </label>
                  <label className="im-field">
                    <span>目标垂直 Y（{Math.round(focusY * 100)}%）</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={Math.round(focusY * 100)}
                      data-testid="pip-focus-y"
                      onChange={(e) => {
                        setUseCustomFocus(true);
                        setFocusY(Math.round(Number(e.target.value)) / 100);
                      }}
                    />
                  </label>
                </div>

                <label className="im-field">
                  <span>推近倍数（{focusScale.toFixed(2)}×）</span>
                  <input
                    type="range"
                    min={MIN_FOCUS_SCALE}
                    max={MAX_FOCUS_SCALE}
                    step={0.05}
                    value={focusScale}
                    data-testid="pip-focus-scale"
                    onChange={(e) => {
                      setUseCustomFocus(true);
                      setFocusScale(Number(e.target.value));
                    }}
                  />
                </label>

                <span className="seg-note">
                  也可直接点击左侧预览画面定位聚焦点；边界自动钳位，确保不露黑边且避免截断边缘关键内容。
                </span>
              </>
            )}
          </div>
        </div>

        <div className="image-motion-foot">
          <span className="seg-note">
            共享出镜原声与旁白互斥逻辑，录屏自动静音；支持存档重开与横竖版一致导出。
          </span>
          <button type="button" className="mini-btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="mini-btn primary"
            disabled={!validation.ok}
            onClick={handleSubmit}
            data-testid="pip-motion-insert"
          >
            {editingClipId ? '保存修改' : '插入到游标'}
          </button>
        </div>
      </div>
    </div>
  );
}
