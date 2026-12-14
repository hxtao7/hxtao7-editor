import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Film, Link2, Loader2, Mic, Play, Plus, RotateCw, Upload } from 'lucide-react';
import type { AssetRole, GithubCategory, GithubStyleId, GithubTemplateId, MediaAsset, PresetCardType, RoleTranscriptionState, ScreenRecording } from '../types';
import { PRESETS, type PresetDef } from '../constants/presets';
import { fmtSize, fmtTime, projectMediaKind } from '../engine/media';
import { type CanvasAspectRatio, normalizeAspectRatio } from '../engine/canvasFormat';
import { CardView } from './CardView';
import { CATEGORY_LABEL, GITHUB_STYLES, GITHUB_TEMPLATES, supportsTemplateStyle, templateLibraryStyle, type GithubTemplateDef } from '../constants/githubPresets';
import { GithubThumbCard } from './GithubThumbCard';
import { TemplateDemoVideo } from './TemplateDemoVideo';
import { PipPresetDemoStage } from './PipPresetDemoStage';
import { getAvailablePipPresets, setPendingPipPreset } from '../engine/pipMotion';
import { TransitionStyles } from './TransitionStyles';
import { CLIP_PIP_PRESET, type VideoTransitionId } from '../engine/videoTransitions';
import { TitleStyles } from './TitleStyles';
import { AgentPreferences } from './AgentPreferences';
import type { TitleStyle } from '../engine/titleStyles';
import { CaptionStyles } from './CaptionStyles';
import { PersonalMediaLibrary } from './PersonalMediaLibrary';
import type { CaptionStyle } from '../constants/captionStyles';

interface Props {
  aspectRatio?: CanvasAspectRatio;
  captionStyle?: CaptionStyle;
  transitionCut?: number;
  canApplyClipPip: boolean;
  onApplyTransition: (id: VideoTransitionId) => void;
  onInsertTitle: (style: TitleStyle, duration: number) => void;
  preparingTitle?: boolean;
  preferencesRevision: number;
  onCaptionStyle: (style: CaptionStyle) => void;
  captionTimingBusy: boolean;
  canRefreshCaptionTiming: boolean;
  onRefreshCaptionTiming: () => void;
  assets: MediaAsset[];
  onInsertPersonalMedia: (item:{id:string;name:string;addedAt:string})=>Promise<void>;
  screenRecordings: ScreenRecording[];
  hasSelectedGap: boolean;
  isRecordingBusy?: boolean;
  transcriptionState: Record<AssetRole, RoleTranscriptionState>;
  onImport: (role: AssetRole, file: File) => void;
  onRetryTranscription: (role: AssetRole) => void;
  onImportScreenFile: (file: File) => void;
  onRelinkOne: (asset: MediaAsset, file: File) => void;
  onPreviewAsset: (a: MediaAsset) => void;
  onInsertMicrophone?: (asset: MediaAsset) => void;
  onPreviewScreen: (r: ScreenRecording) => void;
  onInsertScreen: (r: ScreenRecording) => void;
  onBackfillSelectedGap: (r: ScreenRecording) => void;
  onInsertPreset: (t: PresetCardType) => void;
  onPreviewPreset: (t: PresetCardType) => void;
  ghStyle: GithubStyleId;
  onGhStyle: (s: GithubStyleId) => void;
  onGhPreview: (t: GithubTemplateId) => void;
  onGhInsert: (t: GithubTemplateId) => void;
  onOpenImageMotion: () => void;
  onOpenPipMotion: () => void;
  onOpenScreenFocus?: () => void;
  activeGh: GithubTemplateId | null;
}

