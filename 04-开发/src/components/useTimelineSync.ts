import { useEffect, useRef } from 'react';
import type { ProjectState } from '../types';
import { readTimelineBatch, type TimelineBatch } from '../engine/timelineSync';

type Result = { id: string; status: 'applied' | 'conflict'; error?: string };

export function useTimelineSync(
  read: () => ProjectState, apply: (batch: TimelineBatch) => void,
  canApply: () => boolean,
) {
  const sessionRef = useRef<string>();
  sessionRef.current ??= crypto.randomUUID();
  const callbacks = useRef({ read, apply, canApply });
  callbacks.current = { read, apply, canApply };
  useEffect(() => {
    const session = sessionRef.current!;
    const done = new Map<string, Result>();
    const controller = new AbortController();
    let timer: number;
    let busy = false;
    let requested = false;
    let pointerDown = false;
    const hold = () => { pointerDown = true; };
    const release = () => { pointerDown = false; };
    window.addEventListener('pointerdown', hold, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', release);
    async function observe() {
      if (controller.signal.aborted) return;
      if (busy) { requested = true; return; }
      clearTimeout(timer);
      busy = true;
      requested = false;
      try {
        const current = callbacks.current.read();
        if (!current.projectId) return;
        const results = [...done.values()].slice(-20);
        const response = await fetch('/api/timeline-sync', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
          body: JSON.stringify({ action: 'observe', session, projectId: current.projectId, name: current.name,
            clips: current.clips, focused: document.hasFocus(), results }),
        });
        if (!response.ok) return;
        const { batches } = await response.json() as { batches: TimelineBatch[] };
        if (controller.signal.aborted || pointerDown || !callbacks.current.canApply()) return;
        for (const batch of batches) {
          if (done.has(batch.id)) continue;
          try {
            callbacks.current.apply(readTimelineBatch(batch));
            done.set(batch.id, { id: batch.id, status: 'applied' });
          } catch (error) {
            done.set(batch.id, { id: batch.id, status: 'conflict',
              error: error instanceof Error ? error.message : '当前片段无法同步。' });
          }
        }
        while (done.size > 40) done.delete(done.keys().next().value!);
      } catch {
        // A temporary local server restart leaves the on-screen project available.
      } finally {
        busy = false;
        if (!controller.signal.aborted) timer = window.setTimeout(observe, requested ? 0 : document.hidden ? 2000 : 850);
      }
    }
    const stream = new EventSource('/api/timeline-sync?events=' + encodeURIComponent(session));
    stream.addEventListener('edit', () => { void observe(); });
    document.addEventListener('visibilitychange', observe);
    void observe();
    return () => {
      stream.close();
      document.removeEventListener('visibilitychange', observe);
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('pointerdown', hold, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('blur', release);
    };
  }, []);
}
