import { useEffect, useRef, useState } from 'react';
import { Crosshair, Image as ImageIcon, Loader2, Pause, Play, Plus, Trash2, Upload, X } from 'lucide-react';
import type { ImageMotionClipData, ImageMotionFocusPoint } from '../types';
import {
  computeImageMotionDuration,
  DEFAULT_FOCUS_HOLD_SEC,
  DEFAULT_FOCUS_ZOOM,
  getImageUrl,
  uploadImageFile,
} from '../engine/imageMotion';
import { uid } from '../engine/localPlanGenerator';
import { getCanvasSize, normalizeAspectRatio, type CanvasAspectRatio } from '../engine/canvasFormat';
import { ImageMotionStage } from './ImageMotionStage';
import { TemplateDemoVideo } from './TemplateDemoVideo';

interface Props {
  open: boolean;
  projectEpoch: number;
  editingClipId: string | null;
  initialData: ImageMotionClipData | null;
  initialDuration?: number;
  aspectRatio?: CanvasAspectRatio;
  onClose: () => void;
  onSubmit: (data: ImageMotionClipData, editingClipId: string | null) => void;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Math.round(v * 1000) / 1000));
}

export function ImageMotionEditor({
  open,
  projectEpoch,
  editingClipId,
  initialData,
  initialDuration,
  aspectRatio,
  onClose,
  onSubmit,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const sessionEpochRef = useRef(0);

  const [imageId, setImageId] = useState<string>('');
  const [width, setWidth] = useState<number>(1920);
  const [height, setHeight] = useState<number>(1080);
  const [displayName, setDisplayName] = useState<string>('');
  const [focusPoints, setFocusPoints] = useState<ImageMotionFocusPoint[]>([]);
  const [selectedPointId, setSelectedPointId] = useState<string | null>(null);
  const [repositionMode, setRepositionMode] = useState(false);

  const [mode, setMode] = useState<'pick' | 'preview'>('pick');
  const [previewTime, setPreviewTime] = useState(0);
  const [previewPlaying, setPreviewPlaying] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 打开或切换编辑目标时重置本地草稿并取消未完成上传
  useEffect(() => {
    sessionEpochRef.current += 1;
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    setUploading(false);
    setError(null);
    setMode('pick');
    setPreviewTime(0);
    setPreviewPlaying(false);
    setRepositionMode(false);

    if (!open) return;

    if (initialData) {
      setImageId(initialData.imageId);
      setWidth(initialData.width);
      setHeight(initialData.height);
      setDisplayName(initialData.displayName);
      const pts = initialData.focusPoints.map((pt) => ({ ...pt }));
      setFocusPoints(pts);
      setSelectedPointId(pts[0]?.id ?? null);
    } else {
      setImageId('');
      setWidth(1920);
      setHeight(1080);
      setDisplayName('');
      setFocusPoints([]);
      setSelectedPointId(null);
    }
  }, [open, editingClipId, initialData, projectEpoch]);

  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort();
    };
  }, []);

  const previewDuration =
    editingClipId && initialDuration && initialDuration > 0
      ? initialDuration
      : computeImageMotionDuration(focusPoints);

  useEffect(() => {
    if (!open || mode !== 'preview' || !previewPlaying) return;
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setPreviewTime((t) => {
        const next = t + dt;
        if (next >= previewDuration) {
          setPreviewPlaying(false);
          return previewDuration;
        }
        return next;
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [open, mode, previewPlaying, previewDuration]);

  if (!open) return null;

  const handleFileChange = async (file: File) => {
    const startProjEpoch = projectEpoch;
    const startSessionEpoch = ++sessionEpochRef.current;
    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    setUploading(true);
    setError(null);
    try {
      const uploaded = await uploadImageFile(file, controller.signal);
      if (startProjEpoch !== projectEpoch || startSessionEpoch !== sessionEpochRef.current) return;
      setImageId(uploaded.id);
      setWidth(uploaded.width);
      setHeight(uploaded.height);
      setDisplayName(uploaded.displayName);
      setMode('pick');
      setPreviewTime(0);
      setPreviewPlaying(false);
    } catch (err) {
      if (startProjEpoch !== projectEpoch || startSessionEpoch !== sessionEpochRef.current) return;
      if (err instanceof Error && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : '上传图片失败');
    } finally {
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
      }
      if (startProjEpoch === projectEpoch && startSessionEpoch === sessionEpochRef.current) {
        setUploading(false);
      }
    }
  };

  const addFocusPoint = (x = 0.5, y = 0.5) => {
    if (focusPoints.length >= 3) return;
    const id = uid('fp');
    const nextIdx = focusPoints.length + 1;
    const pt: ImageMotionFocusPoint = {
      id,
      x: clamp01(x),
      y: clamp01(y),
      label: `重点 ${nextIdx}`,
      zoom: DEFAULT_FOCUS_ZOOM,
      holdSec: DEFAULT_FOCUS_HOLD_SEC,
    };
    setFocusPoints((prev) => [...prev, pt]);
    setSelectedPointId(id);
    setRepositionMode(false);
  };

  const updatePoint = (id: string, patch: Partial<ImageMotionFocusPoint>) => {
    setFocusPoints((prev) => prev.map((pt) => (pt.id === id ? { ...pt, ...patch } : pt)));
  };

  const removePoint = (id: string) => {
    setFocusPoints((prev) => {
      const next = prev.filter((pt) => pt.id !== id);
      if (selectedPointId === id) {
        setSelectedPointId(next[0]?.id ?? null);
      }
      return next;
    });
    setRepositionMode(false);
  };

  const handlePickClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!imageId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = clamp01((e.clientX - rect.left) / rect.width);
    const y = clamp01((e.clientY - rect.top) / rect.height);

    if ((repositionMode || focusPoints.length >= 3) && selectedPointId) {
      updatePoint(selectedPointId, { x, y });
      setRepositionMode(false);
      return;
    }

    if (focusPoints.length < 3) {
      addFocusPoint(x, y);
    }
  };

  const handleMarkerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, pt: ImageMotionFocusPoint) => {
    const step = e.shiftKey ? 0.05 : 0.01;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      updatePoint(pt.id, { x: clamp01(pt.x - step) });
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      updatePoint(pt.id, { x: clamp01(pt.x + step) });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      updatePoint(pt.id, { y: clamp01(pt.y - step) });
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      updatePoint(pt.id, { y: clamp01(pt.y + step) });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removePoint(pt.id);
    }
  };

  const draftData: ImageMotionClipData | null = imageId
    ? {
        imageId,
        width,
        height,
        displayName: displayName.trim() || '单图多焦点',
        focusPoints,
      }
    : null;

  const resolvedAspect = normalizeAspectRatio(aspectRatio);
  const previewCanvas = getCanvasSize(resolvedAspect);
  const previewAspectNumber = previewCanvas.width / previewCanvas.height;

  const canInsert = Boolean(imageId && focusPoints.length >= 1 && focusPoints.length <= 3 && !uploading);

  return (
    <div className="image-motion-backdrop" data-testid="image-motion-editor" role="dialog" aria-modal="true" aria-label="单图多焦点编辑器">
      <div className="image-motion-modal">
        <div className="image-motion-head">
          <div className="image-motion-title">
            <ImageIcon size={16} />
            <span>{editingClipId ? '编辑图片动效 · 单图多焦点' : '图片动效编辑器 · 单图多焦点'}</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭编辑器">
            <X size={16} /> 关闭
          </button>
        </div>

        <div className="image-motion-body">
          <div className="image-motion-canvas-col">
            <div className="image-motion-toolbar">
              <button
                type="button"
                className="mini-btn primary"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                {uploading ? <Loader2 size={13} className="spin" /> : <Upload size={13} />}
                {imageId ? '更换图片' : '上传图片 (JPG/PNG/WebP)'}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                hidden
                accept="image/jpeg,image/png,image/webp"
                data-testid="image-motion-file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFileChange(f);
                  e.target.value = '';
                }}
              />

              <div className="seg-tabs small" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'pick'}
                  className={mode === 'pick' ? 'on' : ''}
                  onClick={() => {
                    setPreviewPlaying(false);
                    setMode('pick');
                  }}
                >
                  拾取焦点
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'preview'}
                  className={mode === 'preview' ? 'on' : ''}
                  disabled={!imageId || focusPoints.length === 0}
                  onClick={() => {
                    setPreviewTime(0);
                    setPreviewPlaying(true);
                    setMode('preview');
                  }}
                >
                  动画预览
                </button>
              </div>
            </div>

            {error && <div className="image-motion-error">{error}</div>}
            {!imageId && (
              <div className="image-motion-toolbar">
                <span className="demo-badge small">示例视频</span>
                <span className="seg-note">尚未上传图片，当前预览为效果示例；上传图片后即可拾取焦点并编辑</span>
              </div>
            )}

            <div className="image-motion-stage-box">
              {!imageId ? (
                <TemplateDemoVideo
                  src={aspectRatio === '16:9' ? '/api/template-demos/image-focus-landscape' : '/api/template-demos/image-focus'}
                  title="单图多焦点"
                  testId="image-motion-editor-demo"
                  className="image-motion-preview-wrap template-demo-modal-stage"
                  fallback={(
                    <div className="image-motion-empty">
                      <ImageIcon size={28} />
                      <div>请先上传一张 JPEG / PNG / WebP 图片（最大 12MB）</div>
                      <div className="seg-note">上传后在原图上点击 1—3 个焦点，即可生成平滑镜头推拉与标注</div>
                    </div>
                  )}
                />
              ) : mode === 'pick' ? (
                <div className="image-motion-pick-wrap">
                  <div
                    className={'image-motion-pick' + (repositionMode ? ' repositioning' : '')}
                    data-testid="image-motion-pick"
                    style={{ aspectRatio: `${width} / ${height}` }}
                    onClick={handlePickClick}
                    title={
                      repositionMode
                        ? '点击图片任意位置重新定位当前选中焦点'
                        : focusPoints.length < 3
                          ? '点击图片添加焦点（最多 3 个）'
                          : '已达 3 个焦点，点击可重定位当前选中焦点'
                    }
                  >
                    <img src={getImageUrl(imageId)} alt={displayName || '待标注图片'} draggable={false} />
                    {focusPoints.map((pt, idx) => {
                      const isSel = pt.id === selectedPointId;
                      return (
                        <button
                          key={pt.id}
                          type="button"
                          className={'im-marker' + (isSel ? ' selected' : '')}
                          style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
                          aria-label={`焦点 ${idx + 1}: ${pt.label || '未命名'} (${Math.round(pt.x * 100)}%, ${Math.round(pt.y * 100)}%)`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedPointId(pt.id);
                          }}
                          onKeyDown={(e) => handleMarkerKeyDown(e, pt)}
                        >
                          {idx + 1}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                draftData && (
                  <div className="image-motion-preview-fit">
                    <div
                      className="image-motion-preview-wrap image-motion-preview-stage-wrap"
                      data-aspect-ratio={resolvedAspect}
                      style={{
                        aspectRatio: `${previewCanvas.width} / ${previewCanvas.height}`,
                        width: `min(100cqw, calc(100cqh * ${previewAspectNumber}))`,
                      }}
                    >
                      <ImageMotionStage
                        data={draftData}
                        localTime={previewTime}
                        clipDuration={previewDuration}
                        testId="image-motion-preview-stage"
                      />
                    </div>
                  </div>
                )
              )}
            </div>

            {mode === 'preview' && imageId && (
              <div className="image-motion-preview-ctrl">
                <button
                  type="button"
                  className="mini-btn primary"
                  onClick={() => {
                    if (!previewPlaying && previewTime >= previewDuration - 0.05) {
                      setPreviewTime(0);
                    }
                    setPreviewPlaying((v) => !v);
                  }}
                >
                  {previewPlaying ? <Pause size={13} /> : <Play size={13} />}
                  {previewPlaying ? '暂停' : '播放预览'}
                </button>
                <input
                  type="range"
                  min={0}
                  max={previewDuration}
                  step={0.02}
                  value={previewTime}
                  onChange={(e) => {
                    setPreviewPlaying(false);
                    setPreviewTime(Number(e.target.value));
                  }}
                />
                <span className="seg-note">
                  {previewTime.toFixed(1)}s / {previewDuration.toFixed(1)}s
                </span>
              </div>
            )}
          </div>

          <div className="image-motion-side-col">
            <div className="image-motion-meta-box">
              <div className="as-title">1. 图片信息</div>
              {imageId ? (
                <div className="seg-note">
                  {displayName} · {width}×{height}
                </div>
              ) : (
                <div className="seg-note">尚未上传图片</div>
              )}
            </div>

            <div className="image-motion-points-head">
              <strong>2. 焦点标注（{focusPoints.length}/3）</strong>
              <button
                type="button"
                className="mini-btn"
                data-testid="image-motion-add-point"
                disabled={!imageId || focusPoints.length >= 3}
                onClick={() => {
                  const offset = focusPoints.length * 0.15;
                  addFocusPoint(Math.min(0.8, 0.35 + offset), Math.min(0.8, 0.35 + offset));
                }}
              >
                <Plus size={13} /> 添加焦点
              </button>
            </div>

            <div className="image-motion-points-list">
              {focusPoints.length === 0 && (
                <div className="asset-empty">
                  {imageId ? '点击左侧图片或「添加焦点」设置 1—3 个焦点' : '上传图片后可添加焦点'}
                </div>
              )}
              {focusPoints.map((pt, idx) => {
                const isSel = pt.id === selectedPointId;
                return (
                  <div
                    key={pt.id}
                    className={'im-point-card' + (isSel ? ' selected' : '')}
                    onClick={() => setSelectedPointId(pt.id)}
                  >
                    <div className="im-point-card-head">
                      <span className="im-point-badge">焦点 {idx + 1}</span>
                      <button
                        type="button"
                        className={'mini-btn' + (isSel && repositionMode ? ' primary' : '')}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedPointId(pt.id);
                          setMode('pick');
                          setRepositionMode((v) => (isSel ? !v : true));
                        }}
                        title="点击后在原图上重新定位此焦点"
                      >
                        <Crosshair size={12} /> {isSel && repositionMode ? '请在图上点击' : '重新定位'}
                      </button>
                      <button
                        type="button"
                        className="mini-btn"
                        aria-label={`删除焦点 ${idx + 1}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          removePoint(pt.id);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>

                    <label className="im-field">
                      <span>标注文字</span>
                      <input
                        type="text"
                        data-testid="image-motion-label"
                        value={pt.label}
                        placeholder="输入短标注…"
                        maxLength={40}
                        onChange={(e) => updatePoint(pt.id, { label: e.target.value })}
                      />
                    </label>

                    <div className="im-field-grid">
                      <label className="im-field">
                        <span>停留(秒)</span>
                        <input
                          type="number"
                          min={0.3}
                          max={6}
                          step={0.1}
                          value={pt.holdSec ?? DEFAULT_FOCUS_HOLD_SEC}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) {
                              updatePoint(pt.id, { holdSec: Math.max(0.3, Math.min(6, v)) });
                            }
                          }}
                        />
                      </label>
                      <label className="im-field">
                        <span>放大倍率</span>
                        <input
                          type="number"
                          min={1.2}
                          max={3.5}
                          step={0.1}
                          value={pt.zoom ?? DEFAULT_FOCUS_ZOOM}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) {
                              updatePoint(pt.id, { zoom: Math.max(1.2, Math.min(3.5, v)) });
                            }
                          }}
                        />
                      </label>
                      <label className="im-field">
                        <span>X (%)</span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={1}
                          aria-label={`焦点 ${idx + 1} X 坐标百分比`}
                          value={Math.round(pt.x * 100)}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) {
                              updatePoint(pt.id, { x: clamp01(v / 100) });
                            }
                          }}
                        />
                      </label>
                      <label className="im-field">
                        <span>Y (%)</span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={1}
                          aria-label={`焦点 ${idx + 1} Y 坐标百分比`}
                          value={Math.round(pt.y * 100)}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) {
                              updatePoint(pt.id, { y: clamp01(v / 100) });
                            }
                          }}
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="image-motion-foot">
          <span className="seg-note">默认流程：全图 → 依次聚焦标注并停留 → 回全图（预计 {previewDuration.toFixed(1)}s）</span>
          <button type="button" className="mini-btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="mini-btn primary"
            data-testid="image-motion-insert"
            disabled={!canInsert}
            onClick={() => {
              if (!draftData) return;
              onSubmit(draftData, editingClipId);
            }}
          >
            {editingClipId ? '保存修改' : '插入到游标'}
          </button>
        </div>
      </div>
    </div>
  );
}
