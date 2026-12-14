import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, Link2, Mic, Monitor, RotateCcw, Save, Square, Upload, UserRound, X } from 'lucide-react';
import type { AnalysisMode, AssetRole, GithubStyleId, GithubTemplateId, ImageMotionClipData, MediaAsset, PictureInPictureClipData, PresetCardType, ProjectState, RoleTranscriptionState, ScreenRecording, TimelineClip } from './types';
import type { PortraitRetouch } from './engine/portraitRetouch';
import type { ClipColorGrade } from './engine/colorGrade';
import { PRESETS } from './constants/presets';
import {
  activeClip, applyIncomingPlan, applyPlan, canSplitTimelineClip, collidesWithProtected, deleteClips, duplicateTimelineClips, emptyProject, isReplaceableAiClip, insertGithubPreset, insertImageMotion, insertMicrophoneClip, insertPipMotion, insertPreset, insertTitleClip, setClipSpeed, setTimelineClipFlag, splitTimelineClip, timelineDuration, trimClipLeft, trimClipRight, undoApply, updateCardData, updateClip, updateGithubMotion, updateImageMotion, updatePipMotion, upsertAsset,
} from './engine/projectState';
import { uid } from './engine/localPlanGenerator';
import { requestRemoteAnalysis } from './engine/analysisClient';
import { EXPORT_FPS, resolveCameraAsset } from './engine/exportClient';
import { resolveImageContentType, uploadImageFile } from './engine/imageMotion';
import { DEFAULT_WORKBENCH_GPT_MODEL, type WorkbenchAgentModel, type WorkbenchGptModel } from './constants/gptModels';
import { asksToReviewReference, parseAgentMessage } from './engine/agentMessage';
import { alignTimelineDeterministically } from './engine/alignExistingCaptions';
import { canRunWholeFilmTimeline, formatWholeFilmContextForLocalEdit, isWholeFilmEditRequest, timelineForWholeFilm, validateAndApplyWholeFilmPlan } from './engine/wholeFilmEdit';
import { fitProjectChat, priorEditingRequests } from './engine/agentProjectMemory';
import { applyTimelineAdjustments, CUT_COMMAND, hasArrangedTimeline, timelineForAdjustment } from './engine/timelineAdjustment';
import { isHeygenBatchConfirmation, isHeygenBatchRequest, readHeygenParts } from './engine/heygenBatch';
import { useHeygenChatBatch } from './engine/useHeygenChatBatch';
import { asksToRefreshHeygen, heygenDraftSignature, readAgentTimeline, reconcileHeygenDraft, wantsManualHeygen } from './engine/agentTimelineContext';
import { requestLocalTranscription, resolveMediaContentType } from './engine/transcriptionClient';
import { insertTimelineSources } from './engine/timelineSources';
import { fetchHeygenAvatars, type HeygenAvatarItem } from './engine/heygenClient';
import { validateAndBuildEditingPlan } from './engine/planValidator';
import { GITHUB_STYLES, buildMotionIframeUrl, defaultVariables, fetchTemplateSchema, makeGithubMotion, supportsTemplateStyle, templateDef, templateLibraryStyle } from './constants/githubPresets';
import { GithubPanel, type GhFormValue } from './components/GithubPanel';
import { MotionStageIframe } from './components/MotionStageIframe';
import { useTemplateSchema } from './components/GithubThumbCard';
import { cacheProjectMedia, loadDraft, matchFilesToAssets, parseProjectJson, projectMediaUrl, restoreProjectMedia, serializeProject } from './engine/projectStorage';
import { normalizeAspectRatio } from './engine/canvasFormat';
import { fmtSize, fmtTime, readMediaFile, readMediaMetadata, readMediaWaveform } from './engine/media';
import {
  backfillScreenGap,
  evaluateScreenGapCoverage,
  getScreenRecordingUrl,
  insertScreenRecordingClip,
  upsertScreenRecording,
} from './engine/screenRecording';
import {
  describeDisplayCaptureError,
  importLocalScreenFile,
  isScreenCaptureSupported,
  MAX_CAPTURE_BYTES,
  MAX_CAPTURE_DURATION_SEC,
  pickSupportedRecorderMimeType,
  probeVideoBlobDuration,
  uploadScreenRecording,
} from './engine/screenCapture';
import { LeftPanel } from './components/LeftPanel';
import { WorkbenchLayout } from './components/WorkbenchLayout';
import { Preview } from './components/Preview';
import { Timeline } from './components/Timeline';
import { TimelineSplitter } from './components/TimelineSplitter';
import { clipPlaybackRate, mediaTimeAt, migrateTimelineLayers, pasteTimelinePositions, type TimelinePositions } from './engine/timelineEditing';
import { readScreenFocusPoints, screenFocusCue, screenFocusPoints } from './engine/screenFocus';
import { isSubjectTitle, type TitleStyle } from './engine/titleStyles';
import { CLIP_PIP_PRESET, findVideoCut, transitionPreset } from './engine/videoTransitions';
import { useTimelineSync } from './components/useTimelineSync';
import { captureRound, restoreRound, type TimelineRound } from './engine/timelineRoundReview';
import { applyTimelineBatch } from './engine/timelineSync';
import { bindSpeechEffects, listSpeechTokens, reconcileSpeechAnchors, type SpeechAnchor } from './engine/speechAnchors';
import { ClipInspector } from './components/ClipInspector';
import { CardView } from './components/CardView';
import { HeygenModal } from './components/HeygenModal';
import { ExportModal } from './components/ExportModal';
import { ImageMotionEditor } from './components/ImageMotionEditor';
import { PipMotionEditor } from './components/PipMotionEditor';
import { ScreenFocusEditor } from './components/ScreenFocusEditor';
import { useExportJob } from './hooks/useExportJob';
import { useMicrophoneRecording } from './hooks/useMicrophoneRecording';
import { createProjectId, hasProjectWork, saveProjectToHistory } from './engine/projectHistory';
import { useProjectAutosave } from './hooks/useProjectAutosave';
import { ProjectHistoryDialog } from './components/ProjectHistoryDialog';
import { AgentMediaDialog } from './components/AgentMediaDialog';
import { prepareAgentAvatar, placeAgentAvatar, placeAgentRecording } from './engine/agentMediaPlacement';
import { allowedRecordingAddress, naturalActionCatalog, readNaturalAction, removeNaturalTarget, type NaturalAction } from './engine/agentNaturalActions';
import { recordAgentPage } from './engine/agentMediaClient';
import { detachProjectRecordings, OPEN_AVATAR, REMOVE_ALL_RECORDINGS, REMOVE_ALL_RECORDINGS_ALT, REMOVE_SELECTED, removeSelectedClips, RUN_RECORDINGS } from './engine/agentEditingCommands';

function rebind(s: ProjectState, role: AssetRole, id: string): ProjectState {
  const fix = (c: TimelineClip) => (
    c.track === role && !s.assets.some((a) => a.id === c.assetId && (a.sourceKind === 'microphone' || a.sourceKind === 'avatar' || a.sourceKind === 'timeline-import'))
      ? { ...c, assetId: id }
      : c
  );
  return { ...s, clips: s.clips.map(fix), preApplyClips: s.preApplyClips?.map(fix) ?? null, plan: s.plan ? { ...s.plan, clips: s.plan.clips.map(fix) } : null };
}

function mergeRestoredAssets(current: MediaAsset[], restored: MediaAsset[]): MediaAsset[] {
  return current.map((a) => {
    if (a.relinkStatus !== 'missing_file' || !a.localMediaId) return a;
    const hit = restored.find((r) => r.id === a.id && r.localMediaId === a.localMediaId);
    return hit && hit.relinkStatus === 'ready' ? hit : a;
  });
}

type TimelineUndoEntry = {
  before: TimelineClip[];
  after: TimelineClip[];
  beforeRecordings?: ScreenRecording[];
  afterRecordings?: ScreenRecording[];
  beforeAssets?: MediaAsset[];
  afterAssets?: MediaAsset[];
  wholeFilmUndo?: { plan: ProjectState['wholeFilmPlan'] };
  earlier?: TimelineUndoEntry[];
};

function getDraftStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export default function App() {
  const [state, setState] = useState<ProjectState>(() => {
    const d = loadDraft(getDraftStorage());
    if (!d) return {...emptyProject(),projectId:createProjectId()};
    return {...d, name:d.name === '小豆实测' ? '' : d.name, projectId:d.projectId ?? createProjectId()};
  });
  useEffect(() => { setState(migrateTimelineLayers); }, []);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(0.8);
  const [pps, setPps] = useState(24);
  const [portraitDraft, setPortraitDraft] = useState<{ id: string; value: PortraitRetouch } | null>(null);
  const [gradeDraft, setGradeDraft] = useState<{ id: string; value: ClipColorGrade } | null>(null);
  const [volumeDraft, setVolumeDraft] = useState<{ id: string; value: number } | null>(null);
  const [scaleDraft, setScaleDraft] = useState<{ id: string; value: number } | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectedId = selectedIds.at(-1) ?? null;
  useEffect(() => {
    setScaleDraft((draft) => draft && draft.id !== selectedId ? null : draft);
    setVolumeDraft((draft) => draft && draft.id !== selectedId ? null : draft);
    setGradeDraft((draft) => draft && draft.id !== selectedId ? null : draft);
  }, [selectedId]);
  const previewClipScale = (id: string, value: number | null) => {
    setScaleDraft((draft) => value === null ? (draft?.id === id ? null : draft) : { id, value });
  };
  const setSelectedId = (id: string | null) => setSelectedIds(id ? [id] : []);
  const [timelineHeight, setTimelineHeight] = useState<number>();
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [sourcePreview, setSourcePreview] = useState<MediaAsset | null>(null);
  const [screenPreview, setScreenPreview] = useState<ScreenRecording | null>(null);
  const [presetPreview, setPresetPreview] = useState<PresetCardType | null>(null);
  const [ghStyle, setGhStyle] = useState<GithubStyleId>('classic-orange');
  const [ghPreview, setGhPreview] = useState<GhFormValue | null>(null);
  const [analysisMode, setAnalysisMode] = useState<AnalysisMode>('standard');
  const [cameraTranscript, setCameraTranscript] = useState(() => state.transcripts?.camera ?? '');
  const [voiceoverTranscript, setVoiceoverTranscript] = useState(() => state.transcripts?.voiceover ?? '');
  const [gptModel, setGptModel] = useState<WorkbenchGptModel>(DEFAULT_WORKBENCH_GPT_MODEL);
  const [preferencesRevision, setPreferencesRevision] = useState(0);
  const [preparingTitle, setPreparingTitle] = useState(false);
  const [agentModels, setAgentModels] = useState<WorkbenchAgentModel[]>([]);
  const modelLabel = agentModels.find(model => model.id === gptModel)?.label ?? gptModel;
  const [gptConfigured, setGptConfigured] = useState<boolean | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [referenceProgress, setReferenceProgress] = useState('');
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [timelineImporting, setTimelineImporting] = useState(false);
  const [captionTimingBusy, setCaptionTimingBusy] = useState(false);
  const captionTimingJob=useRef<AbortController | null>(null);
  const [lastAdjustment, setLastAdjustment] = useState<TimelineUndoEntry | null>(null);
  const [timelineRound, setTimelineRound] = useState<TimelineRound | null>(null);
  const timelineImportJobs = useRef(new Set<AbortController>());
  const requestEpochRef = useRef(0);
  const projectEpochRef = useRef(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [agentMediaOpen, setAgentMediaOpen] = useState(false);
  const [switchBusy, setSwitchBusy] = useState(false);
  const transitionRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const [transcriptionState, setTranscriptionState] = useState<Record<AssetRole, RoleTranscriptionState>>({
    camera: { status: 'idle' },
    voiceover: { status: 'idle' },
  });
  const speechTokens = useMemo(() => listSpeechTokens(state), [state.clips, state.assets]);
  const stateRef = useRef(state);
  stateRef.current = state;
  const cameraTranscriptRef = useRef(cameraTranscript);
  cameraTranscriptRef.current = cameraTranscript;
  const voiceoverTranscriptRef = useRef(voiceoverTranscript);
  voiceoverTranscriptRef.current = voiceoverTranscript;
  const transcribeEpochRef = useRef<Record<AssetRole, number>>({ camera: 0, voiceover: 0 });
  const transcribeAbortRef = useRef<Record<AssetRole, AbortController | null>>({ camera: null, voiceover: null });
  const roleFileRef = useRef<Record<AssetRole, File | null>>({ camera: null, voiceover: null });
  const lastAutoTranscriptRef = useRef<Record<AssetRole, string>>({ camera: '', voiceover: '' });
  const [recordingState, setRecordingState] = useState<{
    status: 'idle' | 'recording' | 'saving';
    targetGapId: string | null;
    targetLabel: string;
    elapsedSec: number;
    bytes: number;
  }>({ status: 'idle', targetGapId: null, targetLabel: '', elapsedSec: 0, bytes: 0 });
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingBytesRef = useRef(0);
  const recordingStartMsRef = useRef(0);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingActiveRef = useRef(false);
  const recordingUploadAbortRef = useRef<AbortController | null>(null);
  const [heygenOpen, setHeygenOpen] = useState(false);
  const [heygenLoading, setHeygenLoading] = useState(false);
  const [heygenError, setHeygenError] = useState<string | null>(null);
  const [heygenAvatars, setHeygenAvatars] = useState<HeygenAvatarItem[]>([]);
  const [heygenHasMore, setHeygenHasMore] = useState(false);
  const heygenAbortRef = useRef<AbortController | null>(null);
  const heygenEpochRef = useRef(0);
  const [exportOpen, setExportOpen] = useState(false);
  const [screenFocusClipId, setScreenFocusClipId] = useState<string | null>(null);
  const [screenFocusIndex, setScreenFocusIndex] = useState(0);
  const [imageMotionEditor, setImageMotionEditor] = useState<{
    open: boolean;
    editingClipId: string | null;
    initialData: ImageMotionClipData | null;
    initialDuration?: number;
  }>({ open: false, editingClipId: null, initialData: null });
  const [pipMotionEditor, setPipMotionEditor] = useState<{
    open: boolean;
    editingClipId: string | null;
    initialData: PictureInPictureClipData | null;
    initialStart?: number;
    initialDuration?: number;
  }>({ open: false, editingClipId: null, initialData: null });
  const exportJob = useExportJob();
  const microphone = useMicrophoneRecording();
  const [toast, setToast] = useState<string>(() =>
    loadDraft(getDraftStorage())?.assets.length ? '已从浏览器草稿恢复项目元数据；本地媒体需要重新关联。' : '',
  );
  const batchInput = useRef<HTMLInputElement>(null);
  const openInput = useRef<HTMLInputElement>(null);
  const total = timelineDuration(state.clips);
  const aspectRatio = normalizeAspectRatio(state.aspectRatio);

  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(''), 6000); return () => clearTimeout(t); } }, [toast]);
  useEffect(() => {
    const epoch = projectEpochRef.current;
    const controller = new AbortController();
    if (stateRef.current.assets.some((a) => a.relinkStatus === 'missing_file' && a.localMediaId)) {
      restoreProjectMedia(stateRef.current, controller.signal)
        .then((restoredState) => {
          if (controller.signal.aborted || epoch !== projectEpochRef.current) return;
          const nextAssets = mergeRestoredAssets(stateRef.current.assets, restoredState.assets);
          const stillMissing = nextAssets.filter((a) => a.relinkStatus === 'missing_file').length;
          const restoredCount = nextAssets.filter((a, i) => a !== stateRef.current.assets[i]).length;
          if (restoredCount > 0) {
            setState((s) => ({ ...s, assets: mergeRestoredAssets(s.assets, restoredState.assets) }));
            setToast(
              stillMissing > 0
                ? `已自动恢复 ${restoredCount} 个本机缓存素材，仍有 ${stillMissing} 个需重新关联。`
                : '已自动恢复项目与本机缓存素材。',
            );
          }
        })
        .catch(() => { /* ignore */ });
    }
    return () => controller.abort();
  }, []);

  const cleanupCapture = useCallback(() => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const t of mediaStreamRef.current.getTracks()) {
        t.onended = null;
        try { t.stop(); } catch { /* ignore */ }
      }
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    recordingChunksRef.current = [];
    recordingBytesRef.current = 0;
    recordingActiveRef.current = false;
  }, []);

  useEffect(() => {
    return () => {
      cleanupCapture();
      recordingUploadAbortRef.current?.abort();
      heygenAbortRef.current?.abort();
      for (const job of timelineImportJobs.current) job.abort();
      captionTimingJob.current?.abort();
      transcribeAbortRef.current.camera?.abort();
      transcribeAbortRef.current.voiceover?.abort();
    };
  }, [cleanupCapture]);

  const loadHeygenAvatars = useCallback(async () => {
    const epoch = ++heygenEpochRef.current;
    heygenAbortRef.current?.abort();
    const controller = new AbortController();
    heygenAbortRef.current = controller;

    setHeygenLoading(true);
    setHeygenError(null);
    try {
      const res = await fetchHeygenAvatars(controller.signal);
      if (epoch !== heygenEpochRef.current) return;
      setHeygenAvatars(res.avatars);
      setHeygenHasMore(res.hasMore);
    } catch (err) {
      if (epoch !== heygenEpochRef.current) return;
      if (err instanceof Error && err.name === 'AbortError') return;
      setHeygenError(err instanceof Error ? err.message : '获取 HeyGen 数字人形象失败');
    } finally {
      if (epoch === heygenEpochRef.current) {
        setHeygenLoading(false);
        heygenAbortRef.current = null;
      }
    }
  }, []);

  const openHeygenModal = () => {
    setHeygenOpen(true);
    void loadHeygenAvatars();
  };

  const closeHeygenModal = () => {
    heygenEpochRef.current += 1;
    heygenAbortRef.current?.abort();
    heygenAbortRef.current = null;
    setHeygenLoading(false);
    setHeygenOpen(false);
  };

  // 主时钟
  const totalRef = useRef(total);
  totalRef.current = total;
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setPlayhead((p) => {
        const n = p + dt;
        if (n >= totalRef.current) { setPlaying(false); return totalRef.current; }
        return n;
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const seek = useCallback((t: number) => { setPlayhead(Math.max(0, Math.min(totalRef.current, t))); }, []);
  const togglePlay = () => {
    setSourcePreview(null);
    setScreenPreview(null);
    if (!playing && playhead >= total - 0.05) setPlayhead(0);
    setPlaying((v) => !v);
  };

  const playbackShortcut = useRef(togglePlay);
  playbackShortcut.current = togglePlay;
  const shortcutPlaying = useRef(playing);
  shortcutPlaying.current = playing;
  useEffect(() => {
    const onPlaybackKey = (event: KeyboardEvent) => {
      const space = event.code === 'Space' || event.key === ' ';
      const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      if (!space && !direction) return;
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || (space && event.shiftKey)) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select, button, a, [contenteditable], [role="textbox"], [role="combobox"], audio[controls], video[controls]')) return;
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      if (direction && shortcutPlaying.current) return;
      event.preventDefault();
      if (event.repeat) return;
      if (space) {
        playbackShortcut.current();
        return;
      }
      setSourcePreview(null);
      setScreenPreview(null);
      setPlayhead(current => {
        const position = current * EXPORT_FPS;
        const frame = event.shiftKey ? position + direction * EXPORT_FPS
          : direction < 0 ? Math.ceil(position - 1e-7) - 1 : Math.floor(position + 1e-7) + 1;
        const lastFrame = Math.max(0, Math.ceil(totalRef.current * EXPORT_FPS) - 1);
        const next = Math.max(0, Math.min(frame, lastFrame)) / EXPORT_FPS;
        return direction > 0 ? Math.max(current, next) : next;
      });
    };
    window.addEventListener('keydown', onPlaybackKey);
    return () => window.removeEventListener('keydown', onPlaybackKey);
  }, []);

  const cancelAllTranscriptions = useCallback(() => {
    for (const job of timelineImportJobs.current) job.abort();
    timelineImportJobs.current.clear();
    captionTimingJob.current?.abort();
    captionTimingJob.current = null;
    setCaptionTimingBusy(false);
    setTimelineImporting(false);
    transcribeEpochRef.current.camera += 1;
    transcribeEpochRef.current.voiceover += 1;
    transcribeAbortRef.current.camera?.abort();
    transcribeAbortRef.current.voiceover?.abort();
    transcribeAbortRef.current = { camera: null, voiceover: null };
    roleFileRef.current = { camera: null, voiceover: null };
    lastAutoTranscriptRef.current = { camera: '', voiceover: '' };
    setTranscriptionState({
      camera: { status: 'idle' },
      voiceover: { status: 'idle' },
    });
  }, []);

  const startRoleTranscription = useCallback(async (role: AssetRole, file: File, assetId: string) => {
    roleFileRef.current[role] = file;
    const projEpoch = projectEpochRef.current;
    const roleEpoch = ++transcribeEpochRef.current[role];
    transcribeAbortRef.current[role]?.abort();
    const controller = new AbortController();
    transcribeAbortRef.current[role] = controller;

    setTranscriptionState((prev) => ({
      ...prev,
      [role]: { status: 'loading', assetId },
    }));

    try {
      const result = await requestLocalTranscription(file, controller.signal);
      if (projEpoch !== projectEpochRef.current || roleEpoch !== transcribeEpochRef.current[role]) return;
      const liveAsset = stateRef.current.assets.find((a) => a.id === assetId);
      if (!liveAsset) return;
      const sourceWords = result.segments.flatMap(segment => segment.words ?? []);
      setState(state => ({ ...state, assets: state.assets.map(asset => asset.id === assetId ? { ...asset, sourceWords } : asset) }));

      const formatted = result.formattedTranscript.trim();
      if (!formatted) {
        setTranscriptionState((prev) => ({
          ...prev,
          [role]: { status: 'success', assetId },
        }));
        setToast(`${role === 'camera' ? '出镜视频' : '独立旁白'}转写完成，未检测到有效语音内容。`);
        return;
      }

      const currentText = role === 'camera' ? cameraTranscriptRef.current : voiceoverTranscriptRef.current;
      const shouldAutoFill = !currentText.trim() || currentText === lastAutoTranscriptRef.current[role];

      if (shouldAutoFill) {
        lastAutoTranscriptRef.current[role] = formatted;
        if (role === 'camera') {
          setCameraTranscript(formatted);
        } else {
          setVoiceoverTranscript(formatted);
        }
        setTranscriptionState((prev) => ({
          ...prev,
          [role]: { status: 'success', assetId },
        }));
        setToast(`已完成${role === 'camera' ? '出镜视频' : '独立旁白'}本机自动转写。`);
      } else {
        setTranscriptionState((prev) => ({
          ...prev,
          [role]: {
            status: 'success',
            assetId,
            preservedManual: true,
            pendingTranscript: formatted,
          },
        }));
        setToast('本机转写完成；已保留您手动输入的文稿，可在右侧点击「采用转写」。');
      }
    } catch (err) {
      if (projEpoch !== projectEpochRef.current || roleEpoch !== transcribeEpochRef.current[role]) return;
      if (err instanceof Error && err.name === 'AbortError') return;
      const liveAsset = stateRef.current.assets.find((a) => a.id === assetId);
      if (!liveAsset) return;

      setTranscriptionState((prev) => ({
        ...prev,
        [role]: {
          status: 'error',
          assetId,
          error: err instanceof Error ? err.message : '本机转写失败',
        },
      }));
    } finally {
      if (transcribeAbortRef.current[role] === controller) {
        transcribeAbortRef.current[role] = null;
      }
    }
  }, []);

  const retryTranscription = useCallback(
    (role: AssetRole) => {
      const file = roleFileRef.current[role];
      const asset = stateRef.current.assets.find((a) => a.role === role && a.sourceKind !== 'microphone' && a.sourceKind !== 'timeline-import');
      if (!file || !asset || asset.relinkStatus === 'missing_file') {
        setToast('请先导入或重新关联本地媒体文件后再重试转写。');
        return;
      }
      void startRoleTranscription(role, file, asset.id);
    },
    [startRoleTranscription],
  );

  const applyPendingTranscript = useCallback(
    (role: AssetRole) => {
      const pending = transcriptionState[role].pendingTranscript;
      if (!pending) return;
      lastAutoTranscriptRef.current[role] = pending;
      if (role === 'camera') {
        setCameraTranscript(pending);
      } else {
        setVoiceoverTranscript(pending);
      }
      setTranscriptionState((prev) => ({
        ...prev,
        [role]: {
          ...prev[role],
          preservedManual: false,
          pendingTranscript: undefined,
        },
      }));
    },
    [transcriptionState],
  );

  const persistImportedMedia = (assetId: string, file: File, epoch: number) => {
    cacheProjectMedia(file)
      .then((localMediaId) => {
        if (epoch !== projectEpochRef.current) return;
        setState((s) => ({
          ...s,
          assets: s.assets.map((a) => (a.id === assetId ? { ...a, localMediaId } : a)),
        }));
      })
      .catch(() => {
        if (epoch !== projectEpochRef.current) return;
        setToast('素材本机缓存保存失败（当前项目仍可正常剪辑，下次打开需重新关联）。');
      });
  };

  const onImport = async (role: AssetRole, file: File) => {
    const format = resolveMediaContentType(file);
    const kind = role === 'camera' ? 'video' : 'audio';
    if (!format.startsWith(kind + '/')) {
      setToast(kind === 'video' ? '请选择视频文件。' : '请选择音频文件。');
      return;
    }
    const projEpoch = projectEpochRef.current;
    setToast('正在读取本地文件…');
    const asset = await readMediaFile(file, role);
    if (projEpoch !== projectEpochRef.current) return;
    setState((s) => rebind(upsertAsset(s, asset), role, asset.id));
    setToast(`已导入${role === 'camera' ? '出镜视频' : '独立旁白'}：${file.name}（正在触发本机转写…）`);
    void startRoleTranscription(role, file, asset.id);
    persistImportedMedia(asset.id, file, projEpoch);
  };

  const refreshCaptionTiming = async () => {
    if (captionTimingJob.current) return;
    const assets = stateRef.current.assets.filter(asset=>asset.relinkStatus==='ready' && !asset.sourceWords?.length &&
      (asset.objectUrl?.startsWith('blob:') || asset.localMediaId));
    if (!assets.length) return;
    const controller = new AbortController();
    captionTimingJob.current = controller;
    setCaptionTimingBusy(true);
    let completed = 0;
    try {
      for (const asset of assets) {
        if (controller.signal.aborted) break;
        try {
          const url = asset.localMediaId ? projectMediaUrl(asset.localMediaId) : asset.objectUrl!;
          const response = await fetch(url, { signal: controller.signal });
          if (!response.ok) continue;
          const blob = await response.blob();
          const file = new File([blob], asset.fileName, { type: asset.mimeType || blob.type });
          const result = await requestLocalTranscription(file, controller.signal);
          const sourceWords = result.segments.flatMap(segment=>segment.words ?? []);
          if (controller.signal.aborted || !sourceWords.length) continue;
          setState(current=>({ ...current, assets: current.assets.map(item=>item.id===asset.id ? { ...item, sourceWords } : item) }));
          completed++;
        } catch { /* Other available sources can still be processed. */ }
      }
      if (!controller.signal.aborted) setToast(completed ? '已读取 ' + completed + ' 份素材的词级时间。' : '没有读到可用的词级时间，字幕继续使用估算节奏。');
    } finally {
      if (captionTimingJob.current === controller) {
        captionTimingJob.current = null;
        setCaptionTimingBusy(false);
      }
    }
  };

  const importTimelineFiles = async (files: File[], at: number, cachedMediaId?:string, lane?: number) => {
    const candidates = files.map(file => ({ file, type: resolveImageContentType(file) ?? resolveMediaContentType(file) }))
      .filter(item => /^(video|audio|image)\//.test(item.type));
    if (!candidates.length) {
      setToast('请拖入视频、音频，或 JPG、PNG、WebP 图片。');
      return;
    }
    const epoch = projectEpochRef.current;
    const controller = new AbortController();
    timelineImportJobs.current.add(controller);
    const current = () => epoch === projectEpochRef.current && !controller.signal.aborted;
    setTimelineImporting(true);
    const failures: string[] = [];
    try {
      if (files.length > candidates.length) failures.push('已跳过不支持的文件');
      const prepared = await Promise.all(candidates.map(async ({ file, type }) => {
        let url: string | undefined;
        try {
          const normalized = file.type === type ? file : new File([file], file.name, { type, lastModified: file.lastModified });
          if (type.startsWith('image/')) {
            const { id, width, height, displayName } = await uploadImageFile(normalized, controller.signal);
            return { kind: 'image' as const, imageMotion: { imageId: id, width, height, displayName, focusPoints: [] } };
          }
          const role = type.startsWith('video/') ? 'camera' : 'voiceover';
          const source = await readMediaMetadata(normalized, role);
          url = source.objectUrl;
          if (source.duration <= 0) throw new Error('浏览器无法读取素材时长');
          const asset:MediaAsset = {...source,sourceKind:'timeline-import'};
          if (cachedMediaId) {
            if (url) URL.revokeObjectURL(url);
            asset.localMediaId=cachedMediaId;
            asset.objectUrl=projectMediaUrl(cachedMediaId);
          }
          return { kind: 'media' as const, asset, file: normalized };
        } catch (error) {
          if (url) URL.revokeObjectURL(url);
          if (current()) failures.push(file.name + ' ' + (type.startsWith('image/') && error instanceof Error ? error.message : '无法读取'));
          return null;
        }
      }));
      const items = prepared.filter(item => item !== null);
      const media = items.filter(item => item.kind === 'media');
      if (!current()) {
        for (const {asset} of media) {
          if (asset.objectUrl?.startsWith('blob:')) URL.revokeObjectURL(asset.objectUrl);
        }
        return;
      }
      if (!items.length) {
        setToast(failures.join('；') || '没有可导入的素材。');
        return;
      }
      commitTimelineGesture(state => insertTimelineSources(state,
        items.map(item => item.kind === 'media' ? item.asset : { imageMotion: item.imageMotion }), at, lane));
      if (!media.length) {
        setToast(failures.length ? '已导入图片。' + failures.join('；') : `已放入 ${items.length} 张静态图片。`);
        return;
      }
      setToast(`已放入 ${items.length} 份素材，正在后台读取语音。`);
      const updateAsset = (id: string, patch: Partial<MediaAsset>) => {
        if (!current()) return;
        setState(state => ({ ...state, assets: state.assets.map(asset => asset.id === id ? { ...asset, ...patch } : asset) }));
      };
      const saveFiles = Promise.all(media.map(async ({ asset, file }) => {
        if (asset.localMediaId) return;
        try {
          const localMediaId = await cacheProjectMedia(file, controller.signal);
          updateAsset(asset.id, { localMediaId });
        } catch {
          if (current()) failures.push(asset.name + ' 保存失败，重开项目时需重新关联');
        }
      }));
      const readSources = async () => {
        for (const { asset, file } of media) {
          if (!current()) return;
          const waveform = readMediaWaveform(file).then(value => updateAsset(asset.id, { waveform: value }));
          if (file.size > 512 * 1024 * 1024) {
            failures.push(asset.name + ' 超过 512 MB，已跳过语音转写');
          } else {
            try {
              const speech = await requestLocalTranscription(file, controller.signal);
              updateAsset(asset.id, {
                sourceTranscript: speech.formattedTranscript.trim(),
                sourceWords: speech.segments.flatMap(segment => segment.words ?? []),
              });
            } catch {
              if (current()) failures.push(asset.name + ' 转写失败');
            }
          }
          await waveform;
        }
      };
      await Promise.all([saveFiles, readSources()]);
      if (current()) setToast(failures.length ? failures.join('；') + '。已保留导入的素材。' : '素材已导入，后台读取完成。');
    } finally {
      if (timelineImportJobs.current.delete(controller) && !timelineImportJobs.current.size) setTimelineImporting(false);
    }
  };

  const insertPersonalMedia = async (item:{id:string;name:string;addedAt:string}) => {
    const project=projectEpochRef.current;
    const at=playhead;
    const response=await fetch(projectMediaUrl(item.id),{signal:AbortSignal.timeout(20000)});
    if (!response.ok) throw new Error('个人素材的原文件暂时无法读取。');
    const blob=await response.blob();
    if (project!==projectEpochRef.current) return;
    if (!blob.size) throw new Error('个人素材的文件为空。');
    const date=Date.parse(item.addedAt);
    void importTimelineFiles([new File([blob],item.name,{type:blob.type,lastModified:Number.isFinite(date)?date:Date.now()})],at,item.id);
  };

  const relinkWith = async (assets: MediaAsset[], files: File[]) => {
    const projEpoch = projectEpochRef.current;
    const map = matchFilesToAssets(assets, files);
    const ids = Object.keys(map);
    if (!ids.length) { setToast('没有找到可匹配的文件，请选择与原素材同类型的本地文件。'); return; }
    const done: Array<{ asset: MediaAsset; file: File }> = [];
    for (const id of ids) {
      const a = assets.find((x) => x.id === id)!;
      const f = files[map[id]];
      const read = await readMediaFile(f, a.role, a.id);
      done.push({ asset: { ...read, sourceKind: a.sourceKind, sourceTranscript: a.sourceTranscript, sourceWords: a.sourceWords }, file: f });
    }
    if (projEpoch !== projectEpochRef.current) return;
    setState((s) => ({ ...s, assets: s.assets.map((a) => done.find((d) => d.asset.id === a.id)?.asset ?? a) }));
    setToast(`已重新关联 ${done.length} 个素材。`);
    for (const item of done) {
      persistImportedMedia(item.asset.id, item.file, projEpoch);
      if (item.asset.sourceKind !== 'microphone' && item.asset.sourceKind !== 'timeline-import') {
        void startRoleTranscription(item.asset.role, item.file, item.asset.id);
      }
    }
  };

  const missing = state.assets.filter((a) => a.relinkStatus === 'missing_file');

  const save = () => {
    const snapshot: ProjectState = {
      ...state,
      transcripts: { camera: cameraTranscript, voiceover: voiceoverTranscript },
    };
    const blob = new Blob([serializeProject(snapshot)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.name || '项目'}.workbench.json`;
    a.click();
    URL.revokeObjectURL(url);
    void saveProjectToHistory(snapshot).then(
      () => setToast('项目已保存到历史，也已下载项目文件。'),
      () => setToast('项目文件已下载，保存到项目历史失败。'),
    );
  };
  const cancelPendingAnalysis = () => {
    setReferenceProgress('');
    requestEpochRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsAnalyzing(false);
    setAnalysisError(null);
  };

  const applyProject = (s: ProjectState) => {
    try {
      setAgentMediaOpen(false);
      s = {...s,projectId:s.projectId ?? createProjectId()};
      setPresetPreview(null);
      setGhPreview(null);
      setHighlightId(null);
      microphone.cancel();
      const openEpoch = ++projectEpochRef.current;
      setTimelineRound(null);
      cancelPendingAnalysis();
      cancelAllTranscriptions();
      setCameraTranscript(s.transcripts?.camera ?? '');
      setVoiceoverTranscript(s.transcripts?.voiceover ?? '');
      setState(s);
      setPlayhead(0);
      setPlaying(false);
      setSelectedId(null);
      setSourcePreview(null);
      setScreenPreview(null);
      setImageMotionEditor({ open: false, editingClipId: null, initialData: null });
      setPipMotionEditor({ open: false, editingClipId: null, initialData: null });
      setToast(s.assets.length ? '项目已打开，正在检查本机缓存素材…' : '项目已打开。');
      if (s.assets.length) {
        void restoreProjectMedia(s)
          .then((restored) => {
            if (openEpoch !== projectEpochRef.current) return;
            const mergedSnap = mergeRestoredAssets(stateRef.current.assets, restored.assets);
            const stillMissing = mergedSnap.filter((a) => a.relinkStatus === 'missing_file').length;
            setState((cur) => ({ ...cur, assets: mergeRestoredAssets(cur.assets, restored.assets) }));
            setToast(
              stillMissing === 0
                ? '项目已打开，已自动恢复本机缓存素材。'
                : stillMissing < mergedSnap.length
                  ? `项目已打开，部分缓存素材已恢复，仍有 ${stillMissing} 个素材需要重新关联。`
                  : `项目已打开，${stillMissing} 个本地媒体需要重新关联。`,
            );
          })
          .catch(() => {
            if (openEpoch !== projectEpochRef.current) return;
            const stillMissing = stateRef.current.assets.filter((a) => a.relinkStatus === 'missing_file').length;
            if (stillMissing > 0) setToast(`项目已打开，${stillMissing} 个本地媒体需要重新关联。`);
          });
      }
    } catch (e) {
      setToast('打开失败：' + (e as Error).message);
    }
  };
  const autosave = useProjectAutosave(state, cameraTranscript, voiceoverTranscript, getDraftStorage, applyProject, setToast);
  const switchProject = async (next: ProjectState) => {
    if (transitionRef.current) throw new Error('正在切换项目，请稍候。');
    if (recordingState.status !== 'idle' || microphone.isBusy() || isAnalyzing) {
      throw new Error('请先完成当前录制或分析。');
    }
    transitionRef.current = true;
    setSwitchBusy(true);
    try {
      const current = stateRef.current;
      const camera = cameraTranscriptRef.current;
      const voiceover = voiceoverTranscriptRef.current;
      const snapshot = {...current,transcripts:{camera,voiceover}};
      if (current.projectId !== next.projectId && hasProjectWork(snapshot)) {
        await saveProjectToHistory(snapshot);
        if (current !== stateRef.current || camera !== cameraTranscriptRef.current || voiceover !== voiceoverTranscriptRef.current) {
          throw new Error('保存期间项目有新改动，请再试一次。');
        }
      }
      applyProject(next);
    } finally {
      transitionRef.current = false;
      setSwitchBusy(false);
    }
  };
  const open = async (file: File) => {
    try { await switchProject(parseProjectJson(await file.text())); }
    catch (error) { setToast(error instanceof Error ? error.message : '打开项目失败。'); }
  };
  const newProject = async () => {
    try {
      await switchProject({...emptyProject(),projectId:createProjectId()});
      setToast('已新建项目。之前的剪辑可在项目历史打开。');
    } catch (error) { setToast(error instanceof Error ? error.message : '新建项目失败。'); }
  };

  const selected = state.clips.find((c) => c.id === selectedId) ?? null;
  const screenFocusClip = state.clips.find(clip => clip.id === screenFocusClipId);

  function screenFocusMedia(clip: TimelineClip) {
    if (clip.track === 'screen_gap') {
      const coverage = evaluateScreenGapCoverage(clip, state.screenRecordings);
      if (coverage.status === 'full' || coverage.status === 'short') {
        return { url: getScreenRecordingUrl(coverage.recording.id), duration: coverage.recording.duration };
      }
    } else if (clip.track === 'camera') {
      const asset = resolveCameraAsset(state.assets, clip);
      if (asset?.objectUrl) return { url: asset.objectUrl, duration: asset.duration };
    }
    return null;
  }

  function openScreenFocus(clip: TimelineClip | null, index = 0) {
    if (!clip || !screenFocusMedia(clip)) {
      setToast('请先在时间轴选中一段录屏或视频素材。');
      return;
    }
    if (clip.locked) {
      setToast('请先解锁这段素材。');
      return;
    }
    setPlaying(false);
    setSourcePreview(null);
    setScreenPreview(null);
    setScreenFocusIndex(index);
    setScreenFocusClipId(clip.id);
  }

  const screenFocusSource = screenFocusClip && screenFocusMedia(screenFocusClip);
  const focusSourceStart = screenFocusClip?.sourceStart ?? 0;
  const focusSourceEnd = screenFocusClip && screenFocusSource
    ? Math.max(focusSourceStart, Math.min(
        focusSourceStart + screenFocusClip.duration * clipPlaybackRate(screenFocusClip),
        screenFocusSource.duration || Infinity,
      ) - .01)
    : focusSourceStart;
  const transitionCut = findVideoCut(state.clips, playhead, selectedId);
  const startMicrophone = () => {
    if (recordingState.status !== 'idle' || recordingActiveRef.current) return;
    if (selected?.track === 'camera') { setToast('此段有出镜原声，请选择旁白片段或空白时间段。'); return; }
    const target = selected;
    const at = target?.start ?? playhead;
    const epoch = projectEpochRef.current;
    setPlaying(false);
    void microphone.start(target?.label ?? '当前游标', async ({file, duration}, signal) => {
      if (duration < 0.5) throw new Error('录音时长不足 0.5 秒，请重录。');
      const mediaId = await cacheProjectMedia(file, signal);
      const read = await readMediaFile(file, 'voiceover');
      if (read.objectUrl) URL.revokeObjectURL(read.objectUrl);
      if (epoch !== projectEpochRef.current || signal.aborted) return;
      const asset: MediaAsset = {...read, name:'现场录音 ' + new Date().toLocaleTimeString('zh-CN'), sourceKind:'microphone', localMediaId:mediaId, objectUrl:projectMediaUrl(mediaId), duration: read.duration >= 0.5 ? Math.min(read.duration, duration) : duration};
      const result = insertMicrophoneClip(stateRef.current, asset, target?.id ?? null, at, target?.duration);
      if ('error' in result) {
        setState((s) => ({...s, assets:[...s.assets, asset]}));
        setToast(result.error);
      } else {
        setState(result.state);
        setSelectedId(result.clip.id);
        seek(result.clip.start);
        setToast('录音已放到独立旁白轨。');
      }
    }, setToast);
  };

  const stopScreenRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        cleanupCapture();
        setRecordingState({ status: 'idle', targetGapId: null, targetLabel: '', elapsedSec: 0, bytes: 0 });
      }
    }
  }, [cleanupCapture]);

  const startScreenRecording = async (targetGap?: TimelineClip) => {
    if (microphone.isBusy()) return;
    if (recordingActiveRef.current || recordingState.status !== 'idle') {
      setToast('正在录制或保存录屏，请先等待当前任务完成。');
      return;
    }
    if (!isScreenCaptureSupported()) {
      setToast('当前浏览器或环境不支持屏幕录制，请使用左侧「导入本地录屏」。');
      return;
    }

    const captureEpoch = projectEpochRef.current;
    const targetGapId = targetGap?.id ?? null;
    const targetLabel = targetGap?.label ?? '';

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    } catch (err) {
      setToast(describeDisplayCaptureError(err));
      return;
    }

    if (captureEpoch !== projectEpochRef.current) {
      for (const t of stream.getTracks()) {
        try { t.stop(); } catch { /* ignore */ }
      }
      setToast('项目已切换，已取消本次录屏。');
      return;
    }

    const mimeType = pickSupportedRecorderMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch (err) {
      for (const t of stream.getTracks()) {
        try { t.stop(); } catch { /* ignore */ }
      }
      setToast(describeDisplayCaptureError(err));
      return;
    }

    recordingActiveRef.current = true;
    mediaStreamRef.current = stream;
    mediaRecorderRef.current = recorder;
    recordingChunksRef.current = [];
    recordingBytesRef.current = 0;
    recordingStartMsRef.current = Date.now();
    setPlaying(false);
    setRecordingState({
      status: 'recording',
      targetGapId,
      targetLabel,
      elapsedSec: 0,
      bytes: 0,
    });

    recorder.ondataavailable = (e) => {
      if (!e.data || e.data.size <= 0) return;
      recordingChunksRef.current.push(e.data);
      recordingBytesRef.current += e.data.size;
      if (recordingBytesRef.current >= MAX_CAPTURE_BYTES && recorder.state !== 'inactive') {
        setToast('录屏已达体积上限，已自动停止并保存。');
        try { recorder.stop(); } catch { /* ignore */ }
      }
    };

    recorder.onerror = () => {
      cleanupCapture();
      setRecordingState({ status: 'idle', targetGapId: null, targetLabel: '', elapsedSec: 0, bytes: 0 });
      setToast('录屏过程中发生异常，已停止录制并释放设备。');
    };

    for (const track of stream.getTracks()) {
      track.onended = () => {
        if (recorder.state !== 'inactive') {
          try { recorder.stop(); } catch { /* ignore */ }
        }
      };
    }

    recorder.onstop = async () => {
      const elapsed = Math.max(0.5, (Date.now() - recordingStartMsRef.current) / 1000);
      const chunks = recordingChunksRef.current.slice();
      const recMime = recorder.mimeType || mimeType || 'video/webm';
      cleanupCapture();

      const totalBytes = chunks.reduce((sum, c) => sum + c.size, 0);
      if (chunks.length === 0 || totalBytes === 0) {
        setRecordingState({ status: 'idle', targetGapId: null, targetLabel: '', elapsedSec: 0, bytes: 0 });
        setToast('未采集到有效录屏画面，已取消保存。');
        return;
      }

      if (captureEpoch !== projectEpochRef.current) {
        setRecordingState({ status: 'idle', targetGapId: null, targetLabel: '', elapsedSec: 0, bytes: 0 });
        setToast('项目已切换，已放弃上一项目的未保存录屏。');
        return;
      }

      setRecordingState({ status: 'saving', targetGapId, targetLabel, elapsedSec: elapsed, bytes: totalBytes });
      const uploadController = new AbortController();
      recordingUploadAbortRef.current = uploadController;

      try {
        const blob = new Blob(chunks, { type: recMime });
        const duration = await probeVideoBlobDuration(blob, elapsed);
        const recName = targetLabel
          ? `${targetLabel} · 录屏`
          : `本机录屏 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
        const rec = await uploadScreenRecording(blob, {
          name: recName,
          duration,
          mimeType: recMime,
          signal: uploadController.signal,
        });

        if (captureEpoch !== projectEpochRef.current) {
          setToast('项目已切换，未写入当前项目。');
          return;
        }

        if (targetGapId) {
          let backfillMsg = `已录制并回填缺口（${fmtTime(rec.duration).slice(0, 5)}）。`;
          setState((s) => {
            const withRec = upsertScreenRecording(s, rec);
            const res = backfillScreenGap(withRec, targetGapId, rec.id);
            if (!res.ok) {
              backfillMsg = `录屏已存入素材库，但自动回填失败：${res.error}`;
              return withRec;
            }
            const updatedGap = res.state.clips.find((c) => c.id === targetGapId);
            if (updatedGap) {
              const cov = evaluateScreenGapCoverage(updatedGap, res.state.screenRecordings ?? []);
              if (cov.status === 'short') {
                backfillMsg = `已回填缺口，但录屏短于缺口（${cov.coveredSeconds.toFixed(1)}s / ${updatedGap.duration.toFixed(1)}s），剩余保持缺口。`;
              } else if (cov.status === 'full' && cov.isTrimmed) {
                backfillMsg = `已回填缺口（录屏较长，已按缺口 ${updatedGap.duration.toFixed(1)}s 裁用）。`;
              }
            }
            return res.state;
          });
          setSelectedId(targetGapId);
          setToast(backfillMsg);
        } else {
          setState((s) => upsertScreenRecording(s, rec));
          setToast('录屏已持久保存到本机素材库，可在左侧「插入游标」或「回填到选中缺口」。');
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        setToast(`录屏保存失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        if (recordingUploadAbortRef.current === uploadController) {
          recordingUploadAbortRef.current = null;
        }
        setRecordingState({ status: 'idle', targetGapId: null, targetLabel: '', elapsedSec: 0, bytes: 0 });
      }
    };

    recordingTimerRef.current = window.setInterval(() => {
      const elapsedSec = (Date.now() - recordingStartMsRef.current) / 1000;
      setRecordingState((prev) =>
        prev.status === 'recording'
          ? { ...prev, elapsedSec, bytes: recordingBytesRef.current }
          : prev,
      );
      if (elapsedSec >= MAX_CAPTURE_DURATION_SEC && recorder.state !== 'inactive') {
        setToast('已达到单次录屏时长上限（3 分钟），已自动停止并保存。');
        try { recorder.stop(); } catch { /* ignore */ }
      }
    }, 250);

    recorder.start(1000);
  };

  const onImportScreenFile = async (file: File) => {
    const epoch = projectEpochRef.current;
    setToast('正在保存本地录屏到项目素材库…');
    try {
      const rec = await importLocalScreenFile(file);
      if (epoch !== projectEpochRef.current) return;
      setState((s) => upsertScreenRecording(s, rec));
      setToast(`已导入本地录屏：${rec.name}（已持久保存）。`);
    } catch (err) {
      if (epoch !== projectEpochRef.current) return;
      setToast(`导入本地录屏失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const onBackfillSelectedGap = (rec: ScreenRecording) => {
    if (!selected || selected.track !== 'screen_gap') {
      setToast('请先在时间轴选中一个「录屏」缺口片段。');
      return;
    }
    const res = backfillScreenGap(state, selected.id, rec.id);
    if (!res.ok) {
      setToast(res.error);
      return;
    }
    setState(res.state);
    const updatedGap = res.state.clips.find((c) => c.id === selected.id);
    const cov = updatedGap ? evaluateScreenGapCoverage(updatedGap, res.state.screenRecordings ?? []) : null;
    if (cov?.status === 'short') {
      setToast(`已回填，但录屏短于缺口（${cov.coveredSeconds.toFixed(1)}s / ${updatedGap!.duration.toFixed(1)}s），剩余保持缺口。`);
    } else if (cov?.status === 'full' && cov.isTrimmed) {
      setToast(`已回填，录屏超出部分已按缺口时长（${updatedGap!.duration.toFixed(1)}s）裁用。`);
    } else {
      setToast(`已将「${rec.name}」回填到选中缺口。`);
    }
  };
  const ghPreviewSchema = useTemplateSchema(ghPreview?.templateId ?? null);
  const selectedSchema = useTemplateSchema(selected?.githubMotion?.templateId ?? null);

  const openGhPreview = async (id: GithubTemplateId) => {
    setPlaying(false);
    setPresetPreview(null);
    setSourcePreview(null);
    const schema = await fetchTemplateSchema(id);
    setGhPreview({ templateId: id, styleId: templateLibraryStyle(id, ghStyle), exportMode: 'mp4', variables: defaultVariables(schema) });
  };
  const changeGhStyle = (s: GithubStyleId) => {
    setGhStyle(s);
    setGhPreview((g) => g && supportsTemplateStyle(g.templateId) ? { ...g, styleId: s } : g);
  };
  const insertGithub = async (id: GithubTemplateId, form?: GhFormValue) => {
    const epoch = projectEpochRef.current;
    const schema = await fetchTemplateSchema(id);
    if (epoch !== projectEpochRef.current) return;
    const data = makeGithubMotion(id, form?.styleId ?? templateLibraryStyle(id, ghStyle), form?.exportMode ?? 'mp4', form?.variables ?? defaultVariables(schema));
    const newId = uid('gh');
    commitTimelineGesture((current) => insertGithubPreset(current, data, playhead, newId));
    setSelectedId(newId);
    setGhPreview(null);
    setSourcePreview(null);
    setToast('已插入动效模板到当前游标位置，可在右侧编辑参数。');
  };
  const patchGhPreview = (patch: { styleId?: GithubStyleId; exportMode?: GhFormValue['exportMode']; variables?: GhFormValue['variables']; removeVariables?: string[] }) =>
    setGhPreview((g) => {
      if (!g) return g;
      const vars = { ...g.variables, ...(patch.variables ?? {}) };
      for (const k of patch.removeVariables ?? []) delete vars[k];
      return { ...g, styleId: patch.styleId ?? g.styleId, exportMode: patch.exportMode ?? g.exportMode, variables: vars };
    });

  const cameraAsset = state.assets.find((a) => a.role === 'camera' && a.relinkStatus === 'ready' && Boolean(a.objectUrl)) ?? null;

  let githubPanel: React.ReactNode = null;
  if (ghPreview) {
    githubPanel = (
      <GithubPanel
        title="模板参数 · 预览编辑"
        value={ghPreview}
        schema={ghPreviewSchema}
        cameraAsset={cameraAsset}
        screenRecordings={state.screenRecordings}
        onChange={patchGhPreview}
        onInsert={() => insertGithub(ghPreview.templateId, ghPreview)}
      />
    );
  } else if (selected?.githubMotion) {
    const g = selected.githubMotion;
    const epoch = projectEpochRef.current;
    githubPanel = (
      <GithubPanel
        title={`模板参数 · ${g.templateName}`}
        value={{ templateId: g.templateId, styleId: g.styleId, exportMode: g.exportMode, variables: g.variables }}
        schema={selectedSchema}
        cameraAsset={cameraAsset}
        screenRecordings={state.screenRecordings}
        onChange={(patch) => {
          if (epoch !== projectEpochRef.current) return;
          commitTimelineGesture((current) => updateGithubMotion(current, selected.id, patch));
        }}
      />
    );
  }

  const onApply = () => { setState(applyPlan); setToast('方案已应用到时间轴，可撤销。'); };
  const canUndoAdjustment = Boolean(lastAdjustment && lastAdjustment.after === state.clips &&
    (!lastAdjustment.afterRecordings || lastAdjustment.afterRecordings === state.screenRecordings) &&
    (!lastAdjustment.afterAssets || lastAdjustment.afterAssets === state.assets));
  const onUndo = () => {
    if (lastAdjustment && canUndoAdjustment) {
      setState(current=>current.clips===lastAdjustment.after &&
        (!lastAdjustment.afterRecordings || current.screenRecordings===lastAdjustment.afterRecordings) &&
        (!lastAdjustment.afterAssets || current.assets===lastAdjustment.afterAssets)
        ? {...current,clips:lastAdjustment.before,
          ...(lastAdjustment.wholeFilmUndo ? { wholeFilmPlan: lastAdjustment.wholeFilmUndo.plan } : {}),
          ...(lastAdjustment.afterAssets ? {assets:lastAdjustment.beforeAssets ?? []} : {}),
          ...(lastAdjustment.afterRecordings ? {screenRecordings:lastAdjustment.beforeRecordings} : {})} : current);
      const history = lastAdjustment.earlier ?? [];
      const previous = history.at(-1);
      setLastAdjustment(previous ? { ...previous, earlier: history.slice(0, -1) } : null);
      setSelectedIds((ids) => ids.filter((id) => lastAdjustment.before.some((clip) => clip.id === id)));
      setToast('已撤销上一步。');
    } else {
      setState(undoApply);
      setSelectedId(null);
      setToast('已撤销本轮应用。');
    }
  };

  const canUndoTimeline = canUndoAdjustment || (state.plan?.status === 'applied' && state.preApplyClips !== null);
  const timelineClipboard = useRef<{ projectEpoch: number; clips: TimelineClip[] } | null>(null);
  const editShortcuts = useRef<{ id: string | null; canUndo: boolean; undo: () => void; split: (id: string) => void; copy: () => boolean; paste: () => boolean }>({
    id: null, canUndo: false, undo: () => undefined, split: () => undefined, copy: () => false, paste: () => false,
  });
  useEffect(() => {
    const handleEditShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.shiftKey || event.altKey ||
          (!event.ctrlKey && !event.metaKey) ||
          (event.target instanceof Element && event.target.closest('input:not([type="file"]), select, textarea, [contenteditable], [role="textbox"]')) ||
          document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      const commands = editShortcuts.current;
      const key = event.key.toLowerCase();
      if (key === 'z' && commands.canUndo) {
        event.preventDefault();
        commands.undo();
      } else if (key === 'b') {
        event.preventDefault();
        if (commands.id) commands.split(commands.id);
      } else if (key === 'c' && !window.getSelection()?.toString() && commands.copy()) {
        event.preventDefault();
      } else if (key === 'v' && commands.paste()) {
        event.preventDefault();
      }
    };
    window.addEventListener('keydown', handleEditShortcut);
    return () => window.removeEventListener('keydown', handleEditShortcut);
  }, []);

  const handleRecordGap = (g: TimelineClip) => {
    setSourcePreview(null);
    setScreenPreview(null);
    setSelectedId(g.id);
    seek(g.start + 0.01);
    void startScreenRecording(g);
  };

  const importReferenceVideo = async (file:File) => {
    if(file.size>80*1024*1024 || file.size===0) {setToast('参考视频大小应在 80 MB 以内。');return;}
    const epoch=projectEpochRef.current;
    const extension=file.name.split('.').at(-1)?.toLowerCase() ?? '';
    const types: Record<string,string> = {mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',webm:'video/webm',mkv:'video/x-matroska',ogv:'video/ogg'};
    const mime=types[extension];
    if(!mime){setToast('请选 MP4、MOV、WebM、M4V、MKV 或 OGV 视频。');return;}
    setToast('正在保存本地参考视频…');
    try{
      const id=await cacheProjectMedia(file.type===mime?file:new File([file],file.name,{type:mime,lastModified:file.lastModified}));
      if(epoch!==projectEpochRef.current)return;
      setState(s=>({...s,referenceUrl:'',referenceMedia:{id,name:file.name}}));
      setToast('参考视频已就绪。');
    }catch(error){
      if(epoch===projectEpochRef.current)setToast(error instanceof Error?error.message:'参考视频保存失败。');
    }
  };

  const importReferenceImage = async (file: File) => {
    const epoch=projectEpochRef.current;
    try {
      const image=await uploadImageFile(file);
      if(epoch!==projectEpochRef.current)return;
      setState(current=>({...current,referenceImage:{id:image.id,name:file.name}}));
      setToast('参考图片已就绪。');
    } catch(error) {
      if(epoch===projectEpochRef.current)setToast(error instanceof Error ? error.message : '参考图片保存失败。');
    }
  };

  const heygenChatBatch = useHeygenChatBatch(state,stateRef,setState,setToast);
  useEffect(()=>{
    const current=stateRef.current;
    const signature=heygenDraftSignature(current,aspectRatio,cameraTranscript,voiceoverTranscript);
    const recovered=reconcileHeygenDraft(current,signature);
    if(recovered!==current.heygenBatch)setState(previous=>{
      const next=reconcileHeygenDraft(previous,heygenDraftSignature(previous,aspectRatio,cameraTranscript,voiceoverTranscript));
      return next===previous.heygenBatch?previous:{...previous,heygenBatch:next};
    });
  },[state,aspectRatio,cameraTranscript,voiceoverTranscript]);

  const replyToAction = (raw: string, receipt: string, next = stateRef.current) => {
    const current = stateRef.current;
    const changes = {...next,messages:[...current.messages,
      {id:uid('m'),role:'user' as const,text:raw},
      {id:uid('m'),role:'agent' as const,text:receipt},
    ]};
    stateRef.current = changes;
    setState(changes);
    return true;
  };

  const commitTimelineGesture = (update: (current: ProjectState) => ProjectState, split?: { leftId: string; rightId: string }) => {
    const before = stateRef.current;
    const next = update(before);
    const after = next === before ? before : reconcileSpeechAnchors(before, next, split);
    if (before === after) return;
    setLastAdjustment((prior) => ({
      before: before.clips, after: after.clips,
      ...(before.screenRecordings !== after.screenRecordings
        ? { beforeRecordings: before.screenRecordings ?? [], afterRecordings: after.screenRecordings } : {}),
      earlier: prior?.after === before.clips
        ? [...(prior.earlier ?? []), { ...prior, earlier: undefined }].slice(-29)
        : undefined,
    }));
    stateRef.current = after;
    setState(after);
    return { before, after };
  };

  const insertWorkbenchTitle = async (style: TitleStyle, duration: number) => {
    const id = uid('title');
    const at = playhead;
    const baseline = stateRef.current;
    const epoch = projectEpochRef.current;
    setPlaying(false);
    setSourcePreview(null);
    setScreenPreview(null);
    if (isSubjectTitle(style.id)) {
      const camera = activeClip(baseline.clips, 'camera', at);
      const asset = camera && resolveCameraAsset(baseline.assets, camera);
      if (!camera || camera.mediaFrame === 'circle' || !asset?.localMediaId) {
        setToast('请将游标移到已导入的全屏出镜片段上，再插入人物遮挡标题。');
        return;
      }
      duration = Math.min(duration, camera.start + camera.duration - at);
      if (duration < .35) { setToast('这段出镜剩余时间太短，请把游标稍微往前移。'); return; }
      const start = Math.max(0, mediaTimeAt(camera, at) - .2);
      const end = Math.min(asset.duration || Infinity, mediaTimeAt(camera, at + duration) + .25);
      const query = new URLSearchParams({ start: String(start), duration: String(end - start) });
      setPreparingTitle(true);
      setToast('正在为标题生成人物遮罩…');
      try {
        const response = await fetch('/api/card-matte/project/' + encodeURIComponent(asset.localMediaId) + '?' + query,
          { method: 'POST', signal: AbortSignal.timeout(185000) });
        const result = await response.json() as { url?: string; error?: string };
        const matteId = /^\/api\/recordings\/(rec_[a-zA-Z0-9_-]+)$/.exec(result.url ?? '')?.[1];
        if (!response.ok || !matteId) throw new Error(result.error || '人物遮罩生成失败。');
        if (projectEpochRef.current !== epoch || !stateRef.current.clips.includes(camera)) {
          setToast('出镜片段已变动，请在新位置重新插入标题。');
          return;
        }
        style = { ...style, subject: { assetId: asset.id, matteId, start, duration: end - start } };
      } catch (error) {
        setToast(error instanceof Error ? error.message : '人物遮罩生成失败。');
        return;
      } finally { setPreparingTitle(false); }
    }
    commitTimelineGesture(current => insertTitleClip(current, id, style, at, duration));
    setSelectedId(id);
    setToast('标题已插入到游标位置。');
  };

  useTimelineSync(() => stateRef.current, batch => {
    const result = commitTimelineGesture(current => applyTimelineBatch(current, batch));
    const round = result && captureRound(result.before.clips, result.after.clips);
    if (round?.changes.length) setTimelineRound(round);
    setToast('后台编辑已同步到时间轴。');
  }, () => !transitionRef.current);

  const undoTimelineRound = () => {
    if (!timelineRound || transitionRef.current) return;
    const result = commitTimelineGesture(current => {
      const clips = restoreRound(current.clips, timelineRound);
      return clips ? { ...current, clips } : current;
    });
    if (!result) {
      setToast('本轮片段已有后续修改，无法整轮撤回。');
      return;
    }
    setSelectedIds(ids => ids.filter(id => result.after.clips.some(clip => clip.id === id)));
    setToast('已撤回本轮后台剪辑。');
  };

  const splitAtPlayhead = (id: string) => {
    const rightId = uid('split');
    commitTimelineGesture(current => splitTimelineClip(current, id, playhead, rightId), { leftId: id, rightId });
  };
  const addClipCopies = (sources: readonly TimelineClip[], positions: TimelinePositions) => {
    let ids: string[] = [];
    commitTimelineGesture(current => {
      const next = duplicateTimelineClips(current, sources, positions);
      ids = next.clips.slice(current.clips.length).map(clip => clip.id);
      return next;
    });
    if (ids.length) setSelectedIds(ids);
    return ids.length > 0;
  };
  editShortcuts.current = {
    id: selected && selectedIds.length === 1 && canSplitTimelineClip(selected, playhead) ? selected.id : null,
    canUndo: canUndoTimeline,
    undo: onUndo,
    split: splitAtPlayhead,
    copy: () => {
      const clips = stateRef.current.clips.filter(clip => selectedIds.includes(clip.id));
      if (!clips.length) return false;
      timelineClipboard.current = { projectEpoch: projectEpochRef.current, clips: structuredClone(clips) };
      setToast(`已复制 ${clips.length} 个片段，按 Ctrl+V 粘贴到播放头。`);
      return true;
    },
    paste: () => {
      const clipboard = timelineClipboard.current;
      return Boolean(clipboard && clipboard.projectEpoch === projectEpochRef.current &&
        addClipCopies(clipboard.clips, pasteTimelinePositions(clipboard.clips, stateRef.current.clips, playhead)));
    },
  };

  const removeFromProject = (raw: string, recordings: boolean) => {
    const previous = stateRef.current;
    const detached = recordings ? detachProjectRecordings(previous) : null;
    const next = detached ? detached.state : removeSelectedClips(previous,selectedIds);
    const count = detached ? detached.removed : previous.clips.length-next.clips.length;
    const undo = count ? '\n\n可以在时间轴上点「撤销本轮应用」恢复。' : '';
    const receipt = detached
      ? count
        ? '已从当前项目移除 '+count+' 段录屏素材，'+detached.detached+' 处已回填录屏恢复为待补位置。原始文件仍在本机。'+
          (detached.kept?'画中画仍在使用的 '+detached.kept+' 段已保留。':'')+undo
        : (detached.kept ? '现有录屏仍被画中画使用，已保留。' : '当前项目没有可移除的录屏素材。')
      : count ? '已从时间轴删除 '+count+' 个选中片段。'+undo : '请在时间轴先选中要删除的片段。';
    if (count) {
      setLastAdjustment({before:previous.clips,after:next.clips,beforeRecordings:previous.screenRecordings,afterRecordings:next.screenRecordings});
      setSelectedId(null);
    }
    return replyToAction(raw,receipt,next);
  };

  const runPreparedRecordings = async (raw: string) => {
    if (abortControllerRef.current) return;
    const current = stateRef.current;
    const gaps = current.clips.filter(clip=>clip.track==='screen_gap' && !clip.screenRecordingId);
    const ready = gaps.filter(clip=>/^https:\/\//i.test(clip.gapInfo?.webUrl ?? '') && clip.gapInfo?.webSteps?.length);
    if (!ready.length) return replyToAction(raw,gaps.length ?
      '当前还有 '+gaps.length+' 个录屏缺口，但没有录屏任务同时具备可访问的 HTTPS 网址和操作步骤。请在现有方案中补齐资料，或对着对应缺口手动录屏。' :
      '当前没有待录制的录屏缺口。');
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const epoch = ++requestEpochRef.current;
    const project = projectEpochRef.current;
    setIsAnalyzing(true);
    setAnalysisError(null);
    const done: string[] = [];
    const errors: string[] = [];
    try {
      for (const target of ready.slice(0,10)) {
        if (controller.signal.aborted || project !== projectEpochRef.current) return;
        setToast('正在录屏 · '+target.label);
        try {
          const recording = await recordAgentPage({url:target.gapInfo!.webUrl!,steps:target.gapInfo!.webSteps!,
            durationSec:Math.max(1,Math.min(60,target.duration)),aspectRatio},controller.signal);
          if (controller.signal.aborted || project !== projectEpochRef.current) return;
          const next = placeAgentRecording(stateRef.current,target,recording);
          stateRef.current = next;
          setState(next);
          done.push(fmtTime(target.start)+' '+target.label.replace(/^缺录屏\s*·\s*/,''));
        } catch (error) {
          if (controller.signal.aborted || project !== projectEpochRef.current) return;
          errors.push(target.label+'：'+(error instanceof Error ? error.message : '录制失败'));
        }
      }
      const remaining = stateRef.current.clips.filter(clip=>clip.track==='screen_gap'&&!clip.screenRecordingId).length;
      return replyToAction(raw,'已录制并回填 '+done.length+' 段，仍待补 '+remaining+' 段。'+
        (done.length ? '\n\n'+done.map(line=>'- '+line).join('\n') : '')+
        (errors.length ? '\n\n未成功：\n'+errors.map(line=>'- '+line).join('\n') : ''));
    } finally {
      if (epoch === requestEpochRef.current) {
        abortControllerRef.current = null;
        setIsAnalyzing(false);
      }
    }
  };

  const adjustCurrentTimeline = async (raw: string, reference?: {url?:string;id?:string}, wholeFilm = false) => {
    if (isAnalyzing || abortControllerRef.current) return;
    if (!gptConfigured) {
      setAnalysisError('请先连接本机剪辑 Agent，再开始剪辑。');
      return;
    }
    const baseline = stateRef.current;
    if (!baseline.clips.length) { setAnalysisError('请先导入素材或提供口播稿。'); return; }
    const epoch = ++requestEpochRef.current;
    const projEpoch = projectEpochRef.current;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsAnalyzing(true);
    setAnalysisError(null);
    setReferenceProgress(wholeFilm ? '正在对齐口播、录屏和字幕…' : reference ? '正在核对已有参考分析…' : '');
    const usedIds=new Set(baseline.clips.map(clip=>clip.assetId).filter(Boolean));
    const sources=reference ? baseline.assets.filter(asset=>usedIds.has(asset.id)).slice(0,8) : [];
    const context = priorEditingRequests(baseline.messages, raw) +
      (reference ? '\n素材源时间的口播转写（按素材 ID 与时间轴对应）：\n'+sources
        .map(asset=>asset.id+' '+asset.name+'：'+(asset.sourceTranscript ?? '').slice(0,455)).join('\n') : '');
    const goal = raw.replace(CUT_COMMAND,'').replace(/^[\s，。！!：:；;]+/,'').trim();
    const request = (goal || baseline.agentRequirements || (wholeFilm
      ? '按已上传素材剪完整条视频。以实际口播为准对齐字幕和录屏，按段落给出主画面和必要动效，保留录屏及手调切点。'
      : '按已经补齐的素材局部优化当前剪辑。保留已回填录屏和手工调整，重点看切点及遮挡。')).slice(0,3900);
    try {
      const alignment = wholeFilm ? alignTimelineDeterministically(baseline, baseline.clips, true) : null;
      if(reference) {
        const query=new URLSearchParams(reference.url?{url:reference.url}:{id:reference.id??''});
        let label='正在结合参考片剪辑…';
        try {
          const status=await fetch('/api/analysis/reference-status?'+query.toString(),{
            signal:AbortSignal.any([controller.signal,AbortSignal.timeout(2200)]),
          });
          if(status.ok) {
            const state=await status.json() as {cached?:unknown};
            if(state.cached===true)label='正在沿用已看完的参考，修改时间轴…';
            if(state.cached===false)label='暂未找到已保存的分析，正在逐段读取参考片…';
          }
        } catch { /* A status lookup is optional; the edit can still run. */ }
        controller.signal.throwIfAborted();
        if(epoch===requestEpochRef.current)setReferenceProgress(label);
      }
      if (alignment && !reference) setReferenceProgress('已分析素材与字幕，正在按段落编排整片…');
      const response = await fetch(alignment ? '/api/analysis/whole-film' : '/api/analysis/adjust-current', {
        method:'POST', headers:{'Content-Type':'application/json'}, signal:controller.signal,
        body:JSON.stringify({model:gptModel,request,aspectRatio,context,
          timeline: alignment ? timelineForWholeFilm(baseline, alignment.clips, alignment) : timelineForAdjustment(baseline,selectedId,playhead),
          ...(!alignment && baseline.wholeFilmPlan ? { wholeFilmContext: formatWholeFilmContextForLocalEdit(baseline.wholeFilmPlan) } : {}),
          ...(reference ? {referenceUrl:reference.url,referenceMediaId:reference.id,
            sources:sources.filter(asset=>asset.role==='camera'&&asset.localMediaId).map(asset=>({id:asset.id,mediaId:asset.localMediaId}))} : {}),
        }),
      });
      const result=await response.json().catch(()=>null) as {error?:string;operations?:unknown[];themes?:unknown[];reference?:{
        frameCount:number;duration:number;sections?:number;reused?:boolean;notes:{start:number;end:number;style:string}[];
      }} | null;
      if (!response.ok || !result) throw new Error(result?.error || '未收到可用的剪辑结果。');
      if (epoch !== requestEpochRef.current || projEpoch !== projectEpochRef.current) return;
      const current = stateRef.current;
      const unchanged = current.clips === baseline.clips && current.aspectRatio === baseline.aspectRatio;
      if (reference && !result.reference) throw new Error('参考视频未完成逐秒分析，本轮未改动。');
      if (alignment) {
        const sameProject = (live: ProjectState) => live.clips === baseline.clips && live.assets === baseline.assets &&
          live.screenRecordings === baseline.screenRecordings && live.aspectRatio === baseline.aspectRatio;
        if (!sameProject(current)) return replyToAction(raw, '等待期间工程已修改，本轮整片方案未写入，请再说一次开始剪辑。');
        if (!Array.isArray(result.themes) || !Array.isArray(result.operations)) throw new Error('未收到完整的整片剪辑方案。');
        const edit = validateAndApplyWholeFilmPlan(baseline, alignment, result, {
          defaultStyle: ghStyle, request, modelLabel: gptModel,
          ...(result.reference ? { referenceSummary: { ...result.reference, sections: result.reference.sections ?? 1, reused: result.reference.reused === true } } : {}),
        });
        if (edit.changed) setLastAdjustment({ before: baseline.clips, after: edit.clips, wholeFilmUndo: { plan: baseline.wholeFilmPlan } });
        setState(live => {
          if (!sameProject(live)) return live;
          return { ...live, clips: edit.clips, wholeFilmPlan: edit.wholeFilmPlan,
            ...(edit.changed ? { preApplyClips: null } : {}),
            ...(reference?.url ? { referenceUrl: reference.url, referenceMedia: undefined } : {}),
            messages: [...live.messages, { id: uid('m'), role: 'user', text: raw }, { id: uid('m'), role: 'agent', text: edit.receiptText }] };
        });
        return true;
      }
      const adjustment = unchanged ? applyTimelineAdjustments(current,result,ghStyle,request,Boolean(reference)) : null;
      const referenceReceipt = result.reference ? '\n\n'+(result.reference.reused?'沿用已完成的逐秒参考分析，共 ':'逐秒读取参考画面，共 ')+result.reference.frameCount+' 个时间点'+
        ((result.reference.sections??1)>1?'，自动分 '+result.reference.sections+' 段读取':'')+'：\n'+
        result.reference.notes.map(note=>'- '+fmtTime(note.start)+'–'+fmtTime(note.end)+' '+note.style).join('\n') : '';
      const userId = uid('m');
      const replyId = uid('m');
      const stale = '本轮剪辑没有应用。等待期间时间轴已被调整，请再发一次剪辑要求。';
      const receipt = adjustment?.receipts.length
        ? '已剪辑当前时间轴，改了 ' + adjustment.receipts.length + ' 处。\n\n' + adjustment.receipts.map(line=>'- '+line).join('\n') +
          (adjustment.skipped ? '\n\n另有 '+adjustment.skipped+' 项因片段受保护或不适用，已保留原样。' : '')
        : '本轮没有应用改动。' + (adjustment?.skipped ? '建议与现有片段冲突，或对应片段受保护，已保留当前时间轴。' : '现有时间轴已保留。');
      const captionReceipt = adjustment?.unresolvedCaptions ? '\n\n另有 '+adjustment.unresolvedCaptions+
        ' 条自动字幕缺少可靠的时间对应或存在重叠，保留原时间。' : '';
      if (adjustment?.receipts.length) setLastAdjustment({before:baseline.clips,after:adjustment.clips});
      setState(live=>{
        const canApply = adjustment && live.clips===baseline.clips && live.aspectRatio===baseline.aspectRatio;
        return { ...live, ...(canApply && adjustment.receipts.length ? {clips:adjustment.clips,preApplyClips:null} : {}),
          ...(canApply && reference?.url ? {referenceUrl:reference.url,referenceMedia:undefined} : {}),
          messages:[...live.messages,{id:userId,role:'user',text:raw},{id:replyId,role:'agent',text:canApply?receipt+captionReceipt+referenceReceipt:stale}] };
      });
      return true;
    } catch(err) {
      if (!controller.signal.aborted && epoch === requestEpochRef.current && projEpoch === projectEpochRef.current) {
        setAnalysisError(err instanceof Error ? err.message : '剪辑失败，已保留当前时间轴。');
      }
    } finally {
      if (epoch === requestEpochRef.current) {
        abortControllerRef.current = null;
        setIsAnalyzing(false);
        setReferenceProgress('');
      }
    }
  };

  const executeNaturalAction = async (action: Exclude<NaturalAction, {kind:'edit'}>, raw: string, baseline: ProjectState, signal: AbortSignal) => {
    if (action.kind === 'remove') {
      const {state:next,receipt} = removeNaturalTarget(baseline,action.targetId);
      const changed = next !== baseline;
      if (changed) {
        setLastAdjustment({
          before:baseline.clips,after:next.clips,
          ...(baseline.assets!==next.assets ? {beforeAssets:baseline.assets,afterAssets:next.assets} : {}),
          ...(baseline.screenRecordings!==next.screenRecordings ? {beforeRecordings:baseline.screenRecordings,afterRecordings:next.screenRecordings} : {}),
        });
        setSelectedId(null);
      }
      return replyToAction(raw,receipt+(changed?' 可以撤销。':''),next);
    }
    const target = baseline.clips.find(clip=>clip.id===action.targetId && clip.track==='screen_gap' && !clip.screenRecordingId);
    if (action.targetId && !target) return replyToAction(raw,'找不到这处待补录屏。请告诉我要放在哪一段。');
    const configuredUrl = target?.gapInfo?.webUrl;
    const url = action.url || configuredUrl;
    const recentUserText = [raw,...baseline.messages.filter(item=>item.role==='user').slice(-4).map(item=>item.text)].join('\n');
    if (!url || (url!==configuredUrl && !allowedRecordingAddress(recentUserText,url)))
      return replyToAction(raw,'把要录制的公开网页链接发给我，我就可以录制。');
    const steps = action.steps.length ? action.steps : url===configuredUrl && target?.gapInfo?.webSteps?.length
      ? target.gapInfo.webSteps : [{action:'wait' as const,ms:300}];
    const durationSec = Math.max(1,Math.min(60,action.duration || target?.duration || 5));
    const project = projectEpochRef.current;
    setToast('正在录制网页…');
    try {
      const recording = await recordAgentPage({url,steps,durationSec,aspectRatio},signal);
      if (signal.aborted || project !== projectEpochRef.current) return;
      const live = stateRef.current;
      const next = target ? placeAgentRecording(live,target,recording) :
        upsertScreenRecording(live,{...recording,name:new URL(url).hostname+' · Agent 录屏'});
      setLastAdjustment({before:live.clips,after:next.clips,beforeRecordings:live.screenRecordings,afterRecordings:next.screenRecordings});
      return replyToAction(raw,target ? '已录制网页，并回填到 '+fmtTime(target.start)+' 的「'+target.label+'」。' :
        '已录制网页，视频已放入左侧录屏素材。',next);
    } catch (error) {
      if (!signal.aborted && project === projectEpochRef.current)
        return replyToAction(raw,'这次没能回填录屏。'+(error instanceof Error?' '+error.message:''));
    }
  };

  function referenceForEdit(raw:string, current:ProjectState) {
    const linked = parseAgentMessage(raw,true,false).referenceUrl;
    if (linked) return {url:linked};
    if (/(?:不用|不按|不参考|不要用|取消).{0,8}参考(?:片|视频|风格)|(?:这次|本轮|先)不参考/.test(raw)) return;
    if (current.referenceUrl) return {url:current.referenceUrl};
    if (current.referenceMedia?.id) return {id:current.referenceMedia.id};
  }

  const onAnalyzeGpt = async (promptText: string, chatOnly = false): Promise<boolean | void> => {
    if (isAnalyzing) return;
    const rawMessage=promptText.trim() || (chatOnly && (state.referenceImage || state.referenceMedia) ? '请看我上传的附件，简单说说有哪些画面、可以怎样用在剪辑里。' : '');
    if (chatOnly && (REMOVE_ALL_RECORDINGS.test(rawMessage) || REMOVE_ALL_RECORDINGS_ALT.test(rawMessage))) return removeFromProject(rawMessage,true);
    if (chatOnly && REMOVE_SELECTED.test(rawMessage)) return removeFromProject(rawMessage,false);
    if (chatOnly && RUN_RECORDINGS.test(rawMessage)) return runPreparedRecordings(rawMessage);
    if (chatOnly && OPEN_AVATAR.test(rawMessage)) {
      const current = stateRef.current;
      if (current.heygenBatch?.status === 'ready') return replyToAction(rawMessage,'数字人生成清单已准备好，请核对文稿、形象和音色，再发送「确认生成」。');
      if (current.heygenBatch?.status === 'running') return replyToAction(rawMessage,'这批数字人已经在生成，完成后会自动回填。');
      if (current.clips.some(clip=>(clip.track==='camera'||clip.track==='voiceover')&&!clip.assetId&&clip.speechText?.trim())) {
        setAgentMediaOpen(true);
        return replyToAction(rawMessage,'已打开数字人任务。选好形象和音色后，可以按缺少的出镜片段生成并回填。');
      }
      return replyToAction(rawMessage,'请发要生成的口播稿，并说清楚哪段需要数字人。我会先准备清单，等你核对、确认后再提交。');
    }
    const editProject = stateRef.current;
    const filmReference = referenceForEdit(rawMessage, editProject);
    if ((!chatOnly || rawMessage) && canRunWholeFilmTimeline(editProject) && isWholeFilmEditRequest(rawMessage, Boolean(filmReference))) {
      if (timelineImporting) { setAnalysisError('素材正在读取，完成后就可以开始剪辑。'); return; }
      return adjustCurrentTimeline(rawMessage || '开始剪辑', filmReference, true);
    }
    if ((chatOnly && (CUT_COMMAND.test(rawMessage) || /^(?:那(?:你|就)?[，, ]*)?(?:你|请|帮我)?(?:接着|继续)(?:剪辑|剪|把这条剪完)(?:吧|啊|呀)?[。！! ]*$/.test(rawMessage))) || !chatOnly) {
      const current=stateRef.current;
      const reference=referenceForEdit(rawMessage,current);
      if (current.clips.length && reference) return adjustCurrentTimeline(rawMessage || '按参考视频剪辑，套用模板并补充动效',reference);
      if (hasArrangedTimeline(current) || /开始精剪/.test(rawMessage)) return adjustCurrentTimeline(rawMessage || '开始剪辑');
      if (chatOnly) return onAnalyzeGpt(rawMessage.replace(CUT_COMMAND,'').replace(/^[\s，。！!：:；;]+/,'').trim(),false);
    }
    const confirming = chatOnly && isHeygenBatchConfirmation(rawMessage);
    const latestState=stateRef.current;
    const signature=heygenDraftSignature(latestState,aspectRatio,cameraTranscript,voiceoverTranscript);
    const pending=reconcileHeygenDraft(latestState,signature,rawMessage);
    const refreshRequested=chatOnly && asksToRefreshHeygen(rawMessage);
    const manualRequested=chatOnly && wantsManualHeygen(rawMessage);
    if(manualRequested && pending?.status==='cancelled' && latestState.heygenBatch?.status!=='cancelled'){
      setState(current=>({...current,heygenBatch:pending,messages:[...current.messages,
        {id:uid('m'),role:'user',text:rawMessage},
        {id:uid('m'),role:'agent',text:'已撤下旧生成清单。你可以自行生成，再把素材发到工作台。'},
      ]}));
      return true;
    }
    if(pending!==latestState.heygenBatch)setState(current=>current.heygenBatch?.id===pending?.id?{...current,heygenBatch:pending}:current);
    if(confirming && pending){
      if(pending.status==='stale'||pending.status==='cancelled'){
        const reply=pending.status==='stale'
          ? '这份清单已过期。请先按最新版更新清单，核对后再确认。'
          : '旧生成清单已撤下。需要委托生成时，请先让我重新准备清单。';
        setState(current=>({...current,messages:[...current.messages,{id:uid('m'),role:'user',text:rawMessage},{id:uid('m'),role:'agent',text:reply}]}));
        return true;
      }
      return heygenChatBatch.confirm(rawMessage,aspectRatio);
    }
    const historyScript = !chatOnly && !rawMessage && !cameraTranscript.trim() && !voiceoverTranscript.trim()
      ? [...state.messages].reverse().find(entry => entry.role === 'user' && entry.text.length >= 40 && !/[？?]$/.test(entry.text.trim()) && Boolean(parseAgentMessage(entry.text, false).script))?.text
      : undefined;
    const message=parseAgentMessage(rawMessage || historyScript || '',Boolean(cameraTranscript.trim()||voiceoverTranscript.trim()),!chatOnly);
    const cameraAvailable=state.assets.some(a=>a.role==='camera'&&a.sourceKind!=='avatar'&&a.relinkStatus==='ready');
    const voiceoverAvailable=state.assets.some(a=>a.role==='voiceover'&&a.sourceKind!=='microphone'&&a.relinkStatus==='ready');
    const useCamera=cameraAvailable&&!voiceoverAvailable;
    const spokenCamera=message.camera || (useCamera ? message.script : undefined);
    const spokenVoiceover=message.voiceover || (!useCamera ? message.script : undefined);
    const effectiveCamera=spokenCamera??cameraTranscript;
    const effectiveVoiceover=spokenVoiceover??voiceoverTranscript;
    const timelineSources=state.assets.filter(asset=>asset.sourceKind==='timeline-import' && asset.relinkStatus==='ready');
    const plannedAssets=timelineSources.length ? state.assets.filter(asset=>asset.relinkStatus==='ready' && asset.sourceKind!=='microphone' && asset.sourceKind!=='avatar') : state.assets;
    const sourceSpeech=timelineSources.flatMap(asset=>asset.sourceTranscript ? [asset.sourceTranscript] : []).join('\n');
    const hasSpeech=Boolean(effectiveCamera.trim()||effectiveVoiceover.trim()||sourceSpeech);
    if (!chatOnly && timelineImporting) { setAnalysisError('素材正在读取，完成后就可以开始剪辑。'); return; }
    const transcribing=transcriptionState.camera.status==='loading'||transcriptionState.voiceover.status==='loading';
    if (chatOnly ? !rawMessage : !hasSpeech || (transcribing && !spokenCamera && !spokenVoiceover)) {
      if (!chatOnly) setAnalysisError(transcribing ? '素材正在转写，完成后即可分析。' : '请提供口播稿或导入可转写的音视频，再生成时间轴方案。');
      return;
    }
    if (!gptConfigured) {
      setAnalysisError(gptConfigured === null ? '正在连接本机剪辑 Agent，请稍候。' : '暂时无法连接本机 Codex 或反重力，请检查登录状态后刷新。');
      return;
    }

    const epoch = ++requestEpochRef.current;
    const projEpoch = projectEpochRef.current;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsAnalyzing(true);
    setAnalysisError(null);
    const modeLabel = analysisMode === 'skill' ? '口播 Skill 分析' : '标准分析';
    const typedReference=message.referenceUrl || state.referenceUrl?.trim() || '';
    const referenceMediaId=typedReference ? undefined : state.referenceMedia?.id;
    const referenceImageId=state.referenceImage?.id;
    const useReference=Boolean(typedReference || referenceMediaId);
    const userPrompt = message.requirements || state.agentRequirements || `按「${modeLabel}」分析文稿并生成剪辑方案`;

    const recentRequests = chatOnly ? '' : state.messages
      .filter(entry => entry.role === 'user' && entry.text !== rawMessage && entry.text !== historyScript)
      .slice(-5).map(entry => entry.text.trim().slice(0, 250)).join('\n');
    const baseAnalysisPrompt = recentRequests
      ? userPrompt.slice(0, 600) + '\n最近对话中用户说过的话（仅提取与本次剪辑有关的要求）：\n' + recentRequests
      : userPrompt;
    const protectedVoice = timelineSources.length ? state.clips.filter(clip =>
      (clip.track === 'camera' || clip.track === 'voiceover') && !isReplaceableAiClip(clip, state.plan)) : [];
    const reservedTimes = protectedVoice.slice(0, 20).map(clip =>
      clip.start.toFixed(2) + '–' + (clip.start + clip.duration).toFixed(2) + ' 秒').join('、');
    const analysisPrompt = reservedTimes
      ? '以下时段已有用户放入的主讲片段，请保留其原位置和时长，可以在对应时段添加字幕和动效：' + reservedTimes + '。\n' + baseAnalysisPrompt
      : baseAnalysisPrompt;

    try {
      if (chatOnly) {
        const messages = state.messages
          .filter(entry => !entry.text.startsWith('【本地演示】') && entry.text.trim())
          .map(entry => ({ role: entry.role === 'agent' ? 'assistant' as const : 'user' as const, content: entry.text.slice(0, 8000) }));
        messages.push({ role: 'user', content: rawMessage });
        const transcript = [cameraTranscript,voiceoverTranscript,...timelineSources.map(asset=>asset.sourceTranscript ? asset.name+'：\n'+asset.sourceTranscript : '')].filter(Boolean).join('\n').slice(0,4000);
        const prepareMedia = !manualRequested && pending?.status!=='running' &&
          (refreshRequested || isHeygenBatchRequest(rawMessage) || (confirming && !pending && latestState.messages.slice(-8).some(entry=>entry.role==='user'&&isHeygenBatchRequest(entry.text))));
        const timeline=prepareMedia?latestState.clips.filter(clip=>!clip.assetId&&(clip.track==='camera'||clip.track==='voiceover'))
          .slice(0,12).map(clip=>[clip.track,clip.start,clip.duration,clip.speechText?.slice(0,200)].join(' ')).join('\n'):'';
        const projectContext=readAgentTimeline(latestState,playhead,selectedId,pending);
        const actionCatalog = JSON.stringify(naturalActionCatalog(latestState,selectedIds));
        const reviewReference = !prepareMedia && asksToReviewReference(rawMessage,Boolean(referenceMediaId || typedReference));
        const chat = {messages, model:gptModel, aspectRatio, transcript, referenceMediaId, referenceImageId, prepareMedia, timeline, projectContext,
          naturalActions: !reviewReference, actionCatalog, ...(reviewReference ? {referenceReview:true, referenceReviewUrl:typedReference} : {})};
        const chatWithHistory = fitProjectChat(chat);
        const response = await fetch('/api/agent-chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(chatWithHistory),
          signal: controller.signal,
        });
        const body = await response.json().catch(() => null) as { reply?: string; error?: string; preferenceSaved?: boolean; heygenParts?: unknown; action?:unknown } | null;
        if (!response.ok || !body) throw new Error(body?.error || '剪辑 Agent 未返回对话内容。');
        if (epoch !== requestEpochRef.current || projEpoch !== projectEpochRef.current) return;
        const action = !prepareMedia && !body.preferenceSaved ? readNaturalAction(body.action) : null;
        if (action) {
          const live = stateRef.current;
          if (live.clips!==latestState.clips || live.assets!==latestState.assets || live.screenRecordings!==latestState.screenRecordings)
            return replyToAction(rawMessage,'等待时项目素材或时间轴已经变动，请再说一次要操作的内容。');
          if (action.kind==='edit') {
            abortControllerRef.current = null;
            // Reuse the same execution path as the on-screen editor command.
            const reference=referenceForEdit(rawMessage,live);
            if (canRunWholeFilmTimeline(live) && isWholeFilmEditRequest(rawMessage, Boolean(reference))) {
              return await adjustCurrentTimeline(rawMessage, reference, true);
            }
            return await ((live.clips.length && reference) || hasArrangedTimeline(live)
              ? adjustCurrentTimeline(rawMessage,reference) : onAnalyzeGpt(rawMessage,false));
          }
          return await executeNaturalAction(action,rawMessage,live,controller.signal);
        }
        if (!body.reply) throw new Error('剪辑 Agent 未返回有效的对话内容。');
        if (spokenCamera) setCameraTranscript(spokenCamera);
        if (spokenVoiceover) setVoiceoverTranscript(spokenVoiceover);
        if (body.preferenceSaved) setPreferencesRevision(revision => revision + 1);
        const reply = body.reply;
        const parts=prepareMedia?readHeygenParts(body.heygenParts):[];
        const replyId=uid('m');
        setState(s => ({
          ...s,
          ...(parts.length&&s.heygenBatch?.status!=='running'?{heygenBatch:{id:crypto.randomUUID(),status:'ready' as const,completed:0,parts,preparedReplyId:replyId,sourceSignature:heygenDraftSignature(s,aspectRatio,effectiveCamera,effectiveVoiceover)}}:{}),
          ...(message.referenceUrl ? { referenceUrl: message.referenceUrl, referenceMedia: undefined } : {}),
          ...(message.requirements && /剪辑要求|^要求[：:]/.test(rawMessage) ? { agentRequirements: message.requirements } : {}),
          messages: [...s.messages, { id: uid('m'), role: 'user', text: rawMessage }, { id: replyId, role: 'agent', text: reply }],
        }));
        return true;
      }
      const result = await requestRemoteAnalysis(
        {
          mode: analysisMode,
          model: gptModel,
          prompt: analysisPrompt,
          cameraTranscript:effectiveCamera,
          voiceoverTranscript:effectiveVoiceover,
          assets: useReference ? plannedAssets.filter(a=>a.relinkStatus==='ready') : plannedAssets,
          referenceUrl: typedReference,
          referenceMediaId,
          referenceImageId,
          aspectRatio,
          screenRecordings: state.screenRecordings,
        },
        controller.signal,
      );

      if (epoch !== requestEpochRef.current || projEpoch !== projectEpochRef.current) return;

      const plan = validateAndBuildEditingPlan(result.plan, {
        mode: result.mode,
        prompt: userPrompt,
        motionSourceText: [effectiveCamera,effectiveVoiceover,sourceSpeech,userPrompt].join('\n'),
        assets: useReference ? plannedAssets.filter(a=>a.relinkStatus==='ready') : plannedAssets,
        reference: result.reference,
        aspectRatio,
        screenRecordings: stateRef.current.screenRecordings,
        hasTimestamps: result.hasTimestamps,
        styleId: ghStyle,
      });

      const liveState = stateRef.current;
      const protectedClips = timelineSources.length ? liveState.clips.filter(clip=>!isReplaceableAiClip(clip,liveState.plan)) : [];
      const hasApplicableClip = plan.clips.some(clip => !collidesWithProtected(clip, protectedClips));
      if (!hasApplicableClip) {
        setAnalysisError('分析未生成有效时间轴片段，已保留当前时间轴。');
        setToast('分析未生成有效片段，已保留当前时间轴。');
        return;
      }

      if(spokenCamera)setCameraTranscript(spokenCamera);
      if(spokenVoiceover)setVoiceoverTranscript(spokenVoiceover);
      setState((s) =>
        applyIncomingPlan({...s,
          ...(message.referenceUrl?{referenceUrl:message.referenceUrl,referenceMedia:undefined}:{}),
          ...(message.requirements?{agentRequirements:message.requirements}:{}),
        }, plan, [
          { id: uid('m'), role: 'user', text: rawMessage || userPrompt },
          {
            id: uid('m'),
            role: 'agent',
            text: `【${modelLabel} · ${modeLabel}】${plan.summary}${plan.isRoughCut ? '（粗排 · 时间估算，非逐字同步）' : ''} 已自动应用到时间轴。`,
          },
        ]),
      );
      setToast(`${modelLabel} · ${modeLabel}已自动应用到时间轴。`);
      return true;
    } catch (err) {
      if (epoch !== requestEpochRef.current || projEpoch !== projectEpochRef.current) return;
      if (err instanceof Error && err.name === 'AbortError') return;
      setAnalysisError(err instanceof Error ? err.message : (chatOnly ? '剪辑 Agent 对话失败' : '剪辑 Agent 分析失败'));
    } finally {
      if (epoch === requestEpochRef.current) {
        setIsAnalyzing(false);
        abortControllerRef.current = null;
      }
    }
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">hxtao7剪辑</div>
        <input className="proj-name" placeholder="项目名称" value={state.name} onChange={(e) => setState((s) => ({ ...s, name: e.target.value }))} data-testid="proj-name" />
        <div className="seg-tabs small" role="group" aria-label="画幅比例">
          <button
            type="button"
            className={aspectRatio === '16:9' ? 'on' : ''}
            data-testid="aspect-landscape"
            aria-pressed={aspectRatio === '16:9'}
            onClick={() => setState((s) => ({ ...s, aspectRatio: '16:9' }))}
          >
            横版 16:9
          </button>
          <button
            type="button"
            className={aspectRatio === '9:16' ? 'on' : ''}
            data-testid="aspect-portrait"
            aria-pressed={aspectRatio === '9:16'}
            onClick={() => setState((s) => ({ ...s, aspectRatio: '9:16' }))}
          >
            竖版 9:16
          </button>
        </div>
        <div className="top-actions">
          <button className="tool-btn" onClick={save} data-testid="save"><Save size={15} /> 保存项目</button>
          {autosave !== 'empty' && (
            <span className="tr-state" role="status" data-testid="project-autosave-status">
              {autosave === 'saved' ? '已自动保存' : autosave === 'error' ? '自动保存失败' : '自动保存中…'}
            </span>
          )}
          <button className="tool-btn" onClick={() => openInput.current?.click()} data-testid="open"><FolderOpen size={15} /> 打开项目</button>
          <input ref={openInput} type="file" hidden accept=".json,application/json" data-testid="open-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) open(f); e.target.value = ''; }} />
          <button className="tool-btn" disabled={switchBusy} onClick={newProject} data-testid="new-project"><RotateCcw size={15} /> 新建项目</button>
          <button className="tool-btn" disabled={switchBusy} onClick={() => setHistoryOpen(true)} data-testid="open-project-history">项目历史</button>
          <span className="sep" />
          <button
            className={'tool-btn' + (recordingState.status !== 'idle' ? ' recording-active' : '')}
            disabled={recordingState.status !== 'idle' || microphone.phase !== 'idle'}
            data-testid="btn-screen-record"
            title={selected?.track === 'screen_gap' ? '录制屏幕并直接回填当前选中缺口' : '手选屏幕/窗口/标签页进行录屏'}
            onClick={() => startScreenRecording(selected?.track === 'screen_gap' ? selected : undefined)}
          >
            <Monitor size={15} /> {selected?.track === 'screen_gap' ? '录屏回填' : '录屏'}
          </button>
          <button
            className="tool-btn"
            data-testid="start-microphone"
            disabled={microphone.phase !== 'idle' || recordingState.status !== 'idle'}
            onClick={startMicrophone}
          >
            <Mic size={15} /> 录音
          </button>
          <button className="tool-btn" onClick={openHeygenModal} data-testid="btn-heygen-avatars">
            <UserRound size={15} /> 数字人
          </button>
          <button
            className={'tool-btn' + (exportJob.isRunning ? ' export-active' : '')}
            onClick={() => setExportOpen(true)}
            data-testid="btn-export"
          >
            <Upload size={15} />
            {exportJob.isRunning
              ? `导出中 ${Math.round(exportJob.progress * 100)}%`
              : exportJob.phase === 'completed'
                ? '导出完成'
                : '导出'}
          </button>
        </div>
      </header>

      {microphone.phase !== 'idle' && (
        <div className="recording-banner" data-testid="microphone-bar">
          <span className="rec-dot" />
          <strong>
            {microphone.phase === 'requesting'
              ? '正在等待权限'
              : microphone.phase === 'saving'
                ? '正在保存'
                : '正在录音'}
          </strong>
          <span>{microphone.label}</span>
          {microphone.phase === 'recording' && (
            <button className="mini-btn primary" onClick={microphone.stop} data-testid="stop-microphone">
              <Square size={12} /> 停止并保存
            </button>
          )}
          {(microphone.phase === 'requesting' || microphone.phase === 'recording') && (
            <button className="mini-btn" onClick={microphone.cancel} data-testid="cancel-microphone">
              <X size={12} /> 取消
            </button>
          )}
        </div>
      )}

      {recordingState.status !== 'idle' && (
        <div className="recording-banner" data-testid="recording-bar">
          <span className="rec-dot" />
          <strong>{recordingState.status === 'saving' ? '正在保存录屏到本机…' : '正在录屏'}</strong>
          <span>
            {recordingState.targetLabel ? `目标缺口：${recordingState.targetLabel}` : '普通录屏（完成后存入素材库）'}
          </span>
          <span className="rec-meter">
            {fmtTime(recordingState.elapsedSec).slice(0, 5)} / {fmtTime(MAX_CAPTURE_DURATION_SEC).slice(0, 5)} · {fmtSize(recordingState.bytes)}
          </span>
          {recordingState.status === 'recording' && (
            <button className="mini-btn primary" onClick={stopScreenRecording} data-testid="stop-recording">
              <Square size={12} /> 停止并保存
            </button>
          )}
        </div>
      )}

      {missing.length > 0 && (
        <div className="relink-banner" data-testid="relink-banner">
          <Link2 size={16} />
          <span>本地媒体需要重新关联（浏览器无法保存文件访问权限）：{missing.map((m) => m.fileName).join('、')}</span>
          <button className="mini-btn primary" onClick={() => batchInput.current?.click()} data-testid="relink-batch">批量选择本地文件关联</button>
          <input ref={batchInput} type="file" multiple hidden data-testid="relink-files" accept="video/*,audio/*" onChange={(e) => { relinkWith(state.assets, Array.from(e.target.files ?? [])); e.target.value = ''; }} />
        </div>
      )}

      <WorkbenchLayout
        left={
        <LeftPanel
          captionStyle={state.captionStyle}
          captionTimingBusy={captionTimingBusy}
          canRefreshCaptionTiming={state.assets.some(asset => !asset.sourceWords?.length && asset.relinkStatus === "ready" && (asset.objectUrl || asset.localMediaId))}
          onRefreshCaptionTiming={refreshCaptionTiming}
          transitionCut={transitionCut?.time}
          canApplyClipPip={transitionCut?.from.track === 'camera'}
          onApplyTransition={(id) => {
            const cut = findVideoCut(stateRef.current.clips, playhead, selectedId);
            if (!cut) { setToast('将游标移到两段相接的视频附近。'); return; }
            if (id === CLIP_PIP_PRESET.id && cut.from.track !== 'camera') {
              setToast('将游标移到出镜视频和下一段视频的接点。');
              return;
            }
            const preset = transitionPreset(id);
            commitTimelineGesture(current => updateClip(current, cut.to.id, {
              transitionIn: { id, fromId: cut.from.id, seconds: preset.seconds },
            }));
            setPlaying(false);
            setSourcePreview(null);
            setScreenPreview(null);
            setSelectedId(cut.to.id);
            seek(Math.max(0, cut.time - preset.seconds / 2 - .05));
            setToast('已添加「' + preset.label + '」转场。');
          }}
          onInsertTitle={insertWorkbenchTitle}
          preparingTitle={preparingTitle}
          preferencesRevision={preferencesRevision}
          onCaptionStyle={captionStyle => setState(s => ({ ...s, captionStyle }))}
          aspectRatio={state.aspectRatio}
          assets={state.assets}
          screenRecordings={state.screenRecordings ?? []}
          hasSelectedGap={selected?.track === 'screen_gap'}
          isRecordingBusy={recordingState.status !== 'idle'}
          transcriptionState={transcriptionState}
          onImport={onImport}
          onRetryTranscription={retryTranscription}
          onImportScreenFile={onImportScreenFile}
          onInsertPersonalMedia={insertPersonalMedia}
          onRelinkOne={(a, f) => relinkWith([a], [f])}
          onInsertMicrophone={(asset) => {
            const result = insertMicrophoneClip(stateRef.current, asset, null, playhead);
            if ('error' in result) { setToast(result.error); return; }
            setState(result.state);
            setSelectedId(result.clip.id);
            setToast('录音已插入游标位置。');
          }}
          onPreviewAsset={(a) => { setPlaying(false); setScreenPreview(null); setSourcePreview(a); }}
          onPreviewScreen={(r) => { setPlaying(false); setSourcePreview(null); setScreenPreview(r); }}
          onInsertScreen={(r) => {
            const newId = uid('scr');
            setState((s) => insertScreenRecordingClip(s, r, playhead, newId));
            setSelectedId(newId);
            setToast(`已将「${r.name}」插入到当前游标位置。`);
          }}
          onBackfillSelectedGap={onBackfillSelectedGap}
          onInsertPreset={(t) => { setState((s) => insertPreset(s, t, playhead)); setToast('已插入到当前游标位置，可在右侧改文案。'); }}
          onPreviewPreset={(t) => { setGhPreview(null); setPresetPreview(t); }}
          ghStyle={ghStyle}
          onGhStyle={changeGhStyle}
          onGhPreview={openGhPreview}
          onGhInsert={(id) => insertGithub(id)}
          onOpenImageMotion={() => {
            setPlaying(false);
            setPresetPreview(null);
            setGhPreview(null);
            setImageMotionEditor({ open: true, editingClipId: null, initialData: null });
          }}
          onOpenScreenFocus={() => openScreenFocus(selected)}
          onOpenPipMotion={() => {
            setPlaying(false);
            setPresetPreview(null);
            setGhPreview(null);
            setPipMotionEditor({ open: true, editingClipId: null, initialData: null });
          }}
          activeGh={ghPreview?.templateId ?? selected?.githubMotion?.templateId ?? null}
        />
        }
        center={
        <div className="center">
          <div className="preview-wrap">
            <Preview
              state={state}
              playhead={playhead}
              playing={playing}
              volume={volume}
              sourcePreview={sourcePreview}
              screenPreview={screenPreview}
              hideGithub={!!ghPreview}
              scaleDraft={scaleDraft}
              volumeDraft={volumeDraft}
              gradeDraft={gradeDraft}
              portraitDraft={portraitDraft}
              selectedOverlayId={selectedId}
              onCommitOverlay={(id, transform) => commitTimelineGesture(current => {
                const clip = current.clips.find(item => item.id === id);
                if (!clip) return current;
                const aspect = current.aspectRatio === '9:16' ? '9:16' : '16:9';
                return updateClip(current, id, { overlayTransforms: { ...clip.overlayTransforms, [aspect]: transform } });
              })}
              onSelectTransform={(id) => { setSelectedId(id); setPlaying(false); }}
              onPreviewScale={previewClipScale}
              onCommitScale={(id, mediaScale) => commitTimelineGesture((current) => updateClip(current, id, { mediaScale }))}
              onTogglePlay={togglePlay}
              onSeek={seek}
              onVolume={setVolume}
              onCloseSource={() => { setSourcePreview(null); setScreenPreview(null); }}
            />
            {ghPreview && ghPreviewSchema && (
              <div className="preset-overlay gh-overlay" data-testid="gh-overlay" data-template={ghPreview.templateId} data-style={ghPreview.styleId}>
                <div className="gh-overlay-bar">
                  <span>模板预览 · {templateDef(ghPreview.templateId).name}（真实动效循环预览）</span>
                  {supportsTemplateStyle(ghPreview.templateId) && GITHUB_STYLES.map((s) => (
                    <button key={s.id} className={'chip' + (ghPreview.styleId === s.id ? ' on' : '')} data-testid={'ov-style-' + s.id} onClick={() => patchGhPreview({ styleId: s.id })}>{s.name}</button>
                  ))}
                  <button className="mini-btn primary" onClick={() => insertGithub(ghPreview.templateId, ghPreview)} data-testid="gh-insert-overlay">插入到游标</button>
                  <button className="icon-btn" onClick={() => setGhPreview(null)} data-testid="gh-close"><X size={16} /> 关闭</button>
                </div>
                <div className="gh-overlay-stage">
                  <MotionStageIframe
                    mode="loop"
                    src={buildMotionIframeUrl(ghPreview.templateId, ghPreview.styleId, ghPreview.variables, ghPreviewSchema, ghPreview.exportMode)}
                    aspectRatio={state.aspectRatio}
                  />
                </div>
              </div>
            )}
            {presetPreview && (
              <div className="preset-overlay" data-testid="preset-overlay">
                <div className="preset-overlay-card"><CardView data={PRESETS.find((p) => p.type === presetPreview)!.data} /></div>
                <button className="icon-btn" onClick={() => setPresetPreview(null)}><X size={16} /> 关闭预设预览</button>
              </div>
            )}
          </div>
          <TimelineSplitter onResize={setTimelineHeight} />
          <Timeline
            height={timelineHeight}
            clips={state.clips}
            assets={state.assets}
            screenRecordings={state.screenRecordings ?? []}
            total={total}
            playhead={playhead}
            pps={pps}
            selectedIds={selectedIds}
            highlightId={highlightId}
            canUndo={canUndoTimeline}
            isRecordingBusy={recordingState.status !== 'idle'}
            onPps={setPps}
            round={timelineRound}
            speechTokens={speechTokens}
            projectEpoch={projectEpochRef.current}
            onBindSpeech={(anchor: SpeechAnchor | null) => {
              const result = commitTimelineGesture(current => bindSpeechEffects(current, selectedIds, anchor));
              if (result) setToast(anchor ? `已绑定到「${anchor.text}」。` : '已解除口播绑定。');
            }}
            onUndoRound={undoTimelineRound}
            onSeekRound={(t, id, keepSelection) => {
              setPlaying(false);
              setSourcePreview(null);
              setScreenPreview(null);
              seek(t);
              if (!keepSelection) setSelectedId(id && stateRef.current.clips.some(clip => clip.id === id) ? id : null);
            }}
            onSeek={(t) => { setSourcePreview(null); setScreenPreview(null); seek(t); }}
            onSelectMany={setSelectedIds}
            onCommitClip={(id, patch) => commitTimelineGesture(current => updateClip(current, id, patch))}
            onTrimLeft={(id, start) => commitTimelineGesture((current) => trimClipLeft(current, id, start))}
            onTrimRight={(id, duration) => commitTimelineGesture((current) => trimClipRight(current, id, duration))}
            onSplit={splitAtPlayhead}
            onCommitMove={positions => commitTimelineGesture(current => {
              for (const [id, position] of positions) current = updateClip(current, id, position);
              return current;
            })}
            onCommitCopy={positions => addClipCopies(stateRef.current.clips.filter(clip => positions.has(clip.id)), positions)}
            onDelete={(ids) => {
              commitTimelineGesture(current => deleteClips(current, ids));
              setSelectedIds(selected => selected.filter(id => stateRef.current.clips.some(clip => clip.id === id)));
            }}
            onSetClipFlag={(ids, flag, value) => commitTimelineGesture(current => setTimelineClipFlag(current, ids, flag, value))}
            onUndoApply={onUndo}
            onRecordGap={handleRecordGap}
            onImportFiles={(files, start, lane) => void importTimelineFiles(files, start, undefined, lane)}
            importingFiles={timelineImporting}
          />
        </div>
        }
        right={selected || githubPanel ? (
          <aside className="right" aria-label="片段属性">
            <ClipInspector
              state={state}
              selected={selected}
              onCardChange={(id, patch) => setState((s) => updateCardData(s, id, patch))}
              onClipChange={(id, patch) => commitTimelineGesture((current) => updateClip(current, id, patch))}
              onScalePreview={previewClipScale}
              onPortraitPreview={(id, value) =>
                setPortraitDraft((draft) => value === null ? (draft?.id === id ? null : draft) : { id, value })}
              onGradePreview={(id, value) =>
                setGradeDraft((draft) => value === null ? (draft?.id === id ? null : draft) : { id, value })}
              onVolumePreview={(id, value) =>
                setVolumeDraft((draft) => value === null ? (draft?.id === id ? null : draft) : { id, value })}
              onSpeedChange={(id, rate) => commitTimelineGesture((current) => setClipSpeed(current, id, rate))}
              onEditScreenFocus={openScreenFocus}
              onEditImageMotion={(clip) => {
                if (!clip.imageMotion) return;
                setPlaying(false);
                setImageMotionEditor({
                  open: true,
                  editingClipId: clip.id,
                  initialData: clip.imageMotion,
                  initialDuration: clip.duration,
                });
              }}
              onEditPipMotion={(clip) => {
                if (!clip.pictureInPicture) return;
                setPlaying(false);
                setPipMotionEditor({
                  open: true,
                  editingClipId: clip.id,
                  initialData: clip.pictureInPicture,
                  initialStart: clip.start,
                  initialDuration: clip.duration,
                });
              }}
              githubPanel={githubPanel}
            />
          </aside>
        ) : null}
      />
      <HeygenModal
        open={heygenOpen}
        loading={heygenLoading}
        error={heygenError}
        avatars={heygenAvatars}
        hasMore={heygenHasMore}
        onRetry={() => void loadHeygenAvatars()}
        onClose={closeHeygenModal}
      />
      {historyOpen && <ProjectHistoryDialog activeId={state.projectId} onOpen={switchProject} onClose={() => setHistoryOpen(false)} /> }
      {agentMediaOpen && <AgentMediaDialog
        projectKey={state.projectId ?? 'draft'}
        clips={state.clips}
        aspectRatio={aspectRatio}
        onClose={() => setAgentMediaOpen(false)}
        onAvatar={async (target, file, duration, signal) => {
          const epoch = projectEpochRef.current;
          const asset = await prepareAgentAvatar(file, duration, signal);
          if (epoch !== projectEpochRef.current) throw new Error('项目已切换，请返回原项目继续。');
          const next = placeAgentAvatar(stateRef.current, target, asset);
          stateRef.current = next;
          setState(next);
          setSelectedId(target.id);
        }}
        onRecording={(target, recording) => {
          const next = placeAgentRecording(stateRef.current, target, recording);
          stateRef.current = next;
          setState(next);
          setSelectedId(target.id);
        }}
      />}
      <ExportModal
        open={exportOpen}
        state={state}
        exportJob={exportJob}
        onClose={() => setExportOpen(false)}
      />
      <ImageMotionEditor
        open={imageMotionEditor.open}
        aspectRatio={state.aspectRatio}
        projectEpoch={projectEpochRef.current}
        editingClipId={imageMotionEditor.editingClipId}
        initialData={imageMotionEditor.initialData}
        initialDuration={imageMotionEditor.initialDuration}
        onClose={() => setImageMotionEditor({ open: false, editingClipId: null, initialData: null })}
        onSubmit={(data, clipId) => {
          if (clipId) {
            setState((s) => updateImageMotion(s, clipId, data));
            setSelectedId(clipId);
            setToast('已更新图片动效参数。');
          } else {
            const newId = uid('img');
            setState((s) => insertImageMotion(s, data, playhead, newId));
            setSelectedId(newId);
            setToast('已将图片动效插入到当前游标位置。');
          }
          setImageMotionEditor({ open: false, editingClipId: null, initialData: null });
        }}
      />
      <PipMotionEditor
        open={pipMotionEditor.open}
        aspectRatio={state.aspectRatio}
        projectEpoch={projectEpochRef.current}
        projectState={state}
        playhead={playhead}
        editingClipId={pipMotionEditor.editingClipId}
        initialData={pipMotionEditor.initialData}
        initialStart={pipMotionEditor.initialStart}
        initialDuration={pipMotionEditor.initialDuration}
        onClose={() => setPipMotionEditor({ open: false, editingClipId: null, initialData: null })}
        onSubmit={(data, duration, clipId) => {
          if (clipId) {
            setState((s) => updatePipMotion(s, clipId, data, duration));
            setSelectedId(clipId);
            setToast('已更新画中画运镜参数。');
          } else {
            const newId = uid('pip');
            setState((s) => insertPipMotion(s, data, playhead, duration, newId));
            setSelectedId(newId);
            setToast('已将「出镜缩到角落」插入到当前游标位置。');
          }
          setPipMotionEditor({ open: false, editingClipId: null, initialData: null });
        }}
      />
      {screenFocusClip && screenFocusSource && !screenFocusClip.locked && (
        <ScreenFocusEditor
          key={screenFocusClip.id}
          url={screenFocusSource.url}
          label={screenFocusClip.label}
          start={focusSourceStart}
          end={focusSourceEnd}
          initialTime={Math.max(focusSourceStart, Math.min(focusSourceEnd, mediaTimeAt(screenFocusClip, playhead)))}
          current={screenFocusPoints(screenFocusClip)[screenFocusIndex]}
          onClose={() => setScreenFocusClipId(null)}
          onSave={(focus) => {
            const patch = screenFocusClip.screenFocusPoints?.length
              ? { screenFocusPoints: readScreenFocusPoints(screenFocusClip.screenFocusPoints.map(
                  (point, index) => index === screenFocusIndex ? focus : point,
                )) }
              : { screenFocus: focus };
            commitTimelineGesture(current => updateClip(current, screenFocusClip.id, patch));
            const cue = screenFocusCue(screenFocusClip, focus) ?? screenFocusClip.start;
            seek(Math.max(screenFocusClip.start, cue - focus.lead));
            setSelectedId(screenFocusClip.id);
            setScreenFocusClipId(null);
            setToast('已应用录屏动效 · 点击推进');
          }}
        />
      )}
      {toast && <div className="toast" data-testid="toast">{toast}</div>}
    </div>
  );
}
