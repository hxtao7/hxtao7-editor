import type {
  CompositionVariableField,
  GithubCategory,
  GithubExportMode,
  GithubMotionClipData,
  GithubStyleId,
  GithubTemplateId,
} from '../types';
import stylesCatalog from './upstream/styles-catalog.json';
import { getShotcraftFields, isShotcraftTemplate, SHOTCRAFT_PALETTE_IDS, SHOTCRAFT_DURATION, TERMINAL_SEQUENCE_DURATION, SHOTCRAFT_PRESETS, type ShotcraftTemplateId } from './shotcraftPresets';

export const GITHUB_REPO = 'nutllwhy/hyperframes-motion-library' as const;
export const GITHUB_COMMIT = '98c40ca18f23d7dc021a5d84308ab10599482cff';
export const GITHUB_SOURCE_LABEL = 'GitHub · 栗噔噔';
export const VENDOR_PATH = 'vendor/hyperframes-motion-library';

export interface GithubTemplateDef {
  id: GithubTemplateId;
  name: string;
  category: GithubCategory;
  duration: number;
  /** 用于时间轴片段标签的主文案变量 */
  primaryVar: string;
  /** 左栏轻量预览使用的上游默认文案（来自模板 data-composition-variables 默认值） */
  thumb: Record<string, string>;
}

export const CATEGORY_LABEL: Record<GithubCategory, string> = { data: '数据', knowledge: '知识讲解', cards: '旋转卡片', shots: '镜头动效' };