function ProjectAssetRow({ asset, p }: { asset: MediaAsset; p: Props }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const kind = projectMediaKind(asset);
  const microphone = kind === 'audio' && asset.sourceKind === 'microphone';
  const ready = asset.relinkStatus === 'ready' && Boolean(asset.objectUrl);

  return (
    <div className="timeline-source-item" data-testid={microphone ? 'microphone-rec-item' : 'project-media-item'}>
      <span title={asset.fileName}>{asset.name}</span>
      {asset.relinkStatus === 'missing_file' ? <>
        <button type="button" className="mini-btn" onClick={() => fileInput.current?.click()}>关联</button>
        <input ref={fileInput} type="file" hidden accept={kind + '/*'} onChange={event => {
          const file = event.currentTarget.files?.[0];
          if (file) p.onRelinkOne(asset, file);
          event.currentTarget.value = '';
        }} />
      </> : (
        <button type="button" className="mini-btn" disabled={!ready} onClick={() => p.onPreviewAsset(asset)}
          data-testid={microphone ? 'preview-microphone-rec' : undefined}>{kind === 'video' ? '预览' : '试听'}</button>
      )}
      {microphone && <button type="button" className="mini-btn" disabled={!ready}
        data-testid="insert-microphone-rec" onClick={() => p.onInsertMicrophone?.(asset)}>插入</button>}
    </div>
  );
}

