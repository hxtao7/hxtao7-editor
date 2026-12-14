import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectState } from '../types';
import { fetchProjectHistorySnapshot, hasProjectWork, saveProjectToHistory, saveProjectToHistoryKeepalive } from '../engine/projectHistory';
import { createMonotonicSavedAt, DRAFT_KEY, parseSavedAtMs, projectContentKey, serializeProject } from '../engine/projectStorage';

type SaveStatus = 'empty' | 'pending' | 'saving' | 'saved' | 'error';
type Draft = { project: ProjectState; key: string; savedAt: string };

function readDraftTimestamp(storage: Storage | null, projectId: string | undefined) {
  try {
    const raw = storage?.getItem(DRAFT_KEY);
    const file = raw ? JSON.parse(raw) : null;
    return file && file.project?.projectId === projectId && parseSavedAtMs(file.savedAt) ? file.savedAt as string : undefined;
  } catch {
    return undefined;
  }
}

export function useProjectAutosave(
  state: ProjectState, camera: string, voiceover: string, getStorage: () => Storage | null,
  restore: (state: ProjectState) => void, warn: (message: string) => void,
): SaveStatus {
  const snapshot = useMemo(() => ({ ...state, transcripts: { camera, voiceover } }), [state, camera, voiceover]);
  const key = useMemo(() => projectContentKey(snapshot), [snapshot]);
  const [status, setStatus] = useState<SaveStatus>('empty');
  const [initial] = useState<Draft>(() => {
    const timestamp = readDraftTimestamp(getStorage(), snapshot.projectId);
    const now = createMonotonicSavedAt(timestamp);
    return { project: snapshot, key, savedAt: timestamp ?? now };
  });
  const current = useRef(initial);
  const latest = useRef({ snapshot, key, getStorage, restore, warn });
  latest.current = { snapshot, key, getStorage, restore, warn };
  const lastSaved = useRef<Draft>();
  const inFlight = useRef(new Set<Draft>());
  const warned = useRef(false);
  const timer = useRef<number>();

  const writeDraft = useCallback((draft: Draft) => {
    try {
      const storage = latest.current.getStorage();
      if (!storage) throw new Error();
      storage.setItem(DRAFT_KEY, serializeProject(draft.project, draft.savedAt));
      warned.current = false;
    } catch {
      if (!warned.current) {
        warned.current = true;
        latest.current.warn('浏览器草稿无法保存，仍会尝试保存到项目历史。');
      }
    }
  }, []);

  const capture = useCallback(() => {
    const { snapshot: project, key } = latest.current;
    if (current.current.key !== key) {
      current.current = { project, key, savedAt: createMonotonicSavedAt(current.current.savedAt) };
    }
    return current.current;
  }, []);

  const flush = useCallback(async (draft: Draft) => {
    if (!hasProjectWork(draft.project) || !draft.project.projectId || lastSaved.current === draft || inFlight.current.has(draft)) return;
    inFlight.current.add(draft);
    if (current.current === draft) setStatus('saving');
    try {
      await saveProjectToHistory(draft.project, { savedAt: draft.savedAt, signal: AbortSignal.timeout(8000) });
      if (current.current === draft) {
        lastSaved.current = draft;
        setStatus('saved');
      }
    } catch {
      if (current.current === draft) setStatus('error');
    } finally {
      inFlight.current.delete(draft);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { projectId } = initial.project;
    if (projectId && hasProjectWork(initial.project)) {
      void fetchProjectHistorySnapshot(projectId, AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]))
        .then(remote => {
          if (controller.signal.aborted || current.current !== initial || latest.current.key !== initial.key) return;
          if (remote && parseSavedAtMs(remote.savedAt) >= parseSavedAtMs(initial.savedAt)) {
            const project = { ...remote.project, transcripts: { camera: remote.project.transcripts?.camera ?? '', voiceover: remote.project.transcripts?.voiceover ?? '' } };
            const recovered = { project, key: projectContentKey(project), savedAt: remote.savedAt };
            createMonotonicSavedAt(remote.savedAt);
            current.current = recovered;
            lastSaved.current = recovered;
            writeDraft(recovered);
            setStatus('saved');
            if (initial.key !== recovered.key) latest.current.restore(project);
          } else {
            void flush(initial);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted && current.current === initial) void flush(initial);
        });
    }
    return () => controller.abort();
  }, [initial, flush, writeDraft]);

  useEffect(() => {
    const draft = capture();
    writeDraft(draft);
    if (!hasProjectWork(draft.project)) { setStatus('empty'); return; }
    if (draft === initial || draft === lastSaved.current) return;
    setStatus('pending');
    timer.current = window.setTimeout(() => { void flush(draft); }, 1000);
    return () => window.clearTimeout(timer.current);
  }, [key, initial, capture, flush, writeDraft]);

  useEffect(() => {
    const visibility = () => {
      if (!document.hidden) return;
      const draft = capture();
      writeDraft(draft);
      void flush(draft);
    };
    const close = () => {
      const draft = capture();
      writeDraft(draft);
      if (draft !== lastSaved.current && hasProjectWork(draft.project)) {
        saveProjectToHistoryKeepalive(draft.project, draft.savedAt);
      }
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', close);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', close);
    };
  }, [capture, flush, writeDraft]);

  return status;
}