const TEMPLATE_DEFINITIONS: GithubTemplateDef[] = [
  { id: 'big-number-card', name: '大数字结论卡', category: 'data', duration: 5, primaryVar: 'prefix', thumb: { eyebrow: '核心结论', prefix: '效率提升', value: '3.2', unit: '倍', caption: '同样的选题流程，AI 参与后明显提速。' } },
  { id: 'number-counter', name: '数字计数器', category: 'data', duration: 5, primaryVar: 'title', thumb: { title: '累计用户数', value: '1,285,000', unit: '+', caption: '突破百万里程碑，持续增长中' } },
  { id: 'before-after-stat', name: '前后对比数字', category: 'data', duration: 5.5, primaryVar: 'label', thumb: { title: '做一条知识视频', a: '过去 12', b: '现在 3', unit: '小时', caption: '流程被压缩到原来的 1/4' } },
  { id: 'bar-chart-grow', name: '柱状图增长', category: 'data', duration: 6, primaryVar: 'title', thumb: { title: '2024 年度业绩', subtitle: '各部门季度销售额对比', labels: 'Q1,Q2,Q3,Q4,全年', values: '45,72,58,91,85' } },
  { id: 'line-chart-draw', name: '折线绘制', category: 'data', duration: 7, primaryVar: 'title', thumb: { title: '月活跃用户增长趋势', subtitle: '2024.01 — 2024.12', values: '120,145,180,210,260,340,420,480,510,580,640,720' } },
  { id: 'horizontal-bar-compare', name: '横向条形对比', category: 'data', duration: 5.5, primaryVar: 'title', thumb: { title: '两种方法的效率差距', itemA: '传统整理', valueA: '42', itemB: 'AI 辅助', valueB: '86', unit: '%', caption: 'AI 辅助在资料聚合和初稿生成阶段优势更明显。' } },
  { id: 'donut-progress', name: '圆环占比', category: 'data', duration: 5.5, primaryVar: 'title', thumb: { title: '真正影响结果的变量', value: '68', unit: '%', desc: '由前期准备决定', note: '剩下的部分，才是执行当天能改变的事。' } },
  { id: 'chapter-title', name: '章节标题', category: 'knowledge', duration: 4.5, primaryVar: 'title', thumb: { value: '02', title: '提示词到底在解决什么', caption: '从「要结果」到「给约束」的写法差异' } },
  { id: 'three-step-flow', name: '三步流程', category: 'knowledge', duration: 6, primaryVar: 'title', thumb: { title: '把知识讲清楚的三步', s1: '定义问题', s2: '拆开机制', s3: '给出动作' } },
  { id: 'keyword-blast', name: '关键词爆破', category: 'knowledge', duration: 5, primaryVar: 'keyword', thumb: { kicker: '本期观点', title: '别再瞎学工具', caption: '工具永远在换，方法才是可迁移的资产。' } },
  { id: 'myth-fact-swap', name: '误区纠正', category: 'knowledge', duration: 5.5, primaryVar: 'fact', thumb: { mythLabel: '常见误区', myth: 'AI 会直接替你思考', factLabel: '更准确的说法', fact: 'AI 会放大你的问题定义能力', caption: '重点不是替代，而是协作结构' } },
  { id: 'key-point-marker', name: '重点标注', category: 'knowledge', duration: 4.5, primaryVar: 'point', thumb: { kicker: '记住这一点', point: '真正拉开差距的不是工具，而是你拆问题的能力。' } },
  { id: 'checklist-pop', name: '清单核对', category: 'knowledge', duration: 5, primaryVar: 'title', thumb: { title: '上线前检查', item1: '默认文案能直接生成视频', item2: '透明 MOV 可以叠到剪辑里', item3: '模板能通过修改数据复用' } },
  { id: 'timeline-scan', name: '时间线推进', category: 'knowledge', duration: 5.5, primaryVar: 'title', thumb: { title: '从想法到系统', time1: '01', label1: '做一次', time2: '02', label2: '存模板', time3: '03', label3: '反复生成' } },
  { id: 'person-card-orbit', name: '人物立体环绕', category: 'cards', duration: 4.8, primaryVar: 'title', thumb: { title: '人物立体环绕', card1: '核心卖点', card2: '真实体验', card3: '对比数据', card4: '适用场景', card5: '用户口碑', card6: '立即行动' } },
  { id: 'person-card-fan', name: '人物身后扇形展开', category: 'cards', duration: 4.8, primaryVar: 'title', thumb: { title: '人物身后扇形展开', card1: '要点一', card2: '要点二', card3: '要点三', card4: '要点四', card5: '要点五', card6: '要点六' } },
  { id: 'card-ring-spin', name: '独立整圈轮转', category: 'cards', duration: 4.8, primaryVar: 'title', thumb: { title: '独立整圈轮转', card1: '视角 01', card2: '视角 02', card3: '视角 03', card4: '视角 04', card5: '视角 05', card6: '视角 06' } },
  { id: 'card-flip-reveal', name: '翻面揭晓', category: 'cards', duration: 4, primaryVar: 'title', thumb: { title: '翻面揭晓', card1: '表象认知', card2: '底层真相' } },
  ...(Object.entries(SHOTCRAFT_PRESETS) as [ShotcraftTemplateId, (typeof SHOTCRAFT_PRESETS)[ShotcraftTemplateId]][])
    .map(([id, shot]): GithubTemplateDef => ({
      id, name: shot.name, category: 'category' in shot ? shot.category : 'shots', duration: id === 'shot-terminal-sequence' ? TERMINAL_SEQUENCE_DURATION : SHOTCRAFT_DURATION, primaryVar: 'title',
      thumb: Object.fromEntries(shot.fields.slice(0, 2).map((field) => [field.id, String(field.default)])),
    })),
];

// This distribution includes the ten Apache-2.0 recipe adaptations.
export const GITHUB_TEMPLATES = TEMPLATE_DEFINITIONS.filter(template =>
  isShotcraftTemplate(template.id) && ![
    'shot-terminal-sequence', 'shot-file-reveal', 'shot-focus-lens', 'shot-spatial-gallery',
  ].includes(template.id),
);

export function templateDef(id: GithubTemplateId): GithubTemplateDef {
  const t = TEMPLATE_DEFINITIONS.find((x) => x.id === id);
  if (!t) throw new Error('未知动效模板：' + id);
  return t;
}

