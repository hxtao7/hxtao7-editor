import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Music,
  RefreshCw,
  Square,
  Upload,
  X,
} from 'lucide-react';
import type { ProjectState } from '../types';
import { getCanvasSize, normalizeAspectRatio, type CanvasAspectRatio } from '../engine/canvasFormat';
import { EXPORT_FPS, validateProjectForExport } from '../engine/exportClient';
import { getImageUrl } from '../engine/imageMotion';
import { fmtSize, fmtTime } from '../engine/media';
import { timelineDuration } from '../engine/projectState';
import type { useExportJob } from '../hooks/useExportJob';

interface ExportModalProps {
  open: boolean;
  state: ProjectState;
  exportJob: ReturnType<typeof useExportJob>;
  onClose: () => void;
}

const SERVER_EXPORT_DIR_LABEL = '06-项目素材/导出';

function getDisplayFileName(aspectRatio: CanvasAspectRatio, serverFileName?: string): string {
  const base = serverFileName?.trim() || 'output.mp4';
  const ratioTag = aspectRatio === '16:9' ? '_16x9' : '_9x16';
  const hasMp4 = base.toLowerCase().endsWith('.mp4');
  const stem = hasMp4 ? base.slice(0, -4) : base;
  if (stem.toLowerCase().endsWith(ratioTag)) {
    return base;
  }
  const cleanStem = stem.replace(/_(?:16x9|9x16)$/i, '');
  return hasMp4 ? `${cleanStem}${ratioTag}.mp4` : `${cleanStem}${ratioTag}`;
}

function getOrientationLabel(aspectRatio: CanvasAspectRatio): string {
  return aspectRatio === '16:9' ? '横屏 16:9（1920×1080）' : '竖屏 9:16（1080×1920）';
}

