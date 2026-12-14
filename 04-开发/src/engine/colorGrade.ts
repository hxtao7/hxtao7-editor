import type { TimelineClip } from '../types';

export const COLOR_CONTROLS = [
  { key: 'brightness', label: '亮度', min: -60, max: 60 },
  { key: 'contrast', label: '对比度', min: -75, max: 75 },
  { key: 'saturation', label: '饱和度', min: -100, max: 100 },
  { key: 'highlights', label: '高光', min: -100, max: 100 },
  { key: 'shadows', label: '阴影', min: -100, max: 100 },
  { key: 'temperature', label: '色温', min: -100, max: 100 },
  { key: 'tint', label: '色调', min: -100, max: 100 },
] as const;
export const CURVE_CHANNELS = ['master', 'red', 'green', 'blue'] as const;
export const MAX_CURVE_POINTS = 10;
export const MIN_CURVE_POINT_DISTANCE = .02;

export type CurveChannel = typeof CURVE_CHANNELS[number];
export type CurvePoint = readonly [number, number];
type ColorParameter = typeof COLOR_CONTROLS[number]['key'];
export type ClipColorGrade = Record<ColorParameter, number> & { curves: Record<CurveChannel, CurvePoint[]> };

const linear: readonly CurvePoint[] = [[0, 0], [1, 1]];
const clampUnit = (value: number) => Math.min(1, Math.max(0, value));

function normalizeCurve(input: unknown): CurvePoint[] {
  if (!Array.isArray(input)) return linear.slice();
  const points: CurvePoint[] = input
    .filter((item): item is [number, number] => Array.isArray(item) && item.length === 2 &&
      item.every((value) => typeof value === 'number' && Number.isFinite(value)))
    .map(([x, y]): CurvePoint => [clampUnit(x), clampUnit(y)])
    .sort(([a], [b]) => a - b);
  const left = points.find(([x]) => x === 0) ?? linear[0];
  const right = points.find(([x]) => x === 1) ?? linear[1];
  const result = [left];
  for (const point of points) {
    if (point[0] - result[result.length - 1][0] < MIN_CURVE_POINT_DISTANCE ||
        1 - point[0] < MIN_CURVE_POINT_DISTANCE) continue;
    if (result.length === MAX_CURVE_POINTS - 1) break;
    result.push(point);
  }
  return [...result, right];
}

export function normalizeColorGrade(input?: unknown): ClipColorGrade {
  const grade = input && typeof input === 'object' ? input as Partial<ClipColorGrade> : {};
  const parameters = Object.fromEntries(COLOR_CONTROLS.map(({ key, min, max }) => {
    const value = grade[key];
    return [key, typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : 0];
  })) as Record<ColorParameter, number>;
  const curves = Object.fromEntries(CURVE_CHANNELS.map((channel) =>
    [channel, normalizeCurve(grade.curves?.[channel])])) as ClipColorGrade['curves'];
  return { ...parameters, curves };
}

export function canColorGrade(clip: TimelineClip): boolean {
  return clip.track === 'camera' || (clip.track === 'screen_gap' && Boolean(clip.screenRecordingId)) ||
    (clip.track === 'pip' && Boolean(clip.pictureInPicture?.screenRecordingId));
}

function curveSampler(points: readonly CurvePoint[]) {
  const differences = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const slopes = points.map((_, i) => {
    if (i === 0) return differences[0];
    if (i === points.length - 1) return differences[i - 1];
    const before = differences[i - 1], after = differences[i];
    if (before * after <= 0) return 0;
    const leftWidth = points[i][0] - points[i - 1][0], rightWidth = points[i + 1][0] - points[i][0];
    const w1 = 2 * rightWidth + leftWidth, w2 = rightWidth + 2 * leftWidth;
    return (w1 + w2) / (w1 / before + w2 / after);
  });
  return (value: number) => {
    const next = points.findIndex(([x]) => x >= value);
    if (next <= 0) return next === 0 ? points[0][1] : points[points.length - 1][1];
    const [x0, y0] = points[next - 1], [x1, y1] = points[next];
    const span = x1 - x0, t = (value - x0) / span;
    const t2 = t * t, t3 = t2 * t;
    const result = (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * span * slopes[next - 1] +
      (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * span * slopes[next];
    return Math.min(Math.max(y0, y1), Math.max(Math.min(y0, y1), result));
  };
}

export function sampleColorCurve(points: readonly CurvePoint[], size = 256): number[] {
  const sample = curveSampler(points);
  return Array.from({ length: size }, (_, i) => sample(i / (size - 1)));
}

export function buildColorGradeFilter(input?: ClipColorGrade): { matrix: string; tables: [string, string, string] } | null {
  if (!input) return null;
  const grade = normalizeColorGrade(input);
  if (COLOR_CONTROLS.every(({key}) => grade[key] === 0) &&
      CURVE_CHANNELS.every(channel => grade.curves[channel].every(([x, y]) => x === y))) return null;

  const contrast = 1 + grade.contrast / 100;
  const saturation = 1 + grade.saturation / 100;
  const bias = .5 * (1 - contrast) + grade.brightness / 200;
  const warmth = grade.temperature / 100;
  const tint = grade.tint / 100;
  const gains = [1 + warmth * .24 + tint * .055, 1 - tint * .15, 1 - warmth * .24 + tint * .055];
  const weights = [.2126, .7152, .0722];
  const matrix = gains.flatMap((gain, row) => [
    ...weights.map((weight, column) => (weight * (1 - saturation) + (row === column ? saturation : 0)) * gain * contrast),
    0, bias * gain,
  ]).concat([0, 0, 0, 1, 0]).map((value) => value.toFixed(5)).join(' ');
  const master = curveSampler(grade.curves.master);
  const level = (i: number) => {
    const x = i / 255;
    return master(clampUnit(x + (grade.highlights / 500) * x ** 2 + (grade.shadows / 500) * (1 - x) ** 2));
  };
  const table = (channel: CurveChannel) => {
    const sample = curveSampler(grade.curves[channel]);
    return Array.from({ length: 256 }, (_, i) => sample(level(i)).toFixed(5)).join(' ');
  };
  return { matrix, tables: [table('red'), table('green'), table('blue')] };
}