export function isGithubTemplateId(id: unknown): id is GithubTemplateId {
  return GITHUB_TEMPLATES.some((t) => t.id === id);
}

export function supportsTemplateStyle(id: GithubTemplateId): boolean {
  if (templateDef(id).category === 'cards') return false;
  return !isShotcraftTemplate(id) || SHOTCRAFT_PALETTE_IDS.some(template => template === id);
}

export function templateLibraryStyle(id: GithubTemplateId, style: GithubStyleId): GithubStyleId {
  if (id === 'shot-focus-lens' || id === 'shot-spatial-gallery') return 'blue-glass';
  return supportsTemplateStyle(id) ? style : 'classic-orange';
}

/** 本轮真实 GPT 自动推荐允许使用的 3 种安全填值动效模板（手动模板库仍保留全部 GITHUB_TEMPLATES） */
export const AUTO_MOTION_TEMPLATE_IDS = [
  'chapter-title',
  'keyword-blast',
  'key-point-marker',
] as const satisfies readonly GithubTemplateId[];

export type AutoMotionTemplateId = (typeof AUTO_MOTION_TEMPLATE_IDS)[number];

export function isAutoMotionTemplateId(id: unknown): id is AutoMotionTemplateId {
  return isGithubTemplateId(id) && (AUTO_MOTION_TEMPLATE_IDS as readonly string[]).includes(id);
}

// ---- 上游风格（styleId 与 token 来自上游 styles/catalog.json 原文）----
export const GITHUB_STYLE_IDS: GithubStyleId[] = ['classic-orange', 'paper-editorial', 'sketch-notes', 'bold-geometry', 'blue-glass'];

export interface UpstreamStyle {
  id: GithubStyleId;
  name: string;
  description: string;
  tokens: { background: string; surface: string; foreground: string; muted: string; accent: string; line: string };
}

const BLUE_GLASS_STYLE: UpstreamStyle = {
  id: 'blue-glass',
  name: '蓝色玻璃',
  description: '黑蓝渐变、冰蓝高光与半透明玻璃面板',
  tokens: { background: '#071322', surface: '#163047', foreground: '#ebf7ff', muted: '#a6c3da', accent: '#72caff', line: '#365875' },
};

export const GITHUB_STYLES: UpstreamStyle[] = GITHUB_STYLE_IDS.map((id) => {
  if (id === 'blue-glass') return BLUE_GLASS_STYLE;
  const s = (stylesCatalog.styles as unknown as UpstreamStyle[]).find((x) => x.id === id);
  if (!s) throw new Error('上游缺少风格：' + id);
  return { id: s.id, name: s.name, description: s.description, tokens: s.tokens };
});

export function isGithubStyleId(id: unknown): id is GithubStyleId {
  return GITHUB_STYLE_IDS.includes(id as GithubStyleId);
}

// ---- data-composition-variables 解析 ----
function decodeEntities(s: string): string {
  return s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

export function parseCompositionVariablesFromHtml(html: string): CompositionVariableField[] {
  const m = /data-composition-variables\s*=\s*(?:'([^']*)'|"([^"]*)")/.exec(html);
  if (!m) throw new Error('模板缺少 data-composition-variables');
  const raw = decodeEntities(m[1] ?? m[2] ?? '[]');
  const arr = JSON.parse(raw) as CompositionVariableField[];
  if (!Array.isArray(arr)) throw new Error('data-composition-variables 不是数组');
  return arr;
}

const schemaCache = new Map<string, Promise<CompositionVariableField[]>>();

export function templateBaseUrl(): string {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  return `${base}${VENDOR_PATH}`;
}

