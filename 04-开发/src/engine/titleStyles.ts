import type { TimelineClip } from '../types';
import { mediaTimeAt } from './timelineEditing';

export const TITLE_STYLES = [
  { id: 'mask-reveal', name: '遮罩揭字', color: '#ffd66a', duration: 3 },
  { id: 'line-swap', name: '两句轮换', color: '#ffbf67', duration: 4 },
  { id: 'marker-highlight', name: '手绘划重点', color: '#ffd15a', duration: 3.5 },
  { id: 'dark-card', name: '深色细线字卡', color: '#f5bf54', duration: 3.5 },
  { id: 'subject-headline', name: '人物身后大字', color: '#ffd27d', duration: 1.8 },
  { id: 'subject-planes', name: '前后双层文字', color: '#ffd27d', duration: 1.8 },
  { id: 'subject-words', name: '逐词遮挡字幕', color: '#ffaf50', duration: 1.8 },
] as const;

export type TitleStyleId = typeof TITLE_STYLES[number]['id'];
export type TitlePosition = 'left' | 'center' | 'right';
export const TITLE_POSITIONS: { id: TitlePosition; label: string }[] = [
  { id: 'left', label: '左侧' },
  { id: 'center', label: '居中' },
  { id: 'right', label: '右侧' },
];

export interface TitleStyle {
  id: TitleStyleId;
  text: string;
  secondary: string;
  emphasis: string;
  accent: string;
  position: TitlePosition;
  subject?: { assetId: string; matteId: string; start: number; duration: number };
  punch?: number;
  equalHeight?: boolean;
}

export function isSubjectTitle(id: TitleStyleId) {
  return id === 'subject-headline' || id === 'subject-planes' || id === 'subject-words';
}

export function titlePreset(id: TitleStyleId): TitleStyle {
  const subject = isSubjectTitle(id);
  return {
    id,
    text: subject ? '十亿' : id === 'marker-highlight' ? '花了多少？' : '怎么做？',
    secondary: subject ? 'TOKEN' : id === 'line-swap' ? '花了多少？' : '',
    emphasis: id === 'subject-planes' ? '1,000,000,000' : id === 'marker-highlight' ? '多少' : '',
    accent: TITLE_STYLES.find(preset => preset.id === id)!.color,
    position: subject ? 'center' : 'left',
  };
}

export function readTitleStyle(input: unknown): TitleStyle | undefined {
  if (!input || typeof input !== 'object') return;
  const value = input as Partial<TitleStyle>;
  if (!value.id || !TITLE_STYLES.some(({ id }) => value.id === id)) return;
  const defaults = titlePreset(value.id);
  const subject = value.subject;
  const isSubject = isSubjectTitle(value.id);
  return {
    id: value.id,
    text: typeof value.text === 'string' ? value.text.slice(0, 32) : defaults.text,
    secondary: typeof value.secondary === 'string' ? value.secondary.slice(0, 32) : defaults.secondary,
    emphasis: typeof value.emphasis === 'string' ? value.emphasis.slice(0, 16) : defaults.emphasis,
    accent: value.accent && /^#[0-9a-f]{6}$/i.test(value.accent) ? value.accent : defaults.accent,
    position: value.position && TITLE_POSITIONS.some(({ id }) => id === value.position) ? value.position : defaults.position,
    ...(isSubject && subject && typeof subject.assetId === 'string' && typeof subject.matteId === 'string' &&
      /^rec_[a-zA-Z0-9_-]{8,64}$/.test(subject.matteId) && Number.isFinite(subject.start) && subject.start >= 0 &&
      Number.isFinite(subject.duration) && subject.duration > 0 && subject.duration <= 30 ? { subject } : {}),
    ...(isSubject && typeof value.punch === 'number' && Number.isFinite(value.punch)
      ? { punch: Math.max(0, Math.min(15, value.punch)) } : {}),
    ...(value.id === 'subject-headline' && value.equalHeight === true ? { equalHeight: true } : {}),
  };
}

export function activeTitleClips(clips: TimelineClip[], time: number) {
  return clips.filter(clip => clip.titleStyle && time >= clip.start && time < clip.start + clip.duration);
}

export function titleProgress(value: number) {
  return Math.max(0, Math.min(1, value));
}

export function easeTitle(value: number) {
  return 1 - Math.pow(1 - titleProgress(value), 3);
}

export function subjectTitleAt(title: TimelineClip, camera: TimelineClip, assetId: string | undefined, time: number) {
  const subject = title.titleStyle?.subject;
  if (!subject || subject.assetId !== assetId || camera.mediaFrame === 'circle') return;
  const matteTime = mediaTimeAt(camera, time) - subject.start;
  if (matteTime < -.001 || matteTime >= subject.duration) return;
  return { subject, matteTime: Math.max(0, matteTime) };
}

export function titlePunchScale(punch: number, time: number, duration: number) {
  const entry = easeTitle(time / .21);
  const tail = titleProgress((duration - time) / .24);
  return 1 + punch / 100 * entry * tail * tail * (3 - 2 * tail);
}