export function ExportModal({ open, state, exportJob, onClose }: ExportModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const batchVideoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const musicInputRef = useRef<HTMLInputElement | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [exportBoth, setExportBoth] = useState(false);
  const [imageMissingError, setImageMissingError] = useState<string | null>(null);

  const stopPreviewVideo = () => {
    const els = [videoRef.current, ...Object.values(batchVideoRefs.current)];
    for (const el of els) {
      if (!el) continue;
      try {
        el.pause();
        el.currentTime = 0;
      } catch {
        /* ignore */
      }
    }
  };

  useEffect(() => {
    if (!open) {
      stopPreviewVideo();
      setCopiedKey(null);
    }
  }, [open]);

  useEffect(() => {
    setCopiedKey(null);
  }, [exportJob.jobId]);

  useEffect(() => {
    if (!open) {
      setImageMissingError(null);
      return;
    }
    const imageClips = state.clips.filter((c) => Boolean(c.imageMotion) && c.duration > 0);
    if (imageClips.length === 0) {
      setImageMissingError(null);
      return;
    }
    const controller = new AbortController();
    void (async () => {
      for (const clip of imageClips) {
        const im = clip.imageMotion!;
        try {
          const res = await fetch(getImageUrl(im.imageId), { method: 'HEAD', signal: controller.signal });
          if (!res.ok) {
            if (!controller.signal.aborted) {
              setImageMissingError(
                `图片动效（${clip.label || im.displayName || im.imageId}）关联的本地图片文件不存在或已删除，请重新上传后再导出。`,
              );
            }
            return;
          }
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') return;
        }
      }
      if (!controller.signal.aborted) {
        setImageMissingError(null);
      }
    })();
    return () => controller.abort();
  }, [open, state.clips]);

  if (!open) return null;

  const preflight = validateProjectForExport(state);
  const hasCameraClip = state.clips.some((c) => c.track === 'camera' && c.duration > 0);
  const hasVoiceoverClip = state.clips.some((c) => c.track === 'voiceover' && c.duration > 0);
  const camAsset = state.assets.find((a) => a.role === 'camera');
  const voiAsset = state.assets.find((a) => a.role === 'voiceover');

  let sourceMissingError: string | null = null;
  if (preflight.ok) {
    if (hasCameraClip && !camAsset?.objectUrl) {
      sourceMissingError = '出镜视频源素材尚未生成本地预览链接，请重新关联出镜原片后再导出。';
    } else if (hasVoiceoverClip && !voiAsset?.objectUrl) {
      sourceMissingError = '旁白音频源素材尚未生成本地预览链接，请重新关联旁白音频后再导出。';
    }
  }

  const preflightError = !preflight.ok ? preflight.error : sourceMissingError ?? imageMissingError;
  const canStart = !exportJob.isRunning && preflight.ok && !sourceMissingError && !imageMissingError;
  const durationSec = preflight.ok ? preflight.durationSec : timelineDuration(state.clips);
  const warnings = exportJob.isRunning || exportJob.phase === 'completed'
    ? exportJob.warnings
    : preflight.ok
      ? preflight.warnings
      : [];

  const displayError = exportJob.isRunning
    ? null
    : exportJob.phase === 'failed' && exportJob.error
      ? exportJob.error
      : preflightError;

  const pct = Math.max(0, Math.min(100, Math.round(exportJob.progress * 100)));
  const projectRatio = normalizeAspectRatio(state.aspectRatio);
  const { width: targetWidth, height: targetHeight } = getCanvasSize(projectRatio);
  const isLandscape = projectRatio === '16:9';
  const modalTitle = exportBoth
    ? '导出成片（横竖各一份）'
    : isLandscape
      ? '导出横屏成片'
      : '导出竖屏成片';
  const hasBatchJobs = exportJob.batchJobs.length > 0;

  const handleHide = () => {
    stopPreviewVideo();
    onClose();
  };

  const handleCancel = () => {
    stopPreviewVideo();
    exportJob.cancelExport();
  };

  const handleStart = () => {
    stopPreviewVideo();
    if (exportBoth) {
      const secondary: CanvasAspectRatio = projectRatio === '16:9' ? '9:16' : '16:9';
      void exportJob.startSequentialExports(state, [projectRatio, secondary]);
    } else {
      void exportJob.startExport(state);
    }
  };

  const singleFileName = exportJob.fileName || 'output.mp4';
  const singleDisplayFileName = getDisplayFileName(projectRatio, exportJob.fileName);
  const saveDir = exportJob.jobId
    ? `${SERVER_EXPORT_DIR_LABEL}/${exportJob.jobId}`
    : SERVER_EXPORT_DIR_LABEL;
  const fullRelativePath = `${saveDir}/${singleFileName}`;

  const handleCopyPath = async (key: string, pathText: string) => {
    try {
      await navigator.clipboard?.writeText(pathText);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      className="export-backdrop"
      data-testid="export-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={modalTitle}
    >
      <div className="export-modal">
        <div className="export-head">
          <div className="export-title">
            <Upload size={16} />
            <span>{modalTitle}</span>
          </div>
          <button className="icon-btn" onClick={handleHide} data-testid="export-modal-close">
            <X size={14} /> {exportJob.isRunning ? '隐藏（后台继续）' : '关闭'}
          </button>
        </div>

        <div className="export-body">
          <div className="export-specs">
            <div className="export-spec-item">
              <span className="export-spec-label">目标规格</span>
              <strong>
                {exportBoth
                  ? `1920×1080 + 1080×1920 · ${EXPORT_FPS}fps`
                  : `${targetWidth}×${targetHeight} · ${EXPORT_FPS}fps`}
              </strong>
            </div>
            <div className="export-spec-item">
              <span className="export-spec-label">时间轴时长</span>
              <strong>{fmtTime(durationSec)}</strong>
            </div>
          </div>

          <label
            className="export-both-option"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              cursor: exportJob.isRunning ? 'not-allowed' : 'pointer',
              padding: '8px 10px',
              borderRadius: 8,
              border: '1px solid rgba(255,255,255,0.12)',
              background: exportBoth ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.03)',
              fontSize: 13,
              opacity: exportJob.isRunning ? 0.65 : 1,
            }}
          >
            <input
              type="checkbox"
              data-testid="export-both"
              checked={exportBoth}
              disabled={exportJob.isRunning}
              onChange={(e) => setExportBoth(e.target.checked)}
            />
            <span>横竖各一份</span>
            <span style={{ opacity: 0.7, fontSize: 12 }}>
              （使用同一份工程快照串行导出 1920×1080 与 1080×1920）
            </span>
          </label>

          {displayError && (
            <div className="export-state error" data-testid="export-error">
              <AlertCircle size={16} />
              <span>{displayError}</span>
            </div>
          )}

          {warnings.length > 0 && (
            <div className="export-state warn">
              <AlertTriangle size={15} />
              <ul className="export-warn-list">
                {warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="export-music-box">
            <div className="export-music-row">
              <label className="export-music-label" htmlFor="export-music-input">
                <Music size={14} /> 背景音乐（选填）
              </label>
              <div className="export-music-actions">
                <input
                  ref={musicInputRef}
                  id="export-music-input"
                  type="file"
                  accept="audio/*"
                  disabled={exportJob.isRunning}
                  data-testid="export-music"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    exportJob.setMusicFile(file);
                  }}
                />
                {exportJob.musicFile && !exportJob.isRunning && (
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => {
                      exportJob.setMusicFile(null);
                      if (musicInputRef.current) musicInputRef.current.value = '';
                    }}
                  >
                    清除
                  </button>
                )}
              </div>
            </div>
            <div className="export-vol-row">
              <span>音乐音量</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                disabled={exportJob.isRunning || !exportJob.musicFile}
                value={exportJob.musicVolume}
                onChange={(e) => exportJob.setMusicVolume(Number(e.target.value))}
                aria-label="背景音乐音量"
              />
              <span className="export-vol-val">{Math.round(exportJob.musicVolume * 100)}%</span>
            </div>
          </div>

          {!hasBatchJobs && exportJob.isRunning && (
            <div className="export-progress-box" data-testid="export-progress">
              <div className="export-progress-head">
                <span className="export-progress-stage">
                  <Loader2 size={14} className="spin" />
                  <span>{exportJob.stage || '正在导出…'}</span>
                </span>
                <span className="export-progress-pct">
                  {typeof exportJob.totalFrames === 'number' && exportJob.totalFrames > 0
                    ? `${exportJob.currentFrame ?? 0}/${exportJob.totalFrames} 帧 · `
                    : ''}
                  {pct}%
                </span>
              </div>
              <div className="export-progress-track">
                <div className="export-progress-fill" style={{ width: `${pct}%` }} />
              </div>
            </div>
          )}

          {!hasBatchJobs && exportJob.phase === 'cancelled' && (
            <div className="export-state cancelled">
              <span>已取消本轮导出任务。</span>
            </div>
          )}

          {!hasBatchJobs && exportJob.phase === 'completed' && exportJob.downloadUrl && (
            <div className="export-success-box" data-testid="export-success">
              <div className="export-success-head">
                <CheckCircle2 size={16} />
                <span>
                  {isLandscape ? '横屏' : '竖屏'}成片已导出到本机目录（未自动下载到浏览器）
                </span>
              </div>
              <div className="export-success-meta">
                <div>
                  <span className="export-spec-label">文件名：</span>
                  <strong>{singleDisplayFileName}</strong>
                  {typeof exportJob.fileSize === 'number' ? `（${fmtSize(exportJob.fileSize)}）` : ''}
                </div>
                <div>
                  <span className="export-spec-label">保存目录：</span>
                  <code style={{ userSelect: 'all' }}>{saveDir}</code>
                </div>
                <div>
                  <span className="export-spec-label">完整路径：</span>
                  <code style={{ userSelect: 'all' }}>{fullRelativePath}</code>
                </div>
              </div>
              <video
                ref={videoRef}
                className="export-video-player"
                controls
                playsInline
                preload="metadata"
                src={exportJob.downloadUrl}
              />
              <div className="export-success-links">
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => void handleCopyPath('single', fullRelativePath)}
                >
                  {copiedKey === 'single' ? <Check size={12} /> : <Copy size={12} />}
                  {copiedKey === 'single' ? '已复制路径' : '复制完整路径'}
                </button>
                <a
                  className="mini-btn"
                  href={exportJob.downloadUrl}
                  download={singleDisplayFileName}
                >
                  <Download size={12} /> 下载成片
                </a>
                <a
                  className="mini-btn"
                  href={exportJob.downloadUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink size={12} /> 在新标签页查看
                </a>
              </div>
            </div>
          )}

          {hasBatchJobs && (
            <div className="export-batch-list" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {exportJob.batchJobs.map((item) => {
                const itemPct = Math.max(0, Math.min(100, Math.round(item.progress * 100)));
                const itemOrientation = getOrientationLabel(item.aspectRatio);
                const itemDisplayFileName = getDisplayFileName(item.aspectRatio, item.fileName);
                const itemServerFileName = item.fileName || 'output.mp4';
                const itemSaveDir = item.jobId
                  ? `${SERVER_EXPORT_DIR_LABEL}/${item.jobId}`
                  : SERVER_EXPORT_DIR_LABEL;
                const itemFullPath = `${itemSaveDir}/${itemServerFileName}`;
                const itemKey = `${item.aspectRatio}-${item.jobId ?? 'pending'}`;
                const itemStatusLabel =
                  item.phase === 'completed'
                    ? '已完成'
                    : item.phase === 'failed'
                      ? '导出失败'
                      : item.phase === 'cancelled'
                        ? item.skippedReason ? '已停止' : '已取消'
                        : item.phase === 'staging' || item.phase === 'polling'
                          ? `导出中 ${itemPct}%`
                          : '等待中';

                return (
                  <div
                    key={item.aspectRatio}
                    style={{
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 8,
                      padding: 10,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                      <strong>{itemOrientation}</strong>
                      <span style={{ opacity: 0.8, fontSize: 12 }}>
                        {itemStatusLabel}
                        {item.jobId ? ` · 任务 ${item.jobId}` : ''}
                      </span>
                    </div>

                    {(item.phase === 'staging' || item.phase === 'polling') && (
                      <div className="export-progress-box" data-testid="export-progress">
                        <div className="export-progress-head">
                          <span className="export-progress-stage">
                            <Loader2 size={14} className="spin" />
                            <span>{item.stage || '正在导出…'}</span>
                          </span>
                          <span className="export-progress-pct">
                            {typeof item.totalFrames === 'number' && item.totalFrames > 0
                              ? `${item.currentFrame ?? 0}/${item.totalFrames} 帧 · `
                              : ''}
                            {itemPct}%
                          </span>
                        </div>
                        <div className="export-progress-track">
                          <div className="export-progress-fill" style={{ width: `${itemPct}%` }} />
                        </div>
                      </div>
                    )}

                    {item.phase === 'idle' && (
                      <div style={{ fontSize: 12, opacity: 0.75 }}>{item.stage || '等待前序任务完成…'}</div>
                    )}

                    {item.phase === 'failed' && (
                      <div className="export-state error">
                        <AlertCircle size={15} />
                        <span>{item.error || item.skippedReason || '导出失败'}</span>
                      </div>
                    )}

                    {item.phase === 'cancelled' && (
                      <div className="export-state cancelled">
                        <span>{item.skippedReason || '已取消本项导出任务。'}</span>
                      </div>
                    )}

                    {item.phase === 'completed' && item.downloadUrl && (
                      <div className="export-success-box">
                        <div className="export-success-head">
                          <CheckCircle2 size={16} />
                          <span>{itemOrientation} 已导出到本机目录</span>
                        </div>
                        <div className="export-success-meta">
                          <div>
                            <span className="export-spec-label">文件名：</span>
                            <strong>{itemDisplayFileName}</strong>
                            {typeof item.fileSize === 'number' ? `（${fmtSize(item.fileSize)}）` : ''}
                          </div>
                          <div>
                            <span className="export-spec-label">保存目录：</span>
                            <code style={{ userSelect: 'all' }}>{itemSaveDir}</code>
                          </div>
                          <div>
                            <span className="export-spec-label">完整路径：</span>
                            <code style={{ userSelect: 'all' }}>{itemFullPath}</code>
                          </div>
                        </div>
                        <video
                          ref={(el) => {
                            batchVideoRefs.current[item.aspectRatio] = el;
                          }}
                          className="export-video-player"
                          controls
                          playsInline
                          preload="metadata"
                          src={item.downloadUrl}
                        />
                        <div className="export-success-links">
                          <button
                            type="button"
                            className="mini-btn"
                            onClick={() => void handleCopyPath(itemKey, itemFullPath)}
                          >
                            {copiedKey === itemKey ? <Check size={12} /> : <Copy size={12} />}
                            {copiedKey === itemKey ? '已复制路径' : '复制完整路径'}
                          </button>
                          <a
                            className="mini-btn"
                            href={item.downloadUrl}
                            download={itemDisplayFileName}
                          >
                            <Download size={12} /> 下载成片
                          </a>
                          <a
                            className="mini-btn"
                            href={item.downloadUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <ExternalLink size={12} /> 在新标签页查看
                          </a>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="export-foot">
          {exportJob.isRunning ? (
            <>
              <button
                type="button"
                className="mini-btn warn"
                onClick={handleCancel}
                data-testid="export-cancel"
              >
                <Square size={12} /> 取消导出
              </button>
              <button type="button" className="mini-btn" onClick={handleHide}>
                隐藏窗口（后台继续）
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="mini-btn primary"
                disabled={!canStart}
                onClick={handleStart}
                data-testid="export-start"
              >
                {exportJob.phase === 'failed' ? (
                  <>
                    <RefreshCw size={13} /> 重试导出
                  </>
                ) : exportJob.phase === 'completed' ? (
                  <>
                    <RefreshCw size={13} /> 重新导出
                  </>
                ) : (
                  <>
                    <Upload size={13} /> 开始导出
                  </>
                )}
              </button>
              <button type="button" className="mini-btn" onClick={handleHide}>
                关闭
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
