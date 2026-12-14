import type { PortraitRetouch } from './engine/portraitRetouch';
import type { ClipColorGrade } from './engine/colorGrade';
import type { CaptionWord } from './engine/captionTiming';
import type { CaptionStyle } from './constants/captionStyles';
import type { ShotcraftTemplateId } from './constants/shotcraftPresets';
import type { HeygenBatch } from './engine/heygenBatch';

export type AssetRole = 'camera' | 'voiceover';
export type TrackId = 'camera' | 'voiceover' | 'screen_gap' | 'pip' | 'subtitle' | 'packaging';
export type PresetCardType = 'chapter' | 'big_number' | 'duration_cost';

export interface RoleTranscriptionState {
  status: 'idle' | 'loading' | 'success' | 'error';
  error?: string;
  assetId?: string;
  preservedManual?: boolean;
  pendingTranscript?: string;
}

export interface ScreenRecording {
  id: string;
  name: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  duration: number;
  createdAt: string;
}

export interface MediaAsset {
  id: string;
  role: AssetRole;
  name: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  lastModified: number;
  duration: number;
  /** 仅运行时有效，不会写入项目文件 */
  objectUrl?: string;
  localMediaId?: string;
  sourceKind?: 'microphone' | 'avatar' | 'timeline-import' | 'sound-effect';
  sourceTranscript?: string;
  sourceWords?: CaptionWord[];
  waveform: number[];
  relinkStatus: 'ready' | 'missing_file';
}

export interface PackagingCardData {
  presetType: PresetCardType;
  eyebrow: string;
  primaryText: string;
  secondaryText: string;
  captionText: string;
  badgeText: string;
  accentColor: string;
}

export type WebRecordingStep = {action:'click';role:'button'|'tab'|'link';name:string}|{action:'scroll';pixels:number}|{action:'wait';ms:number};

export interface GapInfo {
  what: string;
  focus: string;
  suggestedSeconds: number;
  webUrl?: string;
  webSteps?: WebRecordingStep[];
}

export type PresetSource = 'builtin' | 'github';
export type ClipOrigin = 'ai' | 'manual';
export type GithubTemplateId =
  | 'chapter-title'
  | 'big-number-card'
  | 'number-counter'
  | 'before-after-stat'
  | 'three-step-flow'
  | 'keyword-blast'
  | 'bar-chart-grow'
  | 'line-chart-draw'
  | 'horizontal-bar-compare'
  | 'donut-progress'
  | 'myth-fact-swap'
  | 'key-point-marker'
  | 'checklist-pop'
  | 'timeline-scan'
  | 'person-card-orbit'
  | 'person-card-fan'
  | 'card-ring-spin'
  | 'card-flip-reveal'
  | ShotcraftTemplateId;
export type GithubCategory = 'data' | 'knowledge' | 'cards' | 'shots';
export type GithubStyleId = 'classic-orange' | 'paper-editorial' | 'sketch-notes' | 'bold-geometry' | 'blue-glass';
export type GithubExportMode = 'mp4' | 'transparent';

export interface CompositionVariableField {
  id: string;
  type: 'string' | 'number' | 'color' | 'enum';
  label: string;
  default: string | number;
  hidden?: boolean;
  options?: { value: string; label: string }[];
  control?: 'image' | 'alpha-video' | 'video';
}

export interface MotionPlaybackRange { start: number; end: number }

export interface GithubMotionClipData {
  source: 'github-hyperframes';
  repo: 'nutllwhy/hyperframes-motion-library';
  templateId: GithubTemplateId;
  templateName: string;
  category: GithubCategory;
  styleId: GithubStyleId;
  exportMode: GithubExportMode;
  /** Normalized in/out range within the template animation. */
  playbackRange?: MotionPlaybackRange;
  /** 仅保存可见变量；颜色只在用户显式覆盖时保存 */
  variables: Record<string, string | number>;
}

