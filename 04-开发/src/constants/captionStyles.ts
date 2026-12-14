export const FEATURED_CAPTION_PRESETS = [
  { id: 'reveal-words', name: '逐字弹出' },
  { id: 'follow-words', name: '跟读高亮' },
  { id: 'silver', name: '银幕排版' },
  { id: 'amber', name: '琥珀定格' },
  { id: 'glacier', name: '冷蓝扫读' },
] as const;

export const CAPTION_PRESETS = [
  ...FEATURED_CAPTION_PRESETS,
  { id: 'clear', name: '白字描边' },
  { id: 'pill', name: '磨砂胶囊' },
  { id: 'editorial', name: '编辑部' },
  { id: 'marker', name: '荧光批注' },
  { id: 'pop', name: '弹入粗体' },
  { id: 'rise', name: '蓝线浮入' },
] as const;
export type CaptionPresetId = (typeof CAPTION_PRESETS)[number]['id'];
export interface CaptionStyle { preset: CaptionPresetId; scale: number; bottom: number }
export const DEFAULT_CAPTION_STYLE: CaptionStyle = { preset: 'clear', scale: 100, bottom: 9 };

export function normalizeCaptionStyle(value: unknown): CaptionStyle {
  const input = value && typeof value === 'object' ? value as Partial<CaptionStyle> : {};
  const bounded = (number: unknown, fallback: number, min: number, max: number) =>
    typeof number === 'number' && Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
  return {
    preset: CAPTION_PRESETS.find(item => item.id === input.preset)?.id ?? DEFAULT_CAPTION_STYLE.preset,
    scale: bounded(input.scale, 100, 65, 165),
    bottom: bounded(input.bottom, 9, 4, 25),
  };
}
