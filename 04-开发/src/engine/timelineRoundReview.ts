import type { TimelineClip } from '../types';

export type RoundChangeKind = 'add' | 'update' | 'remove';

export interface RoundChange {
  id: string;
  kind: RoundChangeKind;
  before?: TimelineClip;
  after?: TimelineClip;
}

export interface TimelineRound {
  before: TimelineClip[];
  after: TimelineClip[];
  changes: RoundChange[];
}

export type RoundStatus = 'ready' | 'reverted' | 'conflict';

const stableJson = (v: unknown): string =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.keys(x)
          .sort()
          .reduce<Record<string, unknown>>((a, k) => ((a[k] = x[k]), a), {})
      : x,
  );

const sameClip = (a?: TimelineClip, b?: TimelineClip) =>
  a === b || (!!a && !!b && stableJson(a) === stableJson(b));

export function captureRound(
  before: readonly TimelineClip[],
  after: readonly TimelineClip[],
): TimelineRound {
  const beforeMap = new Map(before.map((c) => [c.id, c]));
  const afterMap = new Map(after.map((c) => [c.id, c]));
  const changes: RoundChange[] = [];
  for (const b of before) {
    const a = afterMap.get(b.id);
    if (!a) changes.push({ id: b.id, kind: 'remove', before: b });
    else if (!sameClip(b, a)) changes.push({ id: b.id, kind: 'update', before: b, after: a });
  }
  for (const a of after) {
    if (!beforeMap.has(a.id)) changes.push({ id: a.id, kind: 'add', after: a });
  }
  return { before: [...before], after: [...after], changes };
}

export function assessRound(current: readonly TimelineClip[], round: TimelineRound): RoundStatus {
  if (!round.changes.length) return 'reverted';
  const curMap = new Map(current.map((c) => [c.id, c]));
  if (round.changes.every((c) => sameClip(curMap.get(c.id), c.after))) return 'ready';
  if (round.changes.every((c) => sameClip(curMap.get(c.id), c.before))) return 'reverted';
  return 'conflict';
}

export function restoreRound(
  current: readonly TimelineClip[],
  round: TimelineRound,
): TimelineClip[] | null {
  if (assessRound(current, round) !== 'ready') return null;
  const added = new Set<string>();
  const updated = new Map<string, TimelineClip>();
  const removed = new Set<string>();
  for (const c of round.changes) {
    if (c.kind === 'add') added.add(c.id);
    else if (c.kind === 'update' && c.before) updated.set(c.id, c.before);
    else if (c.kind === 'remove') removed.add(c.id);
  }
  const next = current.filter((c) => !added.has(c.id)).map((c) => updated.get(c.id) ?? c);
  const pos = (id: string) => next.findIndex((c) => c.id === id);
  for (let i = 0; i < round.before.length; i++) {
    const clip = round.before[i];
    if (!removed.has(clip.id)) continue;
    let at = Math.min(i, next.length);
    for (let d = 1; i - d >= 0 || i + d < round.before.length; d++) {
      const left = i - d >= 0 ? pos(round.before[i - d].id) : -1;
      if (left !== -1) { at = left + 1; break; }
      const right = i + d < round.before.length ? pos(round.before[i + d].id) : -1;
      if (right !== -1) { at = right; break; }
    }
    next.splice(at, 0, clip);
  }
  return next;
}