export interface ImageMotionFocusPoint {
  id: string;
  /** 归一化 X 坐标 [0, 1]，相对于原图宽度 */
  x: number;
  /** 归一化 Y 坐标 [0, 1]，相对于原图高度 */
  y: number;
  /** 标注文字 */
  label: string;
  /** 放大倍率（默认 2.0） */
  zoom?: number;
  /** 停留秒数（默认 1.2） */
  holdSec?: number;
}

export interface ImageMotionClipData {
  imageId: string;
  width: number;
  height: number;
  displayName: string;
  focusPoints: ImageMotionFocusPoint[];
}

export type PipCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type PipPresetId = 'corner-shrink' | 'browser-window' | 'person-split' | 'screen-focus';
export type PipSplitSide = 'right' | 'left';

export interface PictureInPictureClipData {
  /** 画中画预设类型；省略时按旧项目兼容视为 'corner-shrink'（出镜缩到角落） */
  preset?: PipPresetId;
  screenRecordingId: string;
  corner: PipCorner;
  /** 距边缘水平偏移百分比 (0..25) */
  offsetX: number;
  /** 距边缘垂直偏移百分比 (0..25) */
  offsetY: number;
  /** 小窗宽度占舞台宽度的百分比 (15..50) */
  sizePct: number;
  /** 小窗圆角 (px, 0..32) */
  borderRadius: number;
  /** 进场/退场缓动时长 (秒, 0.2..2.0) */
  transitionSec: number;
  /** 录屏起始偏移 (秒, 默认 0) */
  sourceStart?: number;
  /** 浏览器窗口展开：地址栏显示文本 */
  browserUrl?: string;
  /** 浏览器窗口展开：窗口标题 */
  browserTitle?: string;
  browserStyle?: 'classic' | 'blue-glass' | 'amber';
  /** 浏览器窗口展开：舞台外边距百分比 (2..18) */
  framePaddingPct?: number;
  /** 人物与录屏并排：人物区占比权重 (22..42) */
  splitRatioPct?: number;
  /** 人物与录屏并排：人物位置（'right'=16:9右侧栏/9:16下栏，'left'=16:9左侧栏/9:16上栏） */
  splitSide?: PipSplitSide;
  /** 录屏局部聚焦：目标水平归一化位置 (0..1)，缺省采用中立设置 */
  focusX?: number;
  /** 录屏局部聚焦：目标垂直归一化位置 (0..1)，缺省采用中立设置 */
  focusY?: number;
  /** 录屏局部聚焦：放大倍数 (1.1..2.6)，缺省采用中立设置 */
  focusScale?: number;
}

export interface TimelineClip {
  id: string;
  track: TrackId;
  lane?: number;
  start: number;
  duration: number;
  label: string;
  locked?: boolean;
  disabled?: boolean;
  assetId?: string;
  screenRecordingId?: string;
  sourceStart?: number;
  playbackRate?: number;
  /** Video scale in percent, relative to the existing fit. */
  mediaScale?: number;
  /** Camera increases tied to the source video time, including the trim offset. */
  cameraZoomSteps?: import('./engine/timelineEditing').CameraZoomStep[];
  mediaFrame?: 'circle' | 'right-inset';
  screenFocusPoints?: import('./engine/screenFocus').ScreenFocus[];
  screenFocus?: import('./engine/screenFocus').ScreenFocus;
  colorGrade?: ClipColorGrade;
  portraitRetouch?: PortraitRetouch;
  /** Percent of the source audio level. */
  audioVolume?: number;
  /** Mix this audio over the main speech. */
  audioEffect?: boolean;
  speechAnchor?: import('./engine/speechAnchors').SpeechAnchor;
  gapInfo?: GapInfo;
  subtitleText?: string;
  subtitleEmphasis?: string;
  speechText?: string;
  packagingData?: PackagingCardData;
  githubMotion?: GithubMotionClipData;
  overlayTransforms?: Partial<Record<'16:9' | '9:16', import('./engine/overlayTransform').OverlayTransform>>;
  transitionIn?: import('./engine/videoTransitions').VideoTransition;
  subtitleColor?: string;
  titleStyle?: import('./engine/titleStyles').TitleStyle;
  referenceMotion?: import('./engine/referenceMotion').ReferenceMotion;
  imageMotion?: ImageMotionClipData;
  pictureInPicture?: PictureInPictureClipData;
  origin?: ClipOrigin;
  planId?: string;
}

