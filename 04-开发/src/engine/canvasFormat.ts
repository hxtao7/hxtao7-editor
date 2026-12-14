export type CanvasAspectRatio = '16:9' | '9:16';

export function normalizeAspectRatio(value: unknown): CanvasAspectRatio {
  return value === '16:9' ? '16:9' : '9:16';
}

export function getCanvasSize(value: unknown): { width: number; height: number } {
  return normalizeAspectRatio(value) === '16:9'
    ? { width: 1920, height: 1080 }
    : { width: 1080, height: 1920 };
}