function Section({ role, asset, items, empty, children, p }: {
  role: AssetRole; asset?: MediaAsset; items: MediaAsset[]; empty: boolean; children?: ReactNode; p: Props;
}) {
  const input = useRef<HTMLInputElement>(null);
  const relink = useRef<HTMLInputElement>(null);
  const isCam = role === 'camera';
  const Icon = isCam ? Film : Mic;
  const tr = p.transcriptionState[role];
  const canRetry = Boolean(asset && asset.relinkStatus === 'ready' && tr.status !== 'loading');
  return (
    <div className={'asset-section ' + (isCam ? 'as-cam' : 'as-voi')} data-testid={'section-' + role}>
      <div className="as-title">
        <Icon size={15} /> {isCam ? '视频' : '音频'}
      </div>
      {asset ? (
        <div className="asset-card">
          <div className="asset-name" title={asset.fileName}>{asset.fileName}</div>
          <div className="asset-meta">
            {asset.relinkStatus === 'missing_file' ? '时长以保存值为准' : fmtTime(asset.duration).slice(0, 5)} · {fmtSize(asset.fileSize)}
          </div>
          {asset.relinkStatus === 'missing_file' ? (
            <>
              <div className="relink-tag">待重新关联本地文件</div>
              <button className="mini-btn warn" onClick={() => relink.current?.click()}><Link2 size={13} /> 重新关联</button>
              <input ref={relink} type="file" hidden accept={isCam ? 'video/*' : 'audio/*'} onChange={(e) => { const f = e.target.files?.[0]; if (f) p.onRelinkOne(asset, f); e.target.value = ''; }} />
            </>
          ) : (
            <button className="mini-btn" onClick={() => p.onPreviewAsset(asset)}><Play size={13} /> 预览源素材</button>
          )}
          {tr.status !== 'idle' && (
            <div className={'transcribe-inline ' + tr.status} data-testid={`left-transcribe-status-${role}`}>
              {tr.status === 'loading' && (
                <>
                  <Loader2 size={12} className="spin" />
                  <span>正在本机转写…</span>
                </>
              )}
              {tr.status === 'success' && (
                <>
                  <CheckCircle2 size={12} />
                  <span>{tr.preservedManual ? '已转写（保留手动文稿）' : '已完成本机转写'}</span>
                  {canRetry && (
                    <button
                      type="button"
                      className="inline-link-btn"
                      onClick={() => p.onRetryTranscription(role)}
                      data-testid={`left-transcribe-retry-${role}`}
                    >
                      <RotateCw size={11} /> 重试
                    </button>
                  )}
                </>
              )}
              {tr.status === 'error' && (
                <>
                  <AlertCircle size={12} />
                  <span className="transcribe-err-msg" title={tr.error}>{tr.error || '转写失败'}</span>
                  {canRetry && (
                    <button
                      type="button"
                      className="inline-link-btn"
                      onClick={() => p.onRetryTranscription(role)}
                      data-testid={`left-transcribe-retry-${role}`}
                    >
                      <RotateCw size={11} /> 重试
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      ) : empty ? <div className="asset-empty">{isCam ? '暂无视频' : '暂无音频'}</div> : null}
      {items.filter(item => item.id !== asset?.id).map(item => <ProjectAssetRow key={item.id} asset={item} p={p} />)}
      {children}
      <button className="mini-btn primary" onClick={() => input.current?.click()} data-testid={'import-' + role}>
        <Upload size={13} /> {asset ? '替换' : '导入'}{isCam ? '出镜视频' : '旁白音频'}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        data-testid={'file-' + role}
        accept={isCam ? 'video/*' : 'audio/*'}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) p.onImport(role, f); e.target.value = ''; }}
      />
    </div>
  );
}

type ExtendedTemplateCategory = GithubCategory | 'cards' | 'shots' | 'image';

const EXTENDED_CATEGORY_LABEL: Record<ExtendedTemplateCategory, string> = {
  ...CATEGORY_LABEL,
  cards: (CATEGORY_LABEL as Record<string, string>).cards ?? '旋转卡片',
  shots: (CATEGORY_LABEL as Record<string, string>).shots ?? '镜头动效',
  image: '图片动效',
};

const CARD_DEMO_TEMPLATE_IDS = new Set<string>([
  'person-card-orbit',
  'person-card-fan',
  'card-ring-spin',
  'card-flip-reveal',
]);

const SHOT_DEMO_TEMPLATE_IDS = new Set<string>([
  'shot-brand-ink',
  'shot-data-landscape',
  'shot-icon-field',
  'shot-orbit-title',
  'shot-stroke-build',
  'shot-word-roll',
  'shot-riso',
  'shot-spotlight',
  'shot-tilted-page',
  'shot-grazing-camera',
]);

const DEMO_VIDEO_TEMPLATE_IDS = new Set<string>([
  ...CARD_DEMO_TEMPLATE_IDS,
  ...SHOT_DEMO_TEMPLATE_IDS,
]);

type ShotSubcategory = 'all' | 'opening' | 'type' | 'light' | 'camera';

const SHOT_SUBCATEGORY_OPTIONS: readonly { id: ShotSubcategory; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'opening', label: '开场与品牌' },
  { id: 'type', label: '排版' },
  { id: 'light', label: '光线与强调' },
  { id: 'camera', label: '镜头' },
];

const SHOT_SUBCATEGORY_BY_ID: Record<string, Exclude<ShotSubcategory, 'all'>> = {
  'shot-brand-ink': 'opening',
  'shot-data-landscape': 'opening',
  'shot-icon-field': 'opening',
  'shot-orbit-title': 'opening',
  'shot-stroke-build': 'type',
  'shot-word-roll': 'type',
  'shot-riso': 'light',
  'shot-spotlight': 'light',
  'shot-focus-lens': 'camera',
  'shot-terminal-sequence': 'camera',
};

const IMAGE_MOTION_TEMPLATE_IDS = new Set(['shot-tilted-page', 'shot-grazing-camera', 'shot-focus-lens']);

type PresetEntry =
  | { kind: 'gh'; category: ExtendedTemplateCategory; template: GithubTemplateDef }
  | { kind: 'builtin'; category: ExtendedTemplateCategory; preset: PresetDef };

const ALL_PRESET_ENTRIES: PresetEntry[] = [
  ...GITHUB_TEMPLATES.map((template): PresetEntry => ({
    kind: 'gh',
    category: IMAGE_MOTION_TEMPLATE_IDS.has(template.id) ? 'image' : template.category,
    template,
  })),
  ...PRESETS.map((preset): PresetEntry => ({ kind: 'builtin', category: preset.category, preset })),
];

const DATA_PRESET_ENTRIES = ALL_PRESET_ENTRIES.filter((entry) => entry.category === 'data');
const KNOWLEDGE_PRESET_ENTRIES = ALL_PRESET_ENTRIES.filter((entry) => entry.category === 'knowledge');
const CARDS_PRESET_ENTRIES = ALL_PRESET_ENTRIES.filter((entry) => entry.category === 'cards');
const IMAGE_PRESET_ENTRIES = ALL_PRESET_ENTRIES.filter((entry) => entry.category === 'image');
const SHOTS_PRESET_ENTRIES = ALL_PRESET_ENTRIES.filter((entry) => entry.category === 'shots');
const SHOT_FILTER_ENTRIES = ALL_PRESET_ENTRIES.filter(
  (entry) => entry.category === 'shots' || (entry.kind === 'gh' && entry.template.id === 'shot-focus-lens'),
);

const INTERLEAVED_PRESET_ENTRIES: PresetEntry[] = (() => {
  const result: PresetEntry[] = [];
  const maxLen = Math.max(
    KNOWLEDGE_PRESET_ENTRIES.length,
    DATA_PRESET_ENTRIES.length,
    CARDS_PRESET_ENTRIES.length,
    SHOTS_PRESET_ENTRIES.length,
    IMAGE_PRESET_ENTRIES.length,
  );
  for (let i = 0; i < maxLen; i += 1) {
    if (i < KNOWLEDGE_PRESET_ENTRIES.length) result.push(KNOWLEDGE_PRESET_ENTRIES[i]);
    if (i < DATA_PRESET_ENTRIES.length) result.push(DATA_PRESET_ENTRIES[i]);
    if (i < CARDS_PRESET_ENTRIES.length) result.push(CARDS_PRESET_ENTRIES[i]);
    if (i < SHOTS_PRESET_ENTRIES.length) result.push(SHOTS_PRESET_ENTRIES[i]);
    if (i < IMAGE_PRESET_ENTRIES.length) result.push(IMAGE_PRESET_ENTRIES[i]);
  }
  return result;
})();

const CATEGORY_COUNTS: Record<ExtendedTemplateCategory, number> = {
  data: DATA_PRESET_ENTRIES.length,
  knowledge: KNOWLEDGE_PRESET_ENTRIES.length,
  cards: CARDS_PRESET_ENTRIES.length,
  shots: SHOT_FILTER_ENTRIES.length,
  image: IMAGE_PRESET_ENTRIES.length + 1,
};

type TemplateFilterSelection = 'all' | ExtendedTemplateCategory | 'pip' | 'screen-focus';

const STYLABLE_CATEGORIES: readonly TemplateFilterSelection[] = ['data', 'knowledge'];

type SidebarGroup = 'project-media' | 'motion' | 'personal-media' | 'captions' | 'titles' | 'transitions';

export function LeftPanel(p: Props) {
  const [selectedFilter, setSelectedFilter] = useState<TemplateFilterSelection | null>(null);
  const [shotSubcategory, setShotSubcategory] = useState<ShotSubcategory | null>(null);
  const [group, setGroup] = useState<SidebarGroup | null>(null);
  const panel = useRef<HTMLElement>(null);
  const mediaOpen = group === 'project-media';
  const presetsOpen = group === 'motion';
  const visible = (item: SidebarGroup) => group === null || group === item;
  const toggleGroup = (item: SidebarGroup) => setGroup(current => current === item ? null : item);
  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [group]);
  const screenInput = useRef<HTMLInputElement>(null);
  const visibleShotsEntries =
    shotSubcategory === 'all'
      ? SHOT_FILTER_ENTRIES
      : SHOT_FILTER_ENTRIES.filter(
          (entry) => entry.kind === 'gh' && SHOT_SUBCATEGORY_BY_ID[entry.template.id] === shotSubcategory,
        );
  const visibleEntries =
    selectedFilter === 'pip' || selectedFilter === 'screen-focus'
      ? []
      : selectedFilter === 'data'
        ? DATA_PRESET_ENTRIES
        : selectedFilter === 'knowledge'
          ? KNOWLEDGE_PRESET_ENTRIES
          : selectedFilter === 'cards'
            ? CARDS_PRESET_ENTRIES
            : selectedFilter === 'shots'
              ? visibleShotsEntries
              : selectedFilter === 'image'
                ? IMAGE_PRESET_ENTRIES
                : INTERLEAVED_PRESET_ENTRIES;
  const showImageMotionCard = selectedFilter === 'all' || selectedFilter === 'image';
  const showPipMotionCard = selectedFilter === 'all' || selectedFilter === 'pip';
  const showScreenFocusCard = selectedFilter === 'all' || selectedFilter === 'screen-focus';
  const effectiveAspectRatio = normalizeAspectRatio(p.aspectRatio);
  const demoSuffix = effectiveAspectRatio === '16:9' ? '-landscape' : '';
  const visiblePipPresets = getAvailablePipPresets(p.assets);
  const filterOptions = [
    { id: 'all', label: '全部模板', count: ALL_PRESET_ENTRIES.length + 2 + visiblePipPresets.length },
    ...(['data', 'knowledge', 'cards', 'shots', 'image'] as const).map(id => ({
      id, label: EXTENDED_CATEGORY_LABEL[id], count: CATEGORY_COUNTS[id],
    })),
    { id: 'pip', label: '画中画运镜', count: visiblePipPresets.length },
    { id: 'screen-focus', label: '录屏动效', count: 1 },
  ] satisfies { id: TemplateFilterSelection; label: string; count: number }[];
  const showStyle = selectedFilter !== null && STYLABLE_CATEGORIES.includes(selectedFilter);
  const categoryButton = ({ id, label, count }: (typeof filterOptions)[number]) => {
    const expanded = selectedFilter === id;
    const Chevron = expanded ? ChevronDown : ChevronRight;
    return (
      <button key={id} type="button" className={id === 'all' ? 'template-category-all' : undefined}
        data-testid={'cat-' + id} aria-expanded={expanded}
        aria-controls={id === 'shots' ? 'shot-subcategories' : 'template-card-list'}
        onClick={() => setSelectedFilter(current => current === id ? null : id)}>
        <span>{label}</span>
        <span className="template-category-meta">{count}<Chevron size={13} aria-hidden="true" /></span>
      </button>
    );
  };
  const showTemplateGrid = selectedFilter !== null && (selectedFilter !== 'shots' || shotSubcategory !== null);
  const videoAssets = p.assets.filter(asset => projectMediaKind(asset) === 'video');
  const audioAssets = p.assets.filter(asset => projectMediaKind(asset) === 'audio');
  const camera = videoAssets.find(asset => asset.role === 'camera' && !asset.sourceKind) ??
    videoAssets.find(asset => asset.role === 'camera' && asset.sourceKind === 'avatar');
  const voice = audioAssets.find(asset => asset.role === 'voiceover' && !asset.sourceKind);
  return (
    <aside className="left" ref={panel}>
      <div hidden={!visible('project-media')}>
      <h3 className="presets-heading">
        <button
          type="button"
          className="presets-toggle"
          aria-expanded={mediaOpen}
          aria-controls="media-assets-panel"
          data-testid="toggle-media-panel"
          onClick={() => toggleGroup('project-media')}
        >
          <span>项目素材</span>
          <span className="presets-toggle-action">
            {mediaOpen ? '收起' : '展开'}
            {mediaOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          </span>
        </button>
      </h3>
      {mediaOpen && (
        <div id="media-assets-panel">
          <Section role="camera" asset={camera} items={videoAssets}
            empty={videoAssets.length + p.screenRecordings.length === 0} p={p}>
            {p.screenRecordings.length > 0 && (
              <div className="scr-list">
                {p.screenRecordings.map((rec) => (
                  <div key={rec.id} className="asset-card" data-testid="screen-rec-item">
                    <div className="asset-name" title={rec.fileName}>{rec.name}</div>
                    <div className="asset-meta">
                      {rec.duration > 0 ? fmtTime(rec.duration).slice(0, 5) : '未知时长'} · {fmtSize(rec.fileSize)}
                    </div>
                    <div className="btn-row">
                      <button className="mini-btn" onClick={() => p.onPreviewScreen(rec)} data-testid="preview-screen-rec">
                        <Play size={13} /> 预览
                      </button>
                      <button className="mini-btn" onClick={() => p.onInsertScreen(rec)} data-testid="insert-screen-rec">
                        <Plus size={13} /> 插入游标
                      </button>
                    </div>
                    {p.hasSelectedGap && (
                      <button className="mini-btn primary" onClick={() => p.onBackfillSelectedGap(rec)} data-testid="backfill-selected-gap">
                        回填到选中缺口
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            <button
              className="mini-btn"
              disabled={p.isRecordingBusy}
              onClick={() => screenInput.current?.click()}
              data-testid="import-screen"
            >
              <Upload size={13} /> 导入本地录屏
            </button>
            <input
              ref={screenInput}
              type="file"
              hidden
              data-testid="file-screen"
              accept="video/*"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) p.onImportScreenFile(f);
                e.target.value = '';
              }}
            />
          </Section>
          <Section role="voiceover" asset={voice} items={audioAssets} empty={audioAssets.length === 0} p={p} />
        </div>
      )}
      </div>
      <div hidden={!visible('motion')}>
      <h3 className="presets-heading">
        <button
          type="button"
          className="presets-toggle"
          aria-expanded={presetsOpen}
          aria-controls="motion-presets-panel"
          data-testid="toggle-motion-presets"
          onClick={() => toggleGroup('motion')}
        >
          <span>动效模板</span>
          <span className="presets-toggle-action">
            {presetsOpen ? '收起' : '展开'}
            {presetsOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          </span>
        </button>
      </h3>
      {presetsOpen && (
        <div id="motion-presets-panel" data-testid="github-presets">
          <div data-testid="template-filter-options" role="group" aria-label="动效模板分类">
            <div className="template-category-grid">{categoryButton(filterOptions[0])}</div>
            <div className="template-category-group" aria-label="可换风格">
              <div className="template-category-heading">可换风格</div>
              <div className="template-category-grid">{filterOptions.filter(item => STYLABLE_CATEGORIES.includes(item.id)).map(categoryButton)}</div>
              {showStyle && <label className="template-style-control">
                <span>画面风格</span>
                <select value={p.ghStyle} data-testid="template-style-select" onChange={(e) => p.onGhStyle(e.target.value as GithubStyleId)}>
                  {GITHUB_STYLES.map(style => <option key={style.id} value={style.id}>{style.name}</option>)}
                </select>
              </label>}
            </div>
            <div className="template-category-group" aria-label="专用动效">
              <div className="template-category-heading">专用动效</div>
              <div className="template-category-grid">{filterOptions.filter(item => item.id !== 'all' && !STYLABLE_CATEGORIES.includes(item.id)).map(categoryButton)}</div>
            </div>
          </div>
          {selectedFilter === 'shots' && (
            <div id="shot-subcategories" className="template-category-grid template-subcategory-grid" data-testid="shot-subcategory-options" role="group" aria-label="镜头动效小分类">
              {SHOT_SUBCATEGORY_OPTIONS.map((sub) => {
                const count =
                  sub.id === 'all'
                    ? SHOT_FILTER_ENTRIES.length
                    : SHOT_FILTER_ENTRIES.filter(
                        (entry) => entry.kind === 'gh' && SHOT_SUBCATEGORY_BY_ID[entry.template.id] === sub.id,
                      ).length;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    className={sub.id === 'all' ? 'template-category-all' : undefined}
                    data-testid={`shot-subcat-${sub.id}`}
                    aria-expanded={shotSubcategory === sub.id}
                    aria-controls="template-card-list"
                    onClick={() => setShotSubcategory((current) => current === sub.id ? null : sub.id)}
                  >
                    <span>{sub.id === 'all' ? '全部镜头' : sub.label}</span>
                    <span className="template-category-meta">
                      {count}
                      {shotSubcategory === sub.id ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          <div className="preset-grid" id="template-card-list" hidden={!showTemplateGrid}>
            {showTemplateGrid && <>
            {showScreenFocusCard && (
              <div className="preset" data-testid="preset-screen-focus" data-category="screen-focus">
                <div className="screen-focus-thumb" aria-hidden="true">
                  <svg viewBox="0 0 192 108" fill="none">
                    <rect x="24" y="16" width="144" height="76" rx="7" fill="#101820" stroke="#4a6376" />
                    <path d="M24 31h144M35 70h122" stroke="#4a6376" />
                    <path d="M37 42h49v19H37zM100 42h54v19h-54zM37 76h62v7H37z" fill="#334d64" />
                    <path d="M105 76h49v7h-49z" fill="#43a8eb" />
                    <circle cx="121" cy="79" r="20" stroke="#83d4ff" strokeOpacity=".38" />
                    <circle cx="121" cy="79" r="12" stroke="#a4e2ff" strokeWidth="1.8" />
                    <path d="m119 65 14 22-8-2-5 6z" fill="#eef8ff" stroke="#142330" />
                  </svg>
                </div>
                <strong>点击推进</strong>
                <span className="muted">选中录屏片段，在画面里点一下要放大的位置</span>
                <button type="button" className="mini-btn primary" data-testid="screen-focus-open"
                  onClick={p.onOpenScreenFocus}>设置点击推进</button>
              </div>
            )}
            {visibleEntries.map((entry) =>
              entry.kind === 'gh' ? (
                <div
                  key={entry.template.id}
                  className={'preset' + (p.activeGh === entry.template.id ? ' active' : '')}
                  data-testid={'gh-' + entry.template.id}
                  data-category={selectedFilter === 'shots' ? 'shots' : entry.category}
                >
                  {DEMO_VIDEO_TEMPLATE_IDS.has(entry.template.id) &&
                    (!showStyle || !supportsTemplateStyle(entry.template.id) || p.ghStyle === 'classic-orange') ? (
                    <TemplateDemoVideo
                      src={`/api/template-demos/${entry.template.id}${demoSuffix}`}
                      title={entry.template.name}
                      testId={`template-demo-${entry.template.id}`}
                      fallback={<GithubThumbCard id={entry.template.id} styleId={templateLibraryStyle(entry.template.id, p.ghStyle)} />}
                    />
                  ) : (
                    <div className="preset-thumb" onClick={() => p.onGhPreview(entry.template.id)} title="点击预览真实动效并编辑">
                      <GithubThumbCard id={entry.template.id} styleId={templateLibraryStyle(entry.template.id, p.ghStyle)} />
                    </div>
                  )}
                  <div className="preset-name">{entry.template.name} · {EXTENDED_CATEGORY_LABEL[selectedFilter === 'shots' ? 'shots' : entry.category]}</div>
                  <div className="btn-row">
                    <button className="mini-btn" data-testid={'gh-preview-' + entry.template.id} onClick={() => p.onGhPreview(entry.template.id)}><Play size={13} /> 预览/编辑</button>
                    <button className="mini-btn" data-testid={'gh-add-' + entry.template.id} onClick={() => p.onGhInsert(entry.template.id)}><Plus size={13} /> 插入</button>
                  </div>
                </div>
              ) : (
                <div
                  key={entry.preset.type}
                  className="preset"
                  data-testid={'preset-' + entry.preset.type}
                  data-category={entry.category}
                >
                  <div className="preset-thumb" onClick={() => p.onPreviewPreset(entry.preset.type)} title="点击在预览中查看">
                    <CardView data={entry.preset.data} />
                  </div>
                  <div className="preset-name">{entry.preset.name} · {showStyle ? '固定配色' : EXTENDED_CATEGORY_LABEL[entry.category]}</div>
                  <div className="btn-row">
                    <button className="mini-btn" onClick={() => p.onPreviewPreset(entry.preset.type)}><Play size={13} /> 预览</button>
                    <button className="mini-btn" onClick={() => p.onInsertPreset(entry.preset.type)}><Plus size={13} /> 插入</button>
                  </div>
                </div>
              )
            )}
            {showImageMotionCard && (
              <div className="preset" data-testid="preset-image-motion" data-category="image">
                <TemplateDemoVideo
                  src={`/api/template-demos/image-focus${demoSuffix}`}
                  title="单图多焦点"
                  testId="template-demo-image-focus"
                  fallback={(
                    <div className="im-thumb">
                      <svg viewBox="0 0 160 90" width="100%" height="100%" aria-hidden="true">
                        <rect x="12" y="10" width="136" height="70" rx="6" fill="#181c24" stroke="#333b4d" strokeWidth="1.5" />
                        <path d="M52 38 Q82 26 108 54" fill="none" stroke="#ff8c2b" strokeWidth="1.5" strokeDasharray="3 3" opacity="0.7" />
                        <circle cx="52" cy="38" r="10" fill="rgba(255,140,43,0.12)" stroke="#ff8c2b" strokeWidth="1.6" />
                        <circle cx="52" cy="38" r="2.2" fill="#ff8c2b" />
                        <circle cx="108" cy="54" r="10" fill="rgba(255,140,43,0.12)" stroke="#ff8c2b" strokeWidth="1.6" />
                        <circle cx="108" cy="54" r="2.2" fill="#ff8c2b" />
                      </svg>
                    </div>
                  )}
                />
                <div className="preset-name">单图多焦点 · 图片动效</div>
                <div className="btn-row">
                  <button
                    type="button"
                    className="mini-btn"
                    data-testid="image-motion-open"
                    onClick={p.onOpenImageMotion}
                  >
                    <Play size={13} /> 预览/编辑
                  </button>
                </div>
              </div>
            )}
            {showPipMotionCard &&
              visiblePipPresets.map((preset) => {
                const isLegacyCorner = preset.id === 'corner-shrink';
                return (
                  <div
                    key={preset.id}
                    className="preset"
                    data-testid={isLegacyCorner ? 'preset-pip-motion' : `preset-pip-${preset.id}`}
                    data-category="pip"
                    data-pip-preset={preset.id}
                  >
                    {isLegacyCorner ? (
                      <TemplateDemoVideo
                        src={`/api/template-demos/pip-motion${demoSuffix}`}
                        title={preset.name}
                        testId="template-demo-pip-motion"
                        fallback={
                          <PipPresetDemoStage
                            preset="corner-shrink"
                            aspectRatio={effectiveAspectRatio}
                          />
                        }
                      />
                    ) : (
                      <PipPresetDemoStage
                        preset={preset.id}
                        aspectRatio={effectiveAspectRatio}
                        testId={`template-demo-pip-${preset.id}`}
                      />
                    )}
                    <div className="preset-name">{preset.name} · 画中画运镜</div>
                    <div className="preset-desc">{preset.suitableFor}</div>
                    <div className="btn-row">
                      <button
                        type="button"
                        className="mini-btn"
                        data-testid={isLegacyCorner ? 'pip-motion-open' : `pip-motion-open-${preset.id}`}
                        onClick={() => {
                          setPendingPipPreset(preset.id);
                          p.onOpenPipMotion();
                        }}
                      >
                        <Play size={13} /> 预览/编辑
                      </button>
                      {isLegacyCorner && <button type="button" className="mini-btn" data-testid="pip-apply-clip-cut"
                        disabled={!p.canApplyClipPip}
                        title={p.canApplyClipPip ? '把接点前的出镜缩到接点后的画面上' : '先把游标移到出镜和下一段视频的接点'}
                        onClick={() => p.onApplyTransition(CLIP_PIP_PRESET.id)}>用接点两段视频</button>}
                    </div>
                  </div>
                );
              })}
            </>}
          </div>
        </div>
      )}
      </div>
      <div hidden={!visible('personal-media')}>
        <PersonalMediaLibrary expanded={group === 'personal-media'} onToggle={() => toggleGroup('personal-media')}
          onInsert={p.onInsertPersonalMedia} />
      </div>
      <div hidden={!visible('captions')}>
        <CaptionStyles open={group === 'captions'} onToggle={() => toggleGroup('captions')}
          value={p.captionStyle} onChange={p.onCaptionStyle} timingBusy={p.captionTimingBusy}
          canRefreshTiming={p.canRefreshCaptionTiming} onRefreshTiming={p.onRefreshCaptionTiming} />
      </div>
      <div hidden={!visible('titles')}>
        <TitleStyles open={group === 'titles'} onToggle={() => toggleGroup('titles')} onInsert={p.onInsertTitle} preparing={p.preparingTitle} />
      </div>
      <div hidden={!visible('transitions')}>
        <TransitionStyles open={group === 'transitions'} onToggle={() => toggleGroup('transitions')}
          cut={p.transitionCut} onApply={p.onApplyTransition} />
      </div>
      <AgentPreferences revision={p.preferencesRevision} />
    </aside>
  );
}
