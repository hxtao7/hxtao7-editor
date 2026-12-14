import type {
  MediaAsset,
  PictureInPictureClipData,
  PipCorner,
  PipPresetId,
  PipSplitSide,
  ProjectState,
  ScreenRecording,
  TimelineClip,
} from '../types';
import { SCREEN_RECORDING_ID_RE } from './screenRecording';

export const PIP_PRESET_STORAGE_KEY = 'video-workbench-pip-preset-v1';
export const DEFAULT_PIP_DURATION = 5;
export const MIN_PIP_DURATION = 0.8;
export const MIN_PIP_TRANSITION = 0.2;
export const MAX_PIP_TRANSITION = 2.0;

export const DEFAULT_BROWSER_URL = 'app.hxtao7.local/demo';
export const DEFAULT_BROWSER_TITLE = '应用演示';
export const DEFAULT_BROWSER_PADDING_PCT = 7;
export const MIN_BROWSER_PADDING_PCT = 2;
export const MAX_BROWSER_PADDING_PCT = 18;
export const MAX_BROWSER_URL_LEN = 160;
export const MAX_BROWSER_TITLE_LEN = 80;

export const DEFAULT_SPLIT_RATIO_PCT = 32;
export const MIN_SPLIT_RATIO_PCT = 22;
export const MAX_SPLIT_RATIO_PCT = 42;

export const MIN_FOCUS_SCALE = 1.1;
export const MAX_FOCUS_SCALE = 2.6;
export const NEUTRAL_SCREEN_FOCUS = {
  focusX: 0.5,
  focusY: 0.45,
  focusScale: 1.35,
} as const;

export interface PipPresetMeta {
  id: PipPresetId;
  name: string;
  shortName: string;
  summary: string;
  suitableFor: string;
  requiresCamera: boolean;
  defaultDuration: number;
  defaultTransitionSec: number;
  editableFields: readonly string[];
  aspectBehavior: {
    '16:9': string;
    '9:16': string;
  };
  demoRoute: {
    '9:16': string;
    '16:9': string;
  };
}

export const PIP_PRESET_CATALOG: readonly PipPresetMeta[] = [
  {
    id: 'corner-shrink',
    name: '出镜缩到角落',
    shortName: '出镜角落',
    summary: '人物全屏平滑缩至角落小窗，底层展开录屏，结尾回到全屏人物',
    suitableFor: '口播带操作演示，需要保留人物出镜画面',
    requiresCamera: true,
    defaultDuration: 5,
    defaultTransitionSec: 0.45,
    editableFields: ['screenRecordingId', 'corner', 'offsetX', 'offsetY', 'sizePct', 'borderRadius', 'transitionSec', 'duration'],
    aspectBehavior: {
      '16:9': '全屏录屏底层 + 角落悬浮人物小窗',
      '9:16': '全屏录屏底层 + 角落悬浮人物小窗',
    },
    demoRoute: {
      '9:16': '/api/template-demos/pip-motion',
      '16:9': '/api/template-demos/pip-motion-landscape',
    },
  },
  {
    id: 'browser-window',
    name: '浏览器窗口展开',
    shortName: '浏览器窗口',
    summary: '录屏置入带边距与地址栏的浏览器画框，柔和入场与退场，预留底部字幕区',
    suitableFor: '有旁白无人物的软件/网页演示，界面整洁不贴边',
    requiresCamera: false,
    defaultDuration: 5.5,
    defaultTransitionSec: 0.65,
    editableFields: ['screenRecordingId', 'browserUrl', 'browserTitle', 'browserStyle', 'framePaddingPct', 'borderRadius', 'transitionSec', 'duration'],
    aspectBehavior: {
      '16:9': '四周留白柔和舞台 + 居中偏上浏览器窗框（底部预留字幕带）',
      '9:16': '竖屏卡片式浏览器窗框（底部预留字幕安全区，录屏完整无裁切）',
    },
    demoRoute: {
      '9:16': '/api/template-demos/pip-browser-window',
      '16:9': '/api/template-demos/pip-browser-window-landscape',
    },
  },
  {
    id: 'person-split',
    name: '人物与录屏并排',
    shortName: '人物并排',
    summary: '人物与录屏同屏分区呈现，横版采用侧栏，竖版按可读性采用上下布局',
    suitableFor: '已有出镜人物素材且需同时看清人物表情与操作界面的讲解段',
    requiresCamera: true,
    defaultDuration: 5.5,
    defaultTransitionSec: 0.55,
    editableFields: ['screenRecordingId', 'splitSide', 'splitRatioPct', 'borderRadius', 'transitionSec', 'duration'],
    aspectBehavior: {
      '16:9': '主录屏区 + 左右可选人物侧栏（底部预留字幕安全带）',
      '9:16': '上下双区布局（默认上录屏下人物，底部预留字幕安全带）',
    },
    demoRoute: {
      '9:16': '/api/template-demos/pip-person-split',
      '16:9': '/api/template-demos/pip-person-split-landscape',
    },
  },
  {
    id: 'screen-focus',
    name: '录屏局部聚焦',
    shortName: '局部聚焦',
    summary: '录屏按可编辑目标位置与倍率平滑推近后回退，缺省目标使用中立安全设置',
    suitableFor: '强调按钮、数据或代码局部细节，无需人物出镜也能独立使用',
    requiresCamera: false,
    defaultDuration: 5,
    defaultTransitionSec: 0.7,
    editableFields: ['screenRecordingId', 'focusX', 'focusY', 'focusScale', 'transitionSec', 'duration'],
    aspectBehavior: {
      '16:9': '边界安全钳位推近（不露黑边，不截断边缘关键内容）',
      '9:16': '边界安全钳位推近（焦点略偏上避让底部字幕区）',
    },
    demoRoute: {
      '9:16': '/api/template-demos/pip-screen-focus',
      '16:9': '/api/template-demos/pip-screen-focus-landscape',
    },
  },
] as const;

