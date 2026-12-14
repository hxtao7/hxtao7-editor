import type { UsageGroup, UsageWindow } from '../constants/agentQuota';

type CodexWindow = { usedPercent?: number; windowDurationMins?: number; resetsAt?: number | null };
type CodexLimit = { limitId?: string; limitName?: string | null; normalModelSlug?: string | null; primary?: CodexWindow | null; secondary?: CodexWindow | null };
export type CodexRateLimits = { rateLimits?: CodexLimit; rateLimitsByLimitId?: Record<string, CodexLimit> };
type GoogleBucket = { id: string; window: string; remaining_fraction?: number; reset_time?: string | null; disabled?: boolean };
type GoogleUsage = { command?: { data?: { groups?: { buckets?: GoogleBucket[] }[] } } };

function windowData(minutes: number | undefined, percent: number, reset: number | string | null | undefined): UsageWindow[] {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0 || !Number.isFinite(percent)) return [];
  const resetDate = reset ? new Date(reset) : null;
  return [{
    minutes, remainingPercent: Math.min(100, Math.max(0, percent)),
    resetsAt: resetDate && Number.isFinite(resetDate.getTime()) ? resetDate.toISOString() : null,
  }];
}

export function codexUsage(data: CodexRateLimits): UsageGroup[] {
  const limits = new Map(Object.entries(data.rateLimitsByLimitId ?? {}));
  if (data.rateLimits && !limits.has('codex')) limits.set('codex', data.rateLimits);
  return [...limits].flatMap(([id, limit]) => {
    const windows = [limit.primary, limit.secondary].flatMap(window =>
      windowData(window?.windowDurationMins, 100 - (window?.usedPercent ?? NaN),
        typeof window?.resetsAt === 'number' ? window.resetsAt * 1000 : null));
    if (!windows.length) return [];
    return [{
      provider: 'codex', id, label: id === 'codex' ? 'Codex 共享额度' : limit.limitName || 'Codex 模型额度',
      ...(limit.normalModelSlug ? { modelSlug: limit.normalModelSlug } : {}),
      windows: windows.sort((a, b) => a.minutes - b.minutes),
    }];
  });
}

export function antigravityUsage(data: GoogleUsage): UsageGroup[] {
  return (data.command?.data?.groups ?? []).flatMap(group => {
    const buckets = group.buckets ?? [];
    const groupId = ['gemini', '3p'].find(id => buckets.some(bucket => bucket.id.startsWith(id + '-')));
    if (!groupId) return [];
    const windows = buckets.filter(bucket => !bucket.disabled).flatMap(bucket =>
      windowData(bucket.window === '5h' ? 300 : bucket.window === 'weekly' ? 10080 : undefined,
        (bucket.remaining_fraction ?? NaN) * 100, bucket.reset_time));
    if (!windows.length) return [];
    return [{ provider: 'antigravity', id: groupId, label: groupId === 'gemini' ? '反重力 · Gemini 组' : '反重力 · 第三方模型组',
      windows: windows.sort((a, b) => a.minutes - b.minutes) }];
  });
}
