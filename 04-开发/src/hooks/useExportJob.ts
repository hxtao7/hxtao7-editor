import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectState } from '../types';
import { normalizeAspectRatio, type CanvasAspectRatio } from '../engine/canvasFormat';
import {
  cancelExportJob,
  createExportJob,
  getExportDownloadUrl,
  getExportJobStatus,
  resolveCameraAsset,
  sanitizeProjectForExport,
  startExportJob,
  uploadExportMedia,
  validateProjectForExport,
  type ExportJobStatus,
} from '../engine/exportClient';
import { packVoiceoverSources, resolveVoiceoverAsset } from '../engine/voiceoverExport';

export type ExportPhase = 'idle' | 'staging' | 'polling' | 'completed' | 'failed' | 'cancelled';

export interface ExportJobState {
  phase: ExportPhase;
  jobId: string | null;
  status: ExportJobStatus | null;
  progress: number;
  stage: string;
  currentFrame?: number;
  totalFrames?: number;
  error: string | null;
  warnings: string[];
  fileName?: string;
  fileSize?: number;
  downloadUrl?: string;
}

export interface BatchExportItemState extends ExportJobState {
  aspectRatio: CanvasAspectRatio;
  skippedReason?: string;
}

const DEFAULT_MUSIC_VOLUME = 0.15;
const POLL_INTERVAL_MS = 800;

const INITIAL_JOB_STATE: ExportJobState = {
  phase: 'idle',
  jobId: null,
  status: null,
  progress: 0,
  stage: '',
  error: null,
  warnings: [],
};

async function fetchBlobFromObjectUrl(objectUrl: string, label: string, signal: AbortSignal): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(objectUrl, { signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err;
    throw new Error(`无法读取${label}本地文件（链接可能已失效），请重新关联源文件后再试。`);
  }
  if (!res.ok) {
    throw new Error(`无法读取${label}本地文件（HTTP ${res.status}），请重新关联源文件后再试。`);
  }
  const blob = await res.blob();
  if (blob.size <= 0) {
    throw new Error(`${label}文件内容为空，请重新关联源文件后再试。`);
  }
  return blob;
}

function freezeProjectSnapshot(projectState: ProjectState): ProjectState {
  return {
    ...projectState,
    assets: projectState.assets.map((a) => ({ ...a })),
    screenRecordings: [...(projectState.screenRecordings ?? [])],
    clips: projectState.clips.map((c) => ({ ...c })),
  };
}

