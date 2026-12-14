import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { PictureInPictureClipData, PipPresetId } from '../types';
import {
  createDefaultPipClipData,
  evaluatePipMotionAt,
  getPipPresetMeta,
} from '../engine/pipMotion';

export interface PipPresetDemoStageProps {
  preset: PipPresetId;
  aspectRatio: '16:9' | '9:16';
  /** 编辑器内可传入当前草稿参数，使无素材示例也实时响应编辑改动 */
  customData?: PictureInPictureClipData;
  /** 是否以弹窗大舞台模式展示 */
  modal?: boolean;
  testId?: string;
}

const DEMO_RECORDING_ID = 'rec_00000000';
const DEMO_DURATION = 4.4;

function MockScreenArtwork({ preset, isLandscape }: { preset: PipPresetId; isLandscape: boolean }) {
  const uid = useId().replace(/:/g, '');
  const accent =
    preset === 'browser-window'
      ? '#38bdf8'
      : preset === 'person-split'
        ? '#34d399'
        : preset === 'screen-focus'
          ? '#ff8c2b'
          : '#a78bfa';

  return (
    <svg
      viewBox={isLandscape ? '0 0 320 180' : '0 0 240 160'}
      width="100%"
      height="100%"
      preserveAspectRatio="xMidYMid meet"
      className="pip-demo-svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`bg-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#121722" />
          <stop offset="100%" stopColor="#0b0e15" />
        </linearGradient>
        <linearGradient id={`bar-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor={accent} stopOpacity="0.95" />
          <stop offset="100%" stopColor="#60a5fa" stopOpacity="0.85" />
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" fill={`url(#bg-${uid})`} />

      {/* 顶部应用栏（自制原创界面，无第三方品牌） */}
      <rect x="0" y="0" width="100%" height="22" fill="#171d2a" />
      <circle cx="12" cy="11" r="3" fill={accent} />
      <rect x="20" y="8" width="44" height="6" rx="3" fill="#475569" />
      <rect x="72" y="8" width="28" height="6" rx="3" fill="#293244" />
      <rect x="106" y="8" width="28" height="6" rx="3" fill="#293244" />

      {/* 左侧导航栏 */}
      <rect x="8" y="30" width={isLandscape ? 54 : 42} height={isLandscape ? 140 : 120} rx="6" fill="#141a26" stroke="#242d3f" strokeWidth="1" />
      <rect x="14" y="40" width={isLandscape ? 42 : 30} height="7" rx="3" fill={accent} opacity="0.85" />
      <rect x="14" y="54" width={isLandscape ? 36 : 26} height="5" rx="2.5" fill="#334155" />
      <rect x="14" y="65" width={isLandscape ? 40 : 28} height="5" rx="2.5" fill="#334155" />
      <rect x="14" y="76" width={isLandscape ? 32 : 22} height="5" rx="2.5" fill="#263145" />

      {/* 主工作区卡片 */}
      <rect
        x={isLandscape ? 70 : 56}
        y="30"
        width={isLandscape ? 148 : 112}
        height={isLandscape ? 72 : 62}
        rx="7"
        fill="#151c29"
        stroke={preset === 'screen-focus' ? accent : '#263042'}
        strokeWidth={preset === 'screen-focus' ? '1.6' : '1'}
      />
      <rect x={isLandscape ? 80 : 64} y="40" width="52" height="6" rx="3" fill="#94a3b8" />
      <rect x={isLandscape ? 80 : 64} y="52" width={isLandscape ? 112 : 84} height="8" rx="4" fill={`url(#bar-${uid})`} />
      <rect x={isLandscape ? 80 : 64} y="66" width={isLandscape ? 86 : 64} height="5" rx="2.5" fill="#334155" />
      <rect x={isLandscape ? 80 : 64} y="76" width={isLandscape ? 64 : 48} height="5" rx="2.5" fill="#263145" />

      {/* 右侧状态卡 */}
      <rect
        x={isLandscape ? 226 : 174}
        y="30"
        width={isLandscape ? 86 : 58}
        height={isLandscape ? 72 : 62}
        rx="7"
        fill="#151c29"
        stroke="#263042"
        strokeWidth="1"
      />
      <circle cx={isLandscape ? 269 : 203} cy={isLandscape ? 62 : 58} r={isLandscape ? 18 : 13} fill="none" stroke="#263145" strokeWidth="5" />
      <circle
        cx={isLandscape ? 269 : 203}
        cy={isLandscape ? 62 : 58}
        r={isLandscape ? 18 : 13}
        fill="none"
        stroke={accent}
        strokeWidth="5"
        strokeDasharray={isLandscape ? '78 120' : '56 90'}
        strokeLinecap="round"
      />

      {/* 下半区折线/柱状示意 */}
      <rect
        x={isLandscape ? 70 : 56}
        y={isLandscape ? 110 : 100}
        width={isLandscape ? 242 : 176}
        height={isLandscape ? 60 : 50}
        rx="7"
        fill="#141a26"
        stroke="#242d3f"
        strokeWidth="1"
      />
      {[0, 1, 2, 3, 4, 5, 6].map((i) => {
        const h = [18, 28, 22, 34, 26, 40, 32][i] * (isLandscape ? 1 : 0.78);
        const bx = (isLandscape ? 86 : 68) + i * (isLandscape ? 31 : 22);
        const by = (isLandscape ? 160 : 142) - h;
        return (
          <rect
            key={i}
            x={bx}
            y={by}
            width={isLandscape ? 16 : 12}
            height={h}
            rx="3"
            fill={i === 5 ? accent : '#2b374d'}
          />
        );
      })}
    </svg>
  );
}

function MockPresenterArtwork() {
  const uid = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 160 160" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" className="pip-demo-svg" aria-hidden="true">
      <defs>
        <linearGradient id={`pip-cam-bg-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#2c2448" />
          <stop offset="100%" stopColor="#171b28" />
        </linearGradient>
      </defs>
      <rect width="160" height="160" fill={`url(#pip-cam-bg-${uid})`} />
      <circle cx="128" cy="28" r="32" fill="rgba(124,92,214,0.22)" />
      <circle cx="30" cy="134" r="28" fill="rgba(56,189,248,0.14)" />
      {/* 简洁人物出镜剪影 */}
      <circle cx="80" cy="56" r="22" fill="#e2cbb6" />
      <path d="M58 50 C60 32, 100 32, 102 50 C96 42, 64 42, 58 50 Z" fill="#232838" />
      <path d="M36 160 C38 110, 56 92, 80 92 C104 92, 122 110, 124 160 Z" fill="#4f46e5" />
      <path d="M68 92 L80 108 L92 92 Z" fill="#e2e8f0" opacity="0.88" />
    </svg>
  );
}

/**
 * 画中画模板自制可播放动画示例：
 * 直接驱动真实 evaluatePipMotionAt() 时间函数，保证无裁切、无第三方品牌、与预览/导出几何一致。
 */
export function PipPresetDemoStage({
  preset,
  aspectRatio,
  customData,
  modal = false,
  testId,
}: PipPresetDemoStageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(true);
  const [manualPaused, setManualPaused] = useState(false);
  const [localTime, setLocalTime] = useState(DEMO_DURATION * 0.45);

  const meta = getPipPresetMeta(preset);
  const isLandscape = aspectRatio === '16:9';

  const demoData = useMemo<PictureInPictureClipData>(() => {
    if (customData) {
      return {
        ...customData,
        preset,
        screenRecordingId: customData.screenRecordingId || DEMO_RECORDING_ID,
      };
    }
    if (preset === 'screen-focus') {
      return createDefaultPipClipData('screen-focus', DEMO_RECORDING_ID, {
        focusX: 0.42,
        focusY: 0.36,
        focusScale: 1.65,
        transitionSec: 0.75,
      });
    }
    return createDefaultPipClipData(preset, DEMO_RECORDING_ID, {
      transitionSec: Math.min(0.7, meta.defaultTransitionSec),
    });
  }, [customData, meta.defaultTransitionSec, preset]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        setIsVisible(Boolean(entries[0]?.isIntersecting));
      },
      { threshold: 0.15 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!isVisible || manualPaused || prefersReducedMotion) {
      if (prefersReducedMotion) {
        setLocalTime(DEMO_DURATION * 0.5);
      }
      return;
    }

    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setLocalTime((prev) => (prev + dt) % DEMO_DURATION);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isVisible, manualPaused]);

  const frame = evaluatePipMotionAt(demoData, localTime, DEMO_DURATION, aspectRatio);
  const pct = Math.max(0, Math.min(100, (localTime / DEMO_DURATION) * 100));
  const phaseLabel =
    frame.phase === 'enter'
      ? '进场'
      : frame.phase === 'exit'
        ? '回退'
        : '展示';

  return (
    <div
      ref={containerRef}
      className={`pip-demo-box${modal ? ' is-modal' : ''}`}
      data-testid={testId}
      data-pip-demo-preset={preset}
      data-aspect-ratio={aspectRatio}
    >
      <div className="pip-demo-fit">
        <div
          className="pip-demo-stage"
          data-aspect-ratio={aspectRatio}
          style={{
            aspectRatio: isLandscape ? '16 / 9' : '9 / 16',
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
              className="pip-browser-window"
              style={{
                left: `${frame.browserFrame.leftPct}%`,
                top: `${frame.browserFrame.topPct}%`,
                width: `${frame.browserFrame.widthPct}%`,
                height: `${frame.browserFrame.heightPct}%`,
                borderRadius: `${Math.max(4, Math.round(frame.browserFrame.borderRadiusPx * 0.55))}px`,
                opacity: frame.browserFrame.opacity,
                transform: `translateY(${frame.browserFrame.translateYPct}%) scale(${frame.browserFrame.scale})`,
              }}
            >
              <div className="pip-browser-chrome is-compact">
                <div className="pip-browser-dots" aria-hidden="true">
                  <span className="dot-r" />
                  <span className="dot-y" />
                  <span className="dot-g" />
                </div>
                <div className="pip-browser-url">{frame.browserFrame.urlText}</div>
              </div>
              <div className="pip-browser-viewport">
                <MockScreenArtwork preset={preset} isLandscape={isLandscape} />
              </div>
            </div>
          ) : preset === 'person-split' ? (
            <div
              className="pip-split-screen-pane"
              style={{
                left: `${frame.screenRect.leftPct}%`,
                top: `${frame.screenRect.topPct}%`,
                width: `${frame.screenRect.widthPct}%`,
                height: `${frame.screenRect.heightPct}%`,
                borderRadius: `${Math.max(3, Math.round(frame.screenRect.borderRadiusPx * 0.5))}px`,
                opacity: frame.screenRect.opacity,
              }}
            >
              <MockScreenArtwork preset={preset} isLandscape={isLandscape} />
            </div>
          ) : preset === 'screen-focus' && frame.screenFocus ? (
            <div className="pip-focus-viewport">
              <div
                className="pip-focus-transform"
                style={{
                  transform: `translate(${frame.screenFocus.translateXPct}%, ${frame.screenFocus.translateYPct}%) scale(${frame.screenFocus.scale})`,
                }}
              >
                <MockScreenArtwork preset={preset} isLandscape={isLandscape} />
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
            </div>
          ) : (
            <div
              className="pip-demo-screen-full"
              style={{ opacity: frame.screenOpacity }}
            >
              <MockScreenArtwork preset={preset} isLandscape={isLandscape} />
            </div>
          )}

          {frame.showCamera && (
            <div
              className={`pip-demo-camera-box${preset === 'person-split' ? ' is-split' : ''}`}
              style={{
                left: `${frame.leftPct}%`,
                top: `${frame.topPct}%`,
                width: `${frame.widthPct}%`,
                height: `${frame.heightPct}%`,
                borderRadius: `${Math.round(frame.borderRadiusPx * 0.55)}px`,
              }}
            >
              <MockPresenterArtwork />
            </div>
          )}

          {/* 示意字幕安全带，表明不遮挡字幕 */}
          <div className="pip-demo-caption-sample" aria-hidden="true">
            {isLandscape ? '字幕安全区 · 清晰可读' : '字幕安全区'}
          </div>
        </div>
      </div>

      <div className="pip-demo-hud" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="pip-demo-play-btn"
          aria-label={manualPaused ? `播放${meta.name}示例` : `暂停${meta.name}示例`}
          onClick={() => setManualPaused((v) => !v)}
        >
          {manualPaused ? <Play size={11} /> : <Pause size={11} />}
        </button>
        <div className="pip-demo-track" aria-hidden="true">
          <div className="pip-demo-fill" style={{ width: `${pct}%` }} />
        </div>
        <span className="pip-demo-phase">{phaseLabel}</span>
      </div>
    </div>
  );
}
