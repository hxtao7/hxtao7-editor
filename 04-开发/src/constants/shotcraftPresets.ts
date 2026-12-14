import type { CompositionVariableField, GithubCategory } from '../types';

export const SHOTCRAFT_DURATION = 4.2;
export const TERMINAL_SEQUENCE_DURATION = 8.2;

function text(id: string, label: string, value: string): CompositionVariableField {
  return { id, label, type: 'string', default: value };
}

function image(index: number, label = `第 ${index} 张图片`): CompositionVariableField {
  return { ...text(`image${index}`, label, ''), control: 'image' };
}

const icons = Array.from({ length: 6 }, (_, i) => image(i + 1, `图标 ${i + 1}`));

function words(values: string[], label = '关键词') {
  return values.map((value, i) => text(`word${i + 1}`, `${label} ${i + 1}`, value));
}

export const SHOTCRAFT_PRESETS = {
  'shot-brand-ink': { name: '品牌墨印开场', fields: [text('title', '品牌名', '核小桃剪辑'), text('subtitle', '开场副标题', '把好想法做成好视频')] },
  'shot-data-landscape': { name: '数据地景开场', fields: [text('title', '标题', '从想法到成片'), text('subtitle', '副标题', '一条清楚的制作路线'), ...words(['素材', '编排', '预览', '交付'], '节点')] },
  'shot-icon-field': { name: '图标矩阵着色', fields: [text('title', '标题', '工具都就位'), ...icons] },
  'shot-orbit-title': { name: '卡片环绕标题', fields: [text('title', '强调标题', '每一个动效'), text('subtitle', '前导文字', '把想法变成镜头'), ...words(['字幕', '录屏', '数据', '节奏', '运镜', '交付'], '卡片文字'), ...icons] },
  'shot-stroke-build': { name: '笔画段构建', fields: [text('title', '霓虹标题', '开拍')] },
  'shot-word-roll': { name: '关键词滚轮高亮', fields: [text('title', '固定文字', '让表达更'), ...words(['清楚', '有力', '直接', '鲜活', '好记', '好懂'])] },
  'shot-riso': { name: '双色印刷撞色', fields: [text('title', '主标题', '大胆表达'), text('subtitle', '海报短句', '从一句话开始')] },
  'shot-spotlight': { name: '聚光灯扫射', fields: [text('title', '主标题', '让想法上场'), text('subtitle', '副标题', '灯光亮起之前')] },
  'shot-tilted-page': { name: '界面倾斜滑行', fields: [text('title', '镜头标题', '看见工作流程'), text('subtitle', '补充说明', '从素材到成片'), image(1, '替换界面截图'), { id: 'hideGlideCard', label: '隐藏白色卡片（1 隐藏）', type: 'number', default: 0 }, { id: 'glideEaseOut', label: '加速缓出（1 启用）', type: 'number', default: 0 }] },
  'shot-grazing-camera': { name: '镜头贴面掠过', fields: [text('title', '镜头标题', '从细节开始'), text('subtitle', '补充说明', '让界面自己说话'), image(1, '替换界面截图')] },
  'shot-file-reveal': { name: '三份素材 · 聚焦展开', category: 'knowledge', fields: [
    text('title', '主标题', '剪辑前，准备三份素材'),
    ...words(['视频画面', '独立旁白', '参考成片'], '素材名称'),
    ...Array.from({ length: 3 }, (_, i) => image(i + 1)),
    ...['第一张素材', '第二张素材', '第三张素材', '素材交接'].map((label, index): CompositionVariableField => ({
      id: index < 3 ? `card${index + 1}At` : 'sendAt',
      label: `${label}进度 %（0 为默认）`,
      type: 'number',
      default: 0,
    })),
  ] },
  'shot-focus-lens': { name: '放大镜焦点追踪', category: 'shots', fields: [
    text('title', '主标题', '找到关键操作'),
    text('subtitle', '标注文字', '点击导出'),
    image(1, '替换界面截图'),
    { ...text('recording', '替换为录屏视频', ''), control: 'video' },
    ...[{ id: 'focusX', label: '焦点横向位置（0–100）', default: 74 },
        { id: 'focusY', label: '焦点纵向位置（0–100）', default: 42 }].map((field): CompositionVariableField => ({ ...field, type: 'number' })),
  ] },
  'shot-terminal-sequence': { name: '3D 终端切换', category: 'shots', fields: [
    text('title', '片段名称', '界面与镜头巡览'),
    { id: 'terminalEase', label: '曲线变速（1 启用）', type: 'number', default: 0 },
    { id: 'terminalFadeIn', label: '入场叠化秒数', type: 'number', default: 0 },
    { id: 'terminalFadeOut', label: '出场叠化秒数', type: 'number', default: 0 },
    ...['界面概览', '操作演示', '成果预览'].flatMap((label, index): CompositionVariableField[] => [
      text('card' + (index + 1), `窗口 ${index + 1} 名称`, label),
      image(index + 1, `窗口 ${index + 1} 截图`),
      { ...text('video' + (index + 1), `窗口 ${index + 1} 视频（优先显示）`, ''), control: 'video' },
    ]),
  ] },
  'shot-spatial-gallery': { name: '六卡片 · 连续运镜画廊', category: 'cards', fields: [
    text('title', '主标题', '作品一览'),
    ...words(['开场', '讲解', '演示', '对照', '重点', '收尾'], '卡片名称'),
    ...Array.from({ length: 6 }, (_, i) => image(i + 1)),
  ] },
} satisfies Record<string, { name: string; category?: GithubCategory; fields: CompositionVariableField[] }>;

export type ShotcraftTemplateId = keyof typeof SHOTCRAFT_PRESETS;

export const LOCAL_DEMO_IDS = ['shot-file-reveal', 'shot-focus-lens', 'shot-spatial-gallery', 'shot-terminal-sequence'] as const;
// These scenes consume the shared palette in reusable-motion-scenes.js.
export const SHOTCRAFT_PALETTE_IDS = ['shot-file-reveal', 'shot-focus-lens', 'shot-spatial-gallery'] as const;
export type LocalDemoId = typeof LOCAL_DEMO_IDS[number];

export function hasLocalMotionDemo(id: string): id is LocalDemoId {
  return LOCAL_DEMO_IDS.some((demoId) => demoId === id);
}

const DEFAULT_ACCENTS: Record<ShotcraftTemplateId, string> = {
  'shot-brand-ink': '#8f5338',
  'shot-data-landscape': '#c1f95c',
  'shot-icon-field': '#ffb64c',
  'shot-orbit-title': '#b8f451',
  'shot-stroke-build': '#ff68a7',
  'shot-word-roll': '#64f3ba',
  'shot-riso': '#ed436d',
  'shot-spotlight': '#efba87',
  'shot-tilted-page': '#6f91f6',
  'shot-grazing-camera': '#ae8cf6',
  'shot-file-reveal': '#72caff',
  'shot-focus-lens': '#72caff',
  'shot-terminal-sequence': '#ccfa7d',
  'shot-spatial-gallery': '#72caff',
};

export function isShotcraftTemplate(id: string): id is ShotcraftTemplateId {
  return Object.prototype.hasOwnProperty.call(SHOTCRAFT_PRESETS, id);
}

export function getShotcraftFields(id: ShotcraftTemplateId): CompositionVariableField[] {
  return [...SHOTCRAFT_PRESETS[id].fields, { id: 'accent', label: '强调色', type: 'color', default: DEFAULT_ACCENTS[id] }];
}