export interface PipLayoutPreset {
  corner: PipCorner;
  offsetX: number;
  offsetY: number;
  sizePct: number;
  borderRadius: number;
  transitionSec: number;
}

export const DEFAULT_PIP_LAYOUT: PipLayoutPreset = {
  corner: 'bottom-right',
  offsetX: 5,
  offsetY: 5,
  sizePct: 28,
  borderRadius: 16,
  transitionSec: 0.45,
};

export interface PipBoxRect {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  borderRadiusPx: number;
  opacity: number;
}

export interface PipBrowserFrameState {
  visible: boolean;
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  borderRadiusPx: number;
  opacity: number;
  scale: number;
  translateYPct: number;
  chromeHeightPct: number;
  urlText: string;
  titleText: string;
  style: NonNullable<PictureInPictureClipData['browserStyle']>;
}

export interface PipScreenFocusState {
  active: boolean;
  scale: number;
  translateXPct: number;
  translateYPct: number;
  targetX: number;
  targetY: number;
  targetScale: number;
  isNeutral: boolean;
  ringOpacity: number;
}

export interface PipFrameState {
  active: boolean;
  preset: PipPresetId;
  phase: 'idle' | 'enter' | 'hold' | 'exit';
  /** 0 = 初始/退场完成态, 1 = 完整展开态 */
  progress: number;
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  borderRadiusPx: number;
  screenOpacity: number;
  /** 是否在舞台中展示人物出镜画面 */
  showCamera: boolean;
  /** 人物出镜画面填充方式 */
  cameraObjectFit: 'contain' | 'cover';
  /** 录屏渲染区域 */
  screenRect: PipBoxRect;
  /** 舞台柔光深色底板不透明度 */
  backdropOpacity: number;
  /** 浏览器窗口展开专用状态 */
  browserFrame?: PipBrowserFrameState;
  /** 人物与录屏并排专用布局方向 */
  splitLayout?: 'horizontal' | 'vertical';
  /** 录屏局部聚焦专用状态 */
  screenFocus?: PipScreenFocusState;
}

const VALID_CORNERS = new Set<PipCorner>(['top-left', 'top-right', 'bottom-left', 'bottom-right']);
const VALID_PRESETS = new Set<PipPresetId>(['corner-shrink', 'browser-window', 'person-split', 'screen-focus']);
const VALID_SPLIT_SIDES = new Set<PipSplitSide>(['right', 'left']);

/** 轻量跨组件预设传递：允许左侧模板卡复用现有 onOpenPipMotion() 入口而不改动 App.tsx */
let pendingPipPreset: PipPresetId | null = null;

export function setPendingPipPreset(preset: PipPresetId | null): void {
  pendingPipPreset = preset && VALID_PRESETS.has(preset) ? preset : null;
}