export type AnalysisMode = 'standard' | 'skill';

export interface PlanSegment {
  clipId: string;
  kind: 'camera' | 'voiceover';
  start: number;
  duration: number;
  note: string;
}

export interface EditingPlan {
  reference?: { duration:number;frameCount:number;notes:string };
  id: string;
  prompt: string;
  summary: string;
  isLocalDemo: boolean;
  analysisMode?: AnalysisMode;
  isRoughCut?: boolean;
  timingNote?: string;
  validationWarnings?: string[];
  skippedCount?: number;
  status: 'pending' | 'applied';
  segments: PlanSegment[];
  missingScreens: TimelineClip[];
  clips: TimelineClip[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'agent';
  text: string;
}

export type WholeFilmThemeCategory = 'intro' | 'concept' | 'cost' | 'operation' | 'transition' | 'summary';
export type WholeFilmMainVisual = 'camera' | 'screen_recording' | 'motion_graphic' | 'pip';
export type WholeFilmLayout = 'top-banner' | 'left-rail' | 'right-rail' | 'split-card' | 'focus-callout' | 'lower-third-safe';

export interface WholeFilmThemeSummary {
  title: string;
  start: number;
  end: number;
  category: WholeFilmThemeCategory;
  mainVisual: WholeFilmMainVisual;
  styleId: GithubStyleId;
  primaryColor: string;
  accentColor: string;
  layout: WholeFilmLayout;
  summary: string;
}

export interface WholeFilmAlignmentIssue {
  clipId?: string;
  kind: 'subtitle_unresolved' | 'subtitle_conflict' | 'voice_overlap' | 'embedded_caption_risk' | 'manual_protected_drift';
  start: number;
  end: number;
  detail: string;
}

export interface WholeFilmReferenceSummary {
  duration: number;
  frameCount: number;
  sections: number;
  reused: boolean;
  notes: { start: number; end: number; style: string }[];
}

export interface WholeFilmPlanSummary {
  id: string;
  updatedAt: string;
  model?: string;
  summary: string;
  coverage: {
    start: number;
    end: number;
    totalDuration: number;
    ratio: number;
    reachedTail: boolean;
  };
  themes: WholeFilmThemeSummary[];
  referenceSummary?: WholeFilmReferenceSummary;
  alignment: {
    alignedCount: number;
    unresolved: WholeFilmAlignmentIssue[];
  };
  missingMaterials: string[];
  completed: boolean;
}

export interface ProjectState {
  timelineLayerOrder?: 1 | 2;
  captionStyle?: CaptionStyle;
  heygenBatch?: HeygenBatch;
  agentRequirements?: string;
  referenceUrl?: string;
  referenceMedia?: {id:string;name:string};
  referenceImage?: {id:string;name:string};
  wholeFilmPlan?: WholeFilmPlanSummary;
  projectId?: string;
  name: string;
  aspectRatio?: '16:9' | '9:16';
  assets: MediaAsset[];
  transcripts?: Partial<Record<AssetRole, string>>;
  screenRecordings?: ScreenRecording[];
  clips: TimelineClip[];
  plan: EditingPlan | null;
  messages: ChatMessage[];
  preApplyClips: TimelineClip[] | null;
}

export const TRACKS: { id: TrackId; label: string }[] = [
  { id: 'camera', label: '出镜原声' },
  { id: 'voiceover', label: '独立旁白' },
  { id: 'screen_gap', label: '录屏' },
  { id: 'pip', label: '画中画' },
  { id: 'subtitle', label: '字幕' },
  { id: 'packaging', label: '包装动效' },
];