/** 按需读取模板 HTML 中的变量声明（不挂载 iframe） */
export function fetchTemplateSchema(id: GithubTemplateId): Promise<CompositionVariableField[]> {
  templateDef(id);
  if (!isGithubTemplateId(id)) return Promise.reject(new Error('此发行版未附带该动效模板。'));
  if (isShotcraftTemplate(id)) return Promise.resolve(getShotcraftFields(id));
  let p = schemaCache.get(id);
  if (!p) {
    p = fetch(`${templateBaseUrl()}/templates/${id}/index.html`)
      .then((r) => {
        if (!r.ok) throw new Error(`模板加载失败 ${r.status}`);
        return r.text();
      })
      .then(parseCompositionVariablesFromHtml);
    p.catch(() => schemaCache.delete(id));
    schemaCache.set(id, p);
  }
  return p;
}

export function visibleFields(schema: CompositionVariableField[]): CompositionVariableField[] {
  return schema.filter((f) => !f.hidden && f.type !== 'enum');
}

/** 默认变量：非隐藏、非颜色字段取模板默认值（颜色不写入，交给所选风格运行时） */
export function defaultVariables(schema: CompositionVariableField[]): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const f of visibleFields(schema)) if (f.type !== 'color') out[f.id] = f.default;
  return out;
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const IMAGE_CONTROL_URL = /^\/api\/images\/[A-Za-z0-9_-]{8,64}$/;
const RECORDING_CONTROL_URL = /^\/api\/recordings\/[A-Za-z0-9_-]{8,64}$/;

/** 参数隔离：只接受 schema 声明的字段，并按类型清洗为纯字符串/有限数值 */
export function sanitizeVariables(schema: CompositionVariableField[], vars: Record<string, unknown>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const f of visibleFields(schema)) {
    if (!(f.id in vars)) continue;
    const v = vars[f.id];
    if (f.type === 'number') {
      const n = Number(v);
      if (Number.isFinite(n)) out[f.id] = n;
    } else if (f.type === 'color') {
      if (typeof v === 'string' && HEX.test(v)) out[f.id] = v;
    } else if (f.control === 'image') {
      if (typeof v === 'string' && (v === '' || IMAGE_CONTROL_URL.test(v))) out[f.id] = v;
    } else if (f.control === 'alpha-video' || f.control === 'video') {
      if (typeof v === 'string' && (v === '' || RECORDING_CONTROL_URL.test(v))) out[f.id] = v;
    } else {
      out[f.id] = String(v ?? '').slice(0, 300);
    }
  }
  return out;
}

export function buildMotionIframeUrl(
  templateId: GithubTemplateId,
  styleId: GithubStyleId,
  variables: Record<string, unknown>,
  schema: CompositionVariableField[],
  exportMode: GithubExportMode = 'mp4',
): string {
  templateDef(templateId);
  if (!isGithubStyleId(styleId)) throw new Error('未知风格：' + String(styleId));
  if (exportMode !== 'mp4' && exportMode !== 'transparent') throw new Error('未知导出模式');
  const payload = { ...sanitizeVariables(schema, variables), styleId, exportMode };
  if (isShotcraftTemplate(templateId)) {
    const query = new URLSearchParams({ id: templateId, motionPreview: '1', variables: JSON.stringify(payload) });
    return `${templateBaseUrl()}/shotcraft-scene.html?${query}`;
  }
  return `${templateBaseUrl()}/templates/${templateId}/index.html?motionPreview=1&variables=${encodeURIComponent(JSON.stringify(payload))}`;
}

export function clipLabel(templateId: GithubTemplateId, vars: Record<string, string | number>): string {
  const t = templateDef(templateId);
  const main = String(vars[t.primaryVar] ?? '').trim();
  return `${t.name}${main ? ' · ' + main : ''}`.slice(0, 40);
}

export function makeGithubMotion(
  templateId: GithubTemplateId,
  styleId: GithubStyleId,
  exportMode: GithubExportMode,
  variables: Record<string, string | number>,
): GithubMotionClipData {
  const t = templateDef(templateId);
  return { source: 'github-hyperframes', repo: GITHUB_REPO, templateId, templateName: t.name, category: t.category, styleId, exportMode, variables };
}