export function consumePendingPipPreset(): PipPresetId | null {
  const next = pendingPipPreset;
  pendingPipPreset = null;
  return next;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function r1(v: number): number {
  const n = Math.round(v * 10) / 10;
  return n === 0 ? 0 : n;
}

function r3(v: number): number {
  const n = Math.round(v * 1000) / 1000;
  return n === 0 ? 0 : n;
}

function easeInOutCubic(t: number): number {
  const u = clamp(t, 0, 1);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  const u = clamp(t, 0, 1);
  return 1 - Math.pow(1 - u, 3);
}

export function isPipPresetId(value: unknown): value is PipPresetId {
  return typeof value === 'string' && VALID_PRESETS.has(value as PipPresetId);
}

export function resolvePipPreset(preset?: PipPresetId | null): PipPresetId {
  return preset && VALID_PRESETS.has(preset) ? preset : 'corner-shrink';
}

export function getPipPresetMeta(preset?: PipPresetId | null): PipPresetMeta {
  const id = resolvePipPreset(preset);
  return PIP_PRESET_CATALOG.find((item) => item.id === id) ?? PIP_PRESET_CATALOG[0];
}

export function pipPresetRequiresCamera(preset?: PipPresetId | null): boolean {
  return getPipPresetMeta(preset).requiresCamera;
}

/** 当前项目是否存在人物出镜素材（用于控制「人物与录屏并排」预设的显示） */
export function hasPersonFootage(assets?: readonly MediaAsset[] | null): boolean {
  if (!Array.isArray(assets)) return false;
  return assets.some((a) => a.role === 'camera');
}

export function getAvailablePipPresets(assets?: readonly MediaAsset[] | null): PipPresetMeta[] {
  const hasPerson = hasPersonFootage(assets);
  return PIP_PRESET_CATALOG.filter((item) => item.id !== 'person-split' || hasPerson);
}

export function sanitizeBrowserUrl(raw?: string | null): string {
  const cleaned = typeof raw === 'string' ? raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_BROWSER_URL_LEN) : '';
  return cleaned || DEFAULT_BROWSER_URL;
}

export function sanitizeBrowserTitle(raw?: string | null): string {
  return typeof raw === 'string' ? raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_BROWSER_TITLE_LEN) : '';
}

export function resolveScreenFocusTarget(data: Pick<PictureInPictureClipData, 'focusX' | 'focusY' | 'focusScale'>): {
  targetX: number;
  targetY: number;
  targetScale: number;
  isNeutral: boolean;
} {
  const hasX = typeof data.focusX === 'number' && Number.isFinite(data.focusX);
  const hasY = typeof data.focusY === 'number' && Number.isFinite(data.focusY);
  const hasScale = typeof data.focusScale === 'number' && Number.isFinite(data.focusScale);
  const isNeutral = !hasX && !hasY && !hasScale;
  return {
    targetX: hasX ? clamp(data.focusX!, 0, 1) : NEUTRAL_SCREEN_FOCUS.focusX,
    targetY: hasY ? clamp(data.focusY!, 0, 1) : NEUTRAL_SCREEN_FOCUS.focusY,
    targetScale: hasScale ? clamp(data.focusScale!, MIN_FOCUS_SCALE, MAX_FOCUS_SCALE) : NEUTRAL_SCREEN_FOCUS.focusScale,
    isNeutral,
  };
}

/** 构造可直接插入时间轴的画中画预设数据（供编辑器与外部整片任务共享调用） */
export function createDefaultPipClipData(
  preset: PipPresetId,
  screenRecordingId: string,
  overrides?: Partial<PictureInPictureClipData>,
): PictureInPictureClipData {
  const id = resolvePipPreset(preset);
  const meta = getPipPresetMeta(id);
  const base: PictureInPictureClipData = {
    ...(id === 'corner-shrink' ? {} : { preset: id }),
    screenRecordingId,
    corner: DEFAULT_PIP_LAYOUT.corner,
    offsetX: DEFAULT_PIP_LAYOUT.offsetX,
    offsetY: DEFAULT_PIP_LAYOUT.offsetY,
    sizePct: DEFAULT_PIP_LAYOUT.sizePct,
    borderRadius: id === 'screen-focus' ? 0 : DEFAULT_PIP_LAYOUT.borderRadius,
    transitionSec: meta.defaultTransitionSec,
    sourceStart: 0,
  };

  if (id === 'browser-window') {
    base.browserUrl = DEFAULT_BROWSER_URL;
    base.browserTitle = DEFAULT_BROWSER_TITLE;
    base.framePaddingPct = DEFAULT_BROWSER_PADDING_PCT;
    base.borderRadius = 14;
  } else if (id === 'person-split') {
    base.splitRatioPct = DEFAULT_SPLIT_RATIO_PCT;
    base.splitSide = 'right';
    base.borderRadius = 14;
  }

  return {
    ...base,
    ...(overrides ?? {}),
    ...(id === 'corner-shrink' && overrides?.preset === undefined ? {} : { preset: id }),
    screenRecordingId: overrides?.screenRecordingId ?? screenRecordingId,
  };
}

