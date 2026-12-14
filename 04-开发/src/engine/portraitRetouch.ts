export const PORTRAIT_CONTROLS = [
  { key: 'smooth', label: '磨皮' },
  { key: 'evenTone', label: '肤色均匀' },
  { key: 'brighten', label: '面部提亮' },
  { key: 'darkCircles', label: '淡化黑眼圈' },
] as const;

type StrengthKey = typeof PORTRAIT_CONTROLS[number]['key'];
export type PortraitRetouch = { enabled: boolean } & Record<StrengthKey, number>;
export const NATURAL_PORTRAIT: PortraitRetouch = {
  enabled: true, smooth: 26, evenTone: 18, brighten: 12, darkCircles: 18,
};

export function normalizePortraitRetouch(input?: unknown): PortraitRetouch {
  const value = input && typeof input === 'object' ? input as Partial<PortraitRetouch> : {};
  if (value.enabled !== true) return { enabled: false, smooth: 0, evenTone: 0, brighten: 0, darkCircles: 0 };
  const result = { ...NATURAL_PORTRAIT };
  for (const { key } of PORTRAIT_CONTROLS) {
    const strength = value[key];
    if (typeof strength === 'number' && Number.isFinite(strength)) {
      result[key] = Math.round(Math.max(0, Math.min(100, strength)));
    }
  }
  return result;
}

type Point = { x: number; y: number };
type Ellipse = Point & { rx: number; ry: number; angle: number };
const faceOval = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];

export function portraitRegions(points: Point[], width: number, height: number) {
  if (points.length < 455) return null;
  const at = (i: number) => ({ x: points[i].x * width, y: points[i].y * height });
  const outline = faceOval.map(at);
  const left = Math.min(...outline.map(p => p.x));
  const right = Math.max(...outline.map(p => p.x));
  const top = Math.min(...outline.map(p => p.y));
  const bottom = Math.max(...outline.map(p => p.y));
  const faceHeight = bottom - top;
  const faceWidth = right - left;
  if (faceHeight < 18 || faceWidth < 12) return null;

  const protectedFeatures: Ellipse[] = [];
  const underEyes: Ellipse[] = [];
  for (const [a, b, lower, upper] of [[33,133,145,159], [362,263,374,386]]) {
    let start = at(a), end = at(b);
    if (start.x > end.x) [start, end] = [end, start];
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const eyeWidth = Math.hypot(end.x - start.x, end.y - start.y);
    if (eyeWidth < 3) continue;
    const down = { x: -Math.sin(angle), y: Math.cos(angle) };
    const lid = at(lower);
    const upperLid = at(upper);
    protectedFeatures.push({
      x: upperLid.x - down.x * faceHeight * .032,
      y: upperLid.y - down.y * faceHeight * .032,
      rx: eyeWidth * .76, ry: faceHeight * .08, angle,
    });
    underEyes.push({
      x: lid.x + down.x * faceHeight * .051,
      y: lid.y + down.y * faceHeight * .051,
      rx: eyeWidth * .59, ry: faceHeight * .043, angle,
    });
  }
  const a = at(61), b = at(291), lip = at(13);
  protectedFeatures.push({
    ...lip, rx: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y) * .64),
    ry: faceHeight * .065, angle: Math.atan2(b.y - a.y, b.x - a.x),
  });
  return { outline, protectedFeatures, underEyes, left, right, top, bottom, faceWidth };
}