/** 管理成片导出任务（支持后台轮询、隐藏重开、安全取消、失败重试与横竖串行双导出） */
export function useExportJob() {
  const [job, setJob] = useState<ExportJobState>(INITIAL_JOB_STATE);
  const [batchJobs, setBatchJobs] = useState<BatchExportItemState[]>([]);
  const [musicFile, setMusicFile] = useState<File | null>(null);
  const [musicVolume, setMusicVolume] = useState<number>(DEFAULT_MUSIC_VOLUME);

  const epochRef = useRef(0);
  const batchEpochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const jobIdRef = useRef<string | null>(null);
  const runResolverRef = useRef<((result: ExportJobState) => void) | null>(null);

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const resolvePendingRun = useCallback((result: ExportJobState) => {
    const resolver = runResolverRef.current;
    if (resolver) {
      runResolverRef.current = null;
      resolver(result);
    }
  }, []);

  useEffect(() => {
    return () => {
      batchEpochRef.current += 1;
      epochRef.current += 1;
      clearPollTimer();
      abortRef.current?.abort();
      abortRef.current = null;
      resolvePendingRun({
        ...INITIAL_JOB_STATE,
        phase: 'cancelled',
        status: 'cancelled',
        stage: '已取消导出',
      });
    };
  }, [clearPollTimer, resolvePendingRun]);

  const cancelExport = useCallback(() => {
    batchEpochRef.current += 1;
    epochRef.current += 1;
    clearPollTimer();
    abortRef.current?.abort();
    abortRef.current = null;

    const activeJobId = jobIdRef.current;
    jobIdRef.current = null;
    if (activeJobId) {
      void cancelExportJob(activeJobId).catch(() => undefined);
    }

    const cancelledState: ExportJobState = {
      ...INITIAL_JOB_STATE,
      jobId: activeJobId,
      phase: 'cancelled',
      status: 'cancelled',
      stage: '已取消导出',
      error: null,
    };

    setJob((prev) => ({
      ...prev,
      phase: 'cancelled',
      status: 'cancelled',
      stage: '已取消导出',
      error: null,
    }));
    setBatchJobs((prev) =>
      prev.map((item) =>
        item.phase === 'staging' || item.phase === 'polling'
          ? {
              ...item,
              phase: 'cancelled',
              status: 'cancelled',
              stage: '已取消导出',
              error: null,
            }
          : item.phase === 'idle'
            ? {
                ...item,
                phase: 'cancelled',
                status: 'cancelled',
                stage: '已取消导出',
                skippedReason: '前序任务已取消',
              }
            : item,
      ),
    );
    resolvePendingRun(cancelledState);
  }, [clearPollTimer, resolvePendingRun]);

  const runSingleExport = useCallback(
    (
      snapshot: ProjectState,
      onUpdate?: (next: ExportJobState) => void,
    ): Promise<ExportJobState> => {
      const updateState = (updater: ExportJobState | ((prev: ExportJobState) => ExportJobState)) => {
        setJob((prev) => {
          const next = typeof updater === 'function' ? updater(prev) : updater;
          onUpdate?.(next);
          return next;
        });
      };

      const preflight = validateProjectForExport(snapshot);
      if (!preflight.ok) {
        const failedState: ExportJobState = {
          ...INITIAL_JOB_STATE,
          phase: 'failed',
          error: preflight.error,
        };
        updateState(failedState);
        return Promise.resolve(failedState);
      }

      const enabledClips = snapshot.clips.filter(c => !c.disabled && c.duration > 0);
      const cameraClipAssets = enabledClips.filter(c => c.track === 'camera').map(c => resolveCameraAsset(snapshot.assets, c));
      const cameraAssets = [...new Map(cameraClipAssets.flatMap(a=>a ? [[a.id,a] as const] : [])).values()];
      const voiceClips = enabledClips.filter(c => c.track === 'voiceover');
      const voiAssets = voiceClips.map((c) => resolveVoiceoverAsset(snapshot.assets, c));
      const voiAsset = voiAssets[0];
      const packVoices = new Set(voiAssets.map((a) => a?.id)).size > 1;

      if (cameraClipAssets.some(a=>!a?.objectUrl||a.relinkStatus==='missing_file')) {
        const failedState: ExportJobState = {
          ...INITIAL_JOB_STATE,
          phase: 'failed',
          error: '出镜视频源素材未关联或本地链接已失效，请重新关联后再导出。',
        };
        updateState(failedState);
        return Promise.resolve(failedState);
      }
      if (voiAssets.some((a) => !a?.objectUrl || a.relinkStatus === 'missing_file')) {
        const failedState: ExportJobState = {
          ...INITIAL_JOB_STATE,
          phase: 'failed',
          error: '旁白音频源素材未关联或本地链接已失效，请重新关联后再导出。',
        };
        updateState(failedState);
        return Promise.resolve(failedState);
      }

      const epoch = ++epochRef.current;
      clearPollTimer();
      abortRef.current?.abort();
      resolvePendingRun({
        ...INITIAL_JOB_STATE,
        phase: 'cancelled',
        status: 'cancelled',
        stage: '已取消导出',
      });

      const controller = new AbortController();
      abortRef.current = controller;
      jobIdRef.current = null;

      const selectedMusic = musicFile;
      const selectedVolume = Math.max(0, Math.min(1, musicVolume));

      const initialStagingState: ExportJobState = {
        phase: 'staging',
        jobId: null,
        status: 'created',
        progress: 0.01,
        stage: '正在创建导出任务…',
        error: null,
        warnings: preflight.warnings,
      };
      updateState(initialStagingState);

      const isStale = () => epoch !== epochRef.current || controller.signal.aborted;

      return new Promise<ExportJobState>((resolve) => {
        let settled = false;
        const finish = (result: ExportJobState) => {
          if (settled) return;
          settled = true;
          if (runResolverRef.current === finish) {
            runResolverRef.current = null;
          }
          resolve(result);
        };
        runResolverRef.current = finish;

        void (async () => {
          try {
            const packed = packVoices ? await packVoiceoverSources(snapshot, controller.signal) : null;
            const sanitized = sanitizeProjectForExport(packed?.snapshot ?? snapshot);
            const created = await createExportJob(
              {
                project: sanitized,
                musicVolume: selectedVolume,
                hasMusic: Boolean(selectedMusic),
              },
              controller.signal,
            );
            if (isStale()) {
              finish({ ...INITIAL_JOB_STATE, phase: 'cancelled', status: 'cancelled', stage: '已取消导出' });
              return;
            }

            jobIdRef.current = created.jobId;
            updateState((prev) => ({
              ...prev,
              jobId: created.jobId,
              status: created.status,
              warnings: created.warnings?.length ? created.warnings : prev.warnings,
            }));

            for (const camAsset of cameraAssets) {
              if(!camAsset.objectUrl) continue;
              updateState((prev) => ({ ...prev, progress: 0.02, stage: '正在暂存出镜视频…' }));
              const camBlob = await fetchBlobFromObjectUrl(camAsset.objectUrl, '出镜视频', controller.signal);
              if (isStale()) {
                finish({ ...INITIAL_JOB_STATE, jobId: created.jobId, phase: 'cancelled', status: 'cancelled', stage: '已取消导出' });
                return;
              }
              const role=cameraAssets.length===1?'camera':(`camera-${camAsset.id}` as const);
              await uploadExportMedia(created.jobId,role,camBlob,controller.signal);
              if (isStale()) {
                finish({ ...INITIAL_JOB_STATE, jobId: created.jobId, phase: 'cancelled', status: 'cancelled', stage: '已取消导出' });
                return;
              }
            }

            if (voiAsset?.objectUrl) {
              updateState((prev) => ({ ...prev, progress: 0.03, stage: '正在暂存旁白音频…' }));
              const voiBlob = packed?.blob ?? await fetchBlobFromObjectUrl(voiAsset.objectUrl, '旁白音频', controller.signal);
              if (isStale()) {
                finish({ ...INITIAL_JOB_STATE, jobId: created.jobId, phase: 'cancelled', status: 'cancelled', stage: '已取消导出' });
                return;
              }
              await uploadExportMedia(created.jobId, 'voiceover', voiBlob, controller.signal);
              if (isStale()) {
                finish({ ...INITIAL_JOB_STATE, jobId: created.jobId, phase: 'cancelled', status: 'cancelled', stage: '已取消导出' });
                return;
              }
            }

            if (selectedMusic) {
              updateState((prev) => ({ ...prev, progress: 0.04, stage: '正在暂存背景音乐…' }));
              await uploadExportMedia(created.jobId, 'music', selectedMusic, controller.signal);
              if (isStale()) {
                finish({ ...INITIAL_JOB_STATE, jobId: created.jobId, phase: 'cancelled', status: 'cancelled', stage: '已取消导出' });
                return;
              }
            }

            const started = await startExportJob(created.jobId, controller.signal);
            if (isStale()) {
              finish({ ...INITIAL_JOB_STATE, jobId: created.jobId, phase: 'cancelled', status: 'cancelled', stage: '已取消导出' });
              return;
            }

            updateState((prev) => ({
              ...prev,
              phase: 'polling',
              status: started.status,
              progress: Math.max(0.05, started.progress ?? 0.05),
              stage: started.status === 'queued' ? '已进入导出队列，等待渲染…' : '正在准备渲染环境…',
            }));

            const aspectLabel = normalizeAspectRatio(snapshot.aspectRatio) === '16:9' ? '横屏' : '竖屏';

            const poll = async () => {
              if (isStale()) {
                finish({ ...INITIAL_JOB_STATE, jobId: created.jobId, phase: 'cancelled', status: 'cancelled', stage: '已取消导出' });
                return;
              }
              try {
                const st = await getExportJobStatus(created.jobId, controller.signal);
                if (isStale()) {
                  finish({ ...INITIAL_JOB_STATE, jobId: created.jobId, phase: 'cancelled', status: 'cancelled', stage: '已取消导出' });
                  return;
                }

                if (st.status === 'completed') {
                  jobIdRef.current = null;
                  abortRef.current = null;
                  const completedState: ExportJobState = {
                    phase: 'completed',
                    jobId: st.jobId,
                    status: 'completed',
                    progress: 1,
                    stage: '导出完成',
                    currentFrame: st.currentFrame,
                    totalFrames: st.totalFrames,
                    error: null,
                    warnings: st.warnings ?? preflight.warnings,
                    fileName: st.fileName,
                    fileSize: st.fileSize,
                    downloadUrl: st.downloadUrl ?? getExportDownloadUrl(st.jobId),
                  };
                  updateState(completedState);
                  finish(completedState);
                  return;
                }

                if (st.status === 'failed') {
                  jobIdRef.current = null;
                  abortRef.current = null;
                  const failedState: ExportJobState = {
                    phase: 'failed',
                    jobId: st.jobId,
                    status: 'failed',
                    progress: typeof st.progress === 'number' ? st.progress : 0,
                    stage: st.stage ?? '导出失败',
                    currentFrame: st.currentFrame,
                    totalFrames: st.totalFrames,
                    error: st.error || '服务端渲染失败，请重试。',
                    warnings: st.warnings ?? preflight.warnings,
                  };
                  updateState(failedState);
                  finish(failedState);
                  return;
                }

                if (st.status === 'cancelled') {
                  jobIdRef.current = null;
                  abortRef.current = null;
                  const cancelledState: ExportJobState = {
                    phase: 'cancelled',
                    jobId: st.jobId,
                    status: 'cancelled',
                    progress: typeof st.progress === 'number' ? st.progress : 0,
                    stage: '已取消导出',
                    currentFrame: st.currentFrame,
                    totalFrames: st.totalFrames,
                    error: null,
                    warnings: st.warnings ?? preflight.warnings,
                  };
                  updateState(cancelledState);
                  finish(cancelledState);
                  return;
                }

                updateState((prev) => ({
                  ...prev,
                  phase: 'polling',
                  status: st.status,
                  progress: typeof st.progress === 'number' ? st.progress : prev.progress,
                  stage:
                    st.stage ||
                    (st.status === 'queued'
                      ? '排队等待渲染…'
                      : st.status === 'encoding'
                        ? '正在封装 MP4…'
                        : `正在渲染${aspectLabel}画面…`),
                  currentFrame: st.currentFrame,
                  totalFrames: st.totalFrames,
                  warnings: st.warnings ?? prev.warnings,
                }));

                pollTimerRef.current = window.setTimeout(() => {
                  void poll();
                }, POLL_INTERVAL_MS);
              } catch (err) {
                if (isStale() || (err instanceof Error && err.name === 'AbortError')) {
                  finish({ ...INITIAL_JOB_STATE, jobId: created.jobId, phase: 'cancelled', status: 'cancelled', stage: '已取消导出' });
                  return;
                }
                jobIdRef.current = null;
                abortRef.current = null;
                const message = err instanceof Error ? err.message : '查询导出进度失败';
                updateState((prev) => ({
                  ...prev,
                  phase: 'failed',
                  status: 'failed',
                  error: message,
                }));
                finish({
                  ...INITIAL_JOB_STATE,
                  jobId: created.jobId,
                  phase: 'failed',
                  status: 'failed',
                  error: message,
                });
              }
            };

            pollTimerRef.current = window.setTimeout(() => {
              void poll();
            }, POLL_INTERVAL_MS);
          } catch (err) {
            if (isStale() || (err instanceof Error && err.name === 'AbortError')) {
              finish({ ...INITIAL_JOB_STATE, jobId: jobIdRef.current, phase: 'cancelled', status: 'cancelled', stage: '已取消导出' });
              return;
            }
            jobIdRef.current = null;
            abortRef.current = null;
            const message = err instanceof Error ? err.message : '导出失败，请重试。';
            updateState((prev) => ({
              ...prev,
              phase: 'failed',
              status: 'failed',
              error: message,
            }));
            finish({
              ...INITIAL_JOB_STATE,
              phase: 'failed',
              status: 'failed',
              error: message,
            });
          }
        })();
      });
    },
    [clearPollTimer, musicFile, musicVolume, resolvePendingRun],
  );

  const startExport = useCallback(
    async (projectState: ProjectState): Promise<ExportJobState> => {
      batchEpochRef.current += 1;
      setBatchJobs([]);
      const snapshot = freezeProjectSnapshot(projectState);
      return runSingleExport(snapshot);
    },
    [runSingleExport],
  );

  const startSequentialExports = useCallback(
    async (
      projectState: ProjectState,
      aspectRatios: CanvasAspectRatio[],
    ): Promise<BatchExportItemState[]> => {
      const ratios: CanvasAspectRatio[] = aspectRatios.length > 0
        ? aspectRatios
        : [normalizeAspectRatio(projectState.aspectRatio)];
      const batchEpoch = ++batchEpochRef.current;

      // 同一份冻结快照，确保横竖两份导出内容完全一致且不受后续编辑影响
      const frozenSnapshot = freezeProjectSnapshot(projectState);

      const initialItems: BatchExportItemState[] = ratios.map((ratio) => ({
        ...INITIAL_JOB_STATE,
        aspectRatio: ratio,
        stage: '等待导出…',
      }));
      setBatchJobs(initialItems);

      const latestItems = [...initialItems];

      for (let i = 0; i < ratios.length; i += 1) {
        if (batchEpoch !== batchEpochRef.current) break;

        const ratio = ratios[i];
        const snapshotForRatio: ProjectState = {
          ...frozenSnapshot,
          aspectRatio: ratio,
        };

        const result = await runSingleExport(snapshotForRatio, (nextState) => {
          if (batchEpoch !== batchEpochRef.current) return;
          setBatchJobs((prev) =>
            prev.map((item, idx) =>
              idx === i ? { ...nextState, aspectRatio: ratio } : item,
            ),
          );
        });

        latestItems[i] = { ...result, aspectRatio: ratio };
        if (batchEpoch !== batchEpochRef.current) break;

        if (result.phase === 'failed' || result.phase === 'cancelled') {
          const reason = result.phase === 'cancelled' ? '前序任务已取消' : '前序任务失败，已停止后续导出';
          setBatchJobs((prev) =>
            prev.map((item, idx) => {
              if (idx === i) return { ...result, aspectRatio: ratio };
              if (idx > i && item.phase === 'idle') {
                return {
                  ...item,
                  phase: result.phase,
                  status: result.status,
                  stage: reason,
                  skippedReason: reason,
                };
              }
              return item;
            }),
          );
          for (let j = i + 1; j < latestItems.length; j += 1) {
            latestItems[j] = {
              ...latestItems[j],
              phase: result.phase,
              status: result.status,
              stage: reason,
              skippedReason: reason,
            };
          }
          break;
        }
      }

      return latestItems;
    },
    [runSingleExport],
  );

  const isRunning = job.phase === 'staging' || job.phase === 'polling';

  return {
    ...job,
    batchJobs,
    isRunning,
    musicFile,
    setMusicFile,
    musicVolume,
    setMusicVolume,
    startExport,
    startSequentialExports,
    cancelExport,
  };
}