export function describePipClipData(data: PictureInPictureClipData): string {
  const preset = resolvePipPreset(data.preset);
  const meta = getPipPresetMeta(preset);
  if (preset === 'browser-window') {
    const pad = Math.round(clamp(data.framePaddingPct ?? DEFAULT_BROWSER_PADDING_PCT, MIN_BROWSER_PADDING_PCT, MAX_BROWSER_PADDING_PCT));
    return `${meta.name} · 边距 ${pad}% · 过渡 ${data.transitionSec}s`;
  }
  if (preset === 'person-split') {
    const ratio = Math.round(clamp(data.splitRatioPct ?? DEFAULT_SPLIT_RATIO_PCT, MIN_SPLIT_RATIO_PCT, MAX_SPLIT_RATIO_PCT));
    const sideLabel = data.splitSide === 'left' ? '人物前置' : '录屏主区';
    return `${meta.name} · ${sideLabel}（人物 ${ratio}%） · 过渡 ${data.transitionSec}s`;
  }
  if (preset === 'screen-focus') {
    const focus = resolveScreenFocusTarget(data);
    const posLabel = focus.isNeutral
      ? '中立设置'
      : `目标 (${Math.round(focus.targetX * 100)}%, ${Math.round(focus.targetY * 100)}%)`;
    return `${meta.name} · ${posLabel} · ${focus.targetScale.toFixed(2)}× · 过渡 ${data.transitionSec}s`;
  }
  return `${meta.name} · ${data.corner} · 小窗 ${data.sizePct}% · 过渡 ${data.transitionSec}s`;
}

export function sanitizePipLayout(raw: Partial<PipLayoutPreset> | null | undefined): PipLayoutPreset {
  const corner: PipCorner = raw?.corner && VALID_CORNERS.has(raw.corner) ? raw.corner : DEFAULT_PIP_LAYOUT.corner;
  return {
    corner,
    offsetX: Math.round(clamp(raw?.offsetX ?? DEFAULT_PIP_LAYOUT.offsetX, 0, 25) * 10) / 10,
    offsetY: Math.round(clamp(raw?.offsetY ?? DEFAULT_PIP_LAYOUT.offsetY, 0, 25) * 10) / 10,
    sizePct: Math.round(clamp(raw?.sizePct ?? DEFAULT_PIP_LAYOUT.sizePct, 15, 50) * 10) / 10,
    borderRadius: Math.round(clamp(raw?.borderRadius ?? DEFAULT_PIP_LAYOUT.borderRadius, 0, 32)),
    transitionSec: Math.round(clamp(raw?.transitionSec ?? DEFAULT_PIP_LAYOUT.transitionSec, MIN_PIP_TRANSITION, MAX_PIP_TRANSITION) * 100) / 100,
  };
}

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

/** 仅从本地存储读取布局参数，绝不读取/保存路径或素材 ID */
export function loadPipLayoutPreset(storage?: StorageLike | null): PipLayoutPreset {
  if (!storage) return { ...DEFAULT_PIP_LAYOUT };
  try {
    const raw = storage.getItem(PIP_PRESET_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PIP_LAYOUT };
    const parsed = JSON.parse(raw) as Partial<PipLayoutPreset>;
    return sanitizePipLayout(parsed);
  } catch {
    return { ...DEFAULT_PIP_LAYOUT };
  }
}

