import type { GithubCategory, PackagingCardData, PresetCardType } from '../types';

export interface PresetDef {
  type: PresetCardType;
  name: string;
  category: GithubCategory;
  data: PackagingCardData;
  defaultDuration: number;
}

export const PRESETS: PresetDef[] = [
  {
    type: 'chapter',
    name: '章节标题（简版）',
    category: 'knowledge',
    defaultDuration: 3,
    data: {
      presetType: 'chapter',
      eyebrow: 'PART 01',
      primaryText: '01',
      secondaryText: '操作步骤',
      captionText: '按顺序完成核心设置',
      badgeText: '',
      accentColor: '#ff8c2b',
    },
  },
  {
    type: 'big_number',
    name: '大数字（简版）',
    category: 'data',
    defaultDuration: 4,
    data: {
      presetType: 'big_number',
      eyebrow: 'KEY METRIC',
      primaryText: '12',
      secondaryText: '项',
      captionText: '核心功能清单',
      badgeText: '',
      accentColor: '#ff8c2b',
    },
  },
  {
    type: 'duration_cost',
    name: '耗时卡',
    category: 'data',
    defaultDuration: 4,
    data: {
      presetType: 'duration_cost',
      eyebrow: '预计耗时',
      primaryText: '15',
      secondaryText: '分钟',
      captionText: '完成整套流程所需时间',
      badgeText: '高效编排 · 自由调整',
      accentColor: '#ff8c2b',
    },
  },
];

export function presetByType(t: PresetCardType): PresetDef {
  return PRESETS.find((p) => p.type === t)!;
}