/** 仅保存布局参数到本地存储，不包含录屏 ID 或文件路径 */
export function savePipLayoutPreset(layout: PipLayoutPreset, storage?: StorageLike | null): PipLayoutPreset {
  const clean = sanitizePipLayout(layout);
  if (storage) {
    try {
      storage.setItem(PIP_PRESET_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // ignore quota errors
    }
  }
  return clean;
}

export function isValidPictureInPicture(data: unknown): data is PictureInPictureClipData {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const o = data as Record<string, unknown>;
  if (o.preset !== undefined && !isPipPresetId(o.preset)) {
    return false;
  }
  if (typeof o.screenRecordingId !== 'string' || !SCREEN_RECORDING_ID_RE.test(o.screenRecordingId)) {
    return false;
  }
  if (typeof o.corner !== 'string' || !VALID_CORNERS.has(o.corner as PipCorner)) {
    return false;
  }
  if (typeof o.offsetX !== 'number' || !Number.isFinite(o.offsetX) || o.offsetX < 0 || o.offsetX > 25) {
    return false;
  }
  if (typeof o.offsetY !== 'number' || !Number.isFinite(o.offsetY) || o.offsetY < 0 || o.offsetY > 25) {
    return false;
  }
  if (typeof o.sizePct !== 'number' || !Number.isFinite(o.sizePct) || o.sizePct < 15 || o.sizePct > 50) {
    return false;
  }
  if (typeof o.borderRadius !== 'number' || !Number.isFinite(o.borderRadius) || o.borderRadius < 0 || o.borderRadius > 32) {
    return false;
  }
  if (
    typeof o.transitionSec !== 'number' ||
    !Number.isFinite(o.transitionSec) ||
    o.transitionSec < MIN_PIP_TRANSITION ||
    o.transitionSec > MAX_PIP_TRANSITION
  ) {
    return false;
  }
  if (
    o.sourceStart !== undefined &&
    (typeof o.sourceStart !== 'number' || !Number.isFinite(o.sourceStart) || o.sourceStart < 0)
  ) {
    return false;
  }
  if (o.browserUrl !== undefined && (typeof o.browserUrl !== 'string' || o.browserUrl.length > MAX_BROWSER_URL_LEN)) {
    return false;
  }
  if (o.browserStyle !== undefined && o.browserStyle !== 'classic' && o.browserStyle !== 'blue-glass' && o.browserStyle !== 'amber') return false;
  if (o.browserTitle !== undefined && (typeof o.browserTitle !== 'string' || o.browserTitle.length > MAX_BROWSER_TITLE_LEN)) {
    return false;
  }
  if (
    o.framePaddingPct !== undefined &&
    (typeof o.framePaddingPct !== 'number' ||
      !Number.isFinite(o.framePaddingPct) ||
      o.framePaddingPct < MIN_BROWSER_PADDING_PCT ||
      o.framePaddingPct > MAX_BROWSER_PADDING_PCT)
  ) {
    return false;
  }
  if (
    o.splitRatioPct !== undefined &&
    (typeof o.splitRatioPct !== 'number' ||
      !Number.isFinite(o.splitRatioPct) ||
      o.splitRatioPct < MIN_SPLIT_RATIO_PCT ||
      o.splitRatioPct > MAX_SPLIT_RATIO_PCT)
  ) {
    return false;
  }
  if (o.splitSide !== undefined && (typeof o.splitSide !== 'string' || !VALID_SPLIT_SIDES.has(o.splitSide as PipSplitSide))) {
    return false;
  }
  if (o.focusX !== undefined && (typeof o.focusX !== 'number' || !Number.isFinite(o.focusX) || o.focusX < 0 || o.focusX > 1)) {
    return false;
  }
  if (o.focusY !== undefined && (typeof o.focusY !== 'number' || !Number.isFinite(o.focusY) || o.focusY < 0 || o.focusY > 1)) {
    return false;
  }
  if (
    o.focusScale !== undefined &&
    (typeof o.focusScale !== 'number' ||
      !Number.isFinite(o.focusScale) ||
      o.focusScale < MIN_FOCUS_SCALE ||
      o.focusScale > MAX_FOCUS_SCALE)
  ) {
    return false;
  }
  return true;
}

function idlePipFrame(preset: PipPresetId): PipFrameState {
  return {
    active: false,
    preset,
    phase: 'idle',
    progress: 0,
    leftPct: 0,
    topPct: 0,
    widthPct: 100,
    heightPct: 100,
    borderRadiusPx: 0,
    screenOpacity: 0,
    showCamera: false,
    cameraObjectFit: 'contain',
    screenRect: {
      leftPct: 0,
      topPct: 0,
      widthPct: 100,
      heightPct: 100,
      borderRadiusPx: 0,
      opacity: 0,
    },
    backdropOpacity: 0,
  };
}

/** 纯时间函数：根据片段内局部时间与画幅比例计算各画中画预设的确定性几何与可见状态 */
export function evaluatePipMotionAt(
  data: PictureInPictureClipData,
  localTime: number,
  clipDuration: number,
  aspectRatio: '16:9' | '9:16' = '9:16',
): PipFrameState {
  const preset = resolvePipPreset(data.preset);

  if (!Number.isFinite(localTime) || !Number.isFinite(clipDuration) || clipDuration <= 0) {
    return idlePipFrame(preset);
  }

  if (localTime < 0 || localTime >= clipDuration) {
    return idlePipFrame(preset);
  }

  const safeDur = Math.max(0.5, clipDuration);
  const maxTransition = safeDur * 0.45;
  const tDur = Math.min(clamp(data.transitionSec, MIN_PIP_TRANSITION, MAX_PIP_TRANSITION), maxTransition);

  let phase: PipFrameState['phase'] = 'hold';
  let progress = 1;

  if (localTime < tDur) {
    phase = 'enter';
    const raw = tDur > 0 ? localTime / tDur : 1;
    progress = preset === 'browser-window' ? easeOutCubic(raw) : easeInOutCubic(raw);
  } else if (localTime > safeDur - tDur) {
    phase = 'exit';
    const raw = tDur > 0 ? (safeDur - localTime) / tDur : 0;
    progress = easeInOutCubic(raw);
  }

  if (preset === 'browser-window') {
    const pad = clamp(data.framePaddingPct ?? DEFAULT_BROWSER_PADDING_PCT, MIN_BROWSER_PADDING_PCT, MAX_BROWSER_PADDING_PCT);
    const radius = clamp(data.borderRadius, 0, 32);
    const isLandscape = aspectRatio === '16:9';

    const frameLeft = isLandscape ? pad : clamp(pad * 0.75, 2.5, 14);
    const frameWidth = r1(100 - frameLeft * 2);
    const frameTop = isLandscape ? clamp(pad * 0.8, 3, 14) : clamp(11 + pad * 0.55, 9, 22);
    const bottomReserve = isLandscape ? Math.max(pad * 0.85, 11.5) : Math.max(15.5, pad + 9.5);
    const frameHeight = r1(Math.max(42, 100 - frameTop - bottomReserve));
    const chromeHeightPct = isLandscape ? 7.2 : 5.6;

    const scale = r3(lerp(phase === 'exit' ? 0.95 : 0.91, 1, progress));
    const translateYPct = r3(lerp(phase === 'exit' ? 2.2 : 3.6, 0, progress));
    // Animate the window geometry while keeping a decoded video frame visible through both cuts.
    const opacity = 1;
    const backdropOpacity = r3(clamp(progress * 1.25, 0, 1));

    return {
      active: true,
      preset,
      phase,
      progress,
      leftPct: frameLeft,
      topPct: frameTop,
      widthPct: frameWidth,
      heightPct: frameHeight,
      borderRadiusPx: radius,
      screenOpacity: opacity,
      showCamera: false,
      cameraObjectFit: 'contain',
      backdropOpacity,
      screenRect: {
        leftPct: frameLeft,
        topPct: frameTop,
        widthPct: frameWidth,
        heightPct: frameHeight,
        borderRadiusPx: radius,
        opacity,
      },
      browserFrame: {
        visible: true,
        leftPct: frameLeft,
        topPct: frameTop,
        widthPct: frameWidth,
        heightPct: frameHeight,
        borderRadiusPx: radius,
        opacity,
        scale,
        translateYPct,
        chromeHeightPct,
        urlText: sanitizeBrowserUrl(data.browserUrl),
        titleText: sanitizeBrowserTitle(data.browserTitle),
        style: data.browserStyle ?? 'classic',
      },
    };
  }

  if (preset === 'person-split') {
    const ratioPct = clamp(data.splitRatioPct ?? DEFAULT_SPLIT_RATIO_PCT, MIN_SPLIT_RATIO_PCT, MAX_SPLIT_RATIO_PCT);
    const splitSide: PipSplitSide = data.splitSide === 'left' ? 'left' : 'right';
    const radius = clamp(data.borderRadius, 0, 32);
    const isLandscape = aspectRatio === '16:9';

    let camTarget: { leftPct: number; topPct: number; widthPct: number; heightPct: number };
    let scrTarget: { leftPct: number; topPct: number; widthPct: number; heightPct: number };

    if (isLandscape) {
      const padX = 2.8;
      const padTop = 4.5;
      const padBottom = 12;
      const gap = 2.2;
      const usableW = 100 - padX * 2;
      const usableH = 100 - padTop - padBottom;
      const camW = r1((usableW - gap) * (ratioPct / 100));
      const scrW = r1(usableW - gap - camW);

      if (splitSide === 'left') {
        camTarget = { leftPct: padX, topPct: padTop, widthPct: camW, heightPct: usableH };
        scrTarget = { leftPct: r1(padX + camW + gap), topPct: padTop, widthPct: scrW, heightPct: usableH };
      } else {
        scrTarget = { leftPct: padX, topPct: padTop, widthPct: scrW, heightPct: usableH };
        camTarget = { leftPct: r1(padX + scrW + gap), topPct: padTop, widthPct: camW, heightPct: usableH };
      }
    } else {
      const padX = 3.5;
      const padTop = 4.5;
      const padBottom = 13.5;
      const gap = 2.2;
      const usableW = 100 - padX * 2;
      const usableH = 100 - padTop - padBottom;
      const camShare = clamp(ratioPct + 6, 28, 46) / 100;
      const camH = r1((usableH - gap) * camShare);
      const scrH = r1(usableH - gap - camH);

      if (splitSide === 'left') {
        camTarget = { leftPct: padX, topPct: padTop, widthPct: usableW, heightPct: camH };
        scrTarget = { leftPct: padX, topPct: r1(padTop + camH + gap), widthPct: usableW, heightPct: scrH };
      } else {
        scrTarget = { leftPct: padX, topPct: padTop, widthPct: usableW, heightPct: scrH };
        camTarget = { leftPct: padX, topPct: r1(padTop + scrH + gap), widthPct: usableW, heightPct: camH };
      }
    }

    const leftPct = lerp(0, camTarget.leftPct, progress);
    const topPct = lerp(0, camTarget.topPct, progress);
    const widthPct = lerp(100, camTarget.widthPct, progress);
    const heightPct = lerp(100, camTarget.heightPct, progress);
    const borderRadiusPx = lerp(0, radius, progress);
    const screenOpacity = r3(clamp(progress, 0, 1));

    return {
      active: true,
      preset,
      phase,
      progress,
      leftPct,
      topPct,
      widthPct,
      heightPct,
      borderRadiusPx,
      screenOpacity,
      showCamera: true,
      cameraObjectFit: progress > 0.05 ? 'cover' : 'contain',
      backdropOpacity: screenOpacity,
      splitLayout: isLandscape ? 'horizontal' : 'vertical',
      screenRect: {
        leftPct: scrTarget.leftPct,
        topPct: scrTarget.topPct,
        widthPct: scrTarget.widthPct,
        heightPct: scrTarget.heightPct,
        borderRadiusPx: radius,
        opacity: screenOpacity,
      },
    };
  }

  if (preset === 'screen-focus') {
    const focus = resolveScreenFocusTarget(data);
    const scale = r3(lerp(1, focus.targetScale, progress));
    const anchorY = aspectRatio === '9:16' ? 0.45 : 0.46;
    const maxShift = 50 * Math.max(0, scale - 1);
    const rawTx = scale * (0.5 - focus.targetX) * 100;
    const rawTy = (scale * (0.5 - focus.targetY) + (anchorY - 0.5)) * 100;
    const translateXPct = r3(clamp(rawTx, -maxShift, maxShift));
    const translateYPct = r3(clamp(rawTy, -maxShift, maxShift));
    const ringOpacity = phase === 'enter' ? r3(Math.sin(progress * Math.PI) * 0.55) : 0;

    return {
      active: true,
      preset,
      phase,
      progress,
      leftPct: 0,
      topPct: 0,
      widthPct: 100,
      heightPct: 100,
      borderRadiusPx: 0,
      screenOpacity: 1,
      showCamera: false,
      cameraObjectFit: 'contain',
      backdropOpacity: 1,
      screenRect: {
        leftPct: 0,
        topPct: 0,
        widthPct: 100,
        heightPct: 100,
        borderRadiusPx: 0,
        opacity: 1,
      },
      screenFocus: {
        active: true,
        scale,
        translateXPct,
        translateYPct,
        targetX: focus.targetX,
        targetY: focus.targetY,
        targetScale: focus.targetScale,
        isNeutral: focus.isNeutral,
        ringOpacity,
      },
    };
  }

  // 默认 / 旧项目兼容：出镜缩到角落 ('corner-shrink')
  const w = clamp(data.sizePct, 15, 50);
  const ox = clamp(data.offsetX, 0, 25);
  const oy = clamp(data.offsetY, 0, 25);

  const rawTargetLeft = data.corner === 'top-left' || data.corner === 'bottom-left' ? ox : 100 - w - ox;
  const rawTargetTop = data.corner === 'top-left' || data.corner === 'top-right' ? oy : 100 - w - oy;
  const targetLeft = clamp(rawTargetLeft, 0, 100 - w);
  const targetTop = clamp(rawTargetTop, 0, 100 - w);

  const leftPct = lerp(0, targetLeft, progress);
  const topPct = lerp(0, targetTop, progress);
  const widthPct = lerp(100, w, progress);
  const heightPct = lerp(100, w, progress);
  const borderRadiusPx = lerp(0, clamp(data.borderRadius, 0, 32), progress);
  const screenOpacity = progress > 0.001 ? 1 : 0;

  return {
    active: true,
    preset: 'corner-shrink',
    phase,
    progress,
    leftPct,
    topPct,
    widthPct,
    heightPct,
    borderRadiusPx,
    screenOpacity,
    showCamera: true,
    cameraObjectFit: 'contain',
    backdropOpacity: 0,
    screenRect: {
      leftPct: 0,
      topPct: 0,
      widthPct: 100,
      heightPct: 100,
      borderRadiusPx: 0,
      opacity: screenOpacity,
    },
  };
}

export function isIntervalCoveredByClips(
  start: number,
  duration: number,
  clips: TimelineClip[],
  track: TimelineClip['track'] = 'camera',
): boolean {
  if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) return false;
  const targetStart = start;
  const targetEnd = start + duration;

  const intervals = clips
    .filter((c) => c.track === track && c.duration > 0)
    .map((c) => ({ start: c.start, end: c.start + c.duration }))
    .sort((a, b) => a.start - b.start);

  if (intervals.length === 0) return false;

  const merged: Array<{ start: number; end: number }> = [];
  for (const iv of intervals) {
    const last = merged[merged.length - 1];
    if (last && iv.start <= last.end + 0.02) {
      last.end = Math.max(last.end, iv.end);
    } else {
      merged.push({ ...iv });
    }
  }

  return merged.some((iv) => iv.start <= targetStart + 0.02 && iv.end >= targetEnd - 0.02);
}

export function getCameraCoverageAt(
  playhead: number,
  clips: TimelineClip[],
): { clip: TimelineClip; remainingSeconds: number } | null {
  const camClips = clips
    .filter((c) => c.track === 'camera' && c.duration > 0)
    .sort((a, b) => a.start - b.start);

  const active = camClips.find((c) => playhead >= c.start && playhead < c.start + c.duration);
  if (!active) return null;

  let coveredEnd = active.start + active.duration;
  for (const c of camClips) {
    if (c.start <= coveredEnd + 0.02 && c.start + c.duration > coveredEnd) {
      coveredEnd = c.start + c.duration;
    }
  }

  return {
    clip: active,
    remainingSeconds: Math.max(0, Math.round((coveredEnd - playhead) * 100) / 100),
  };
}

export type PipValidationResult =
  | { ok: true; recording: ScreenRecording }
  | {
      ok: false;
      code:
        | 'INVALID_PIP_CLIP'
        | 'MISSING_CAMERA_ASSET'
        | 'PIP_CAMERA_INCOMPLETE'
        | 'MISSING_PIP_RECORDING'
        | 'PIP_RECORDING_TOO_SHORT'
        | 'PIP_OVERLAP';
      error: string;
    };

export function validatePipPlacement(
  params: {
    clipId?: string | null;
    start: number;
    duration: number;
    data: PictureInPictureClipData;
  },
  state: Pick<ProjectState, 'assets' | 'screenRecordings' | 'clips'>,
  options?: { requireReadyAsset?: boolean },
): PipValidationResult {
  const { clipId, start, duration, data } = params;
  if (!isValidPictureInPicture(data) || !Number.isFinite(start) || start < 0 || !Number.isFinite(duration) || duration < 0.5) {
    return {
      ok: false,
      code: 'INVALID_PIP_CLIP',
      error: '画中画运镜参数无效或片段时长不足 0.5 秒。',
    };
  }

  const preset = resolvePipPreset(data.preset);
  const presetMeta = getPipPresetMeta(preset);

  if (presetMeta.requiresCamera) {
    const camAsset = (state.assets ?? []).find((a) => a.role === 'camera');
    if (!camAsset || (options?.requireReadyAsset && camAsset.relinkStatus === 'missing_file')) {
      return {
        ok: false,
        code: 'MISSING_CAMERA_ASSET',
        error: `使用「${presetMeta.name}」前，请先导入并关联出镜视频。`,
      };
    }

    if (!isIntervalCoveredByClips(start, duration, state.clips ?? [], 'camera')) {
      return {
        ok: false,
        code: 'PIP_CAMERA_INCOMPLETE',
        error: `「${presetMeta.name}」区间（${start.toFixed(1)}s–${(start + duration).toFixed(1)}s）未完整落在出镜视频片段内，请调整游标位置或缩短片段时长。`,
      };
    }
  }

  const recording = (state.screenRecordings ?? []).find((r) => r.id === data.screenRecordingId);
  if (!recording) {
    return {
      ok: false,
      code: 'MISSING_PIP_RECORDING',
      error: '画中画关联的录屏在当前项目素材库中不存在，请重新选择录屏。',
    };
  }

  const sourceStart = data.sourceStart ?? 0;
  if (recording.duration > 0 && sourceStart + duration > recording.duration + 0.05) {
    const avail = Math.max(0, Math.round((recording.duration - sourceStart) * 100) / 100);
    return {
      ok: false,
      code: 'PIP_RECORDING_TOO_SHORT',
      error: `录屏「${recording.name}」可用时长（${avail.toFixed(1)}s）短于画中画时长（${duration.toFixed(1)}s），请缩短片段或更换更长录屏。`,
    };
  }

  const otherPips = (state.clips ?? []).filter(
    (c) => (c.track === 'pip' || Boolean(c.pictureInPicture)) && c.duration > 0 && c.id !== clipId,
  );
  const hasOverlap = otherPips.some(
    (other) => Math.min(start + duration, other.start + other.duration) - Math.max(start, other.start) > 1e-4,
  );
  if (hasOverlap) {
    return {
      ok: false,
      code: 'PIP_OVERLAP',
      error: '画中画片段与其他画中画片段时间重叠，请调整开始时间或时长。',
    };
  }

  return { ok: true, recording };
}
