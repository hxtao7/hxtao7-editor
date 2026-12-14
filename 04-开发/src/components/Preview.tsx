import type { CSSProperties, ReactNode } from 'react';
import { CLIP_PIP_PRESET, clipPipFrame, transitionFrame, transitionWindow } from '../engine/videoTransitions';
import './transitionStyles.css';
import { StageOverlay } from './StageOverlay';
import { readOverlayTransform, type OverlayTransform } from '../engine/overlayTransform';
import { normalizeCaptionStyle } from '../constants/captionStyles';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Scan, Pause, Play, SkipBack, SkipForward, Volume2, X } from 'lucide-react';
import type { MediaAsset, ProjectState, ScreenRecording, TimelineClip } from '../types';
import { activeClip, timelineDuration } from '../engine/projectState';
import { evaluatePipMotionAt, pipPresetRequiresCamera } from '../engine/pipMotion';
import { evaluateScreenGapCoverage, getScreenRecordingUrl } from '../engine/screenRecording';
import { fmtTime, projectMediaKind } from '../engine/media';
import { resolveVoiceoverAsset } from '../engine/voiceoverExport';
import { resolveCameraAsset } from '../engine/exportClient';
import { getCanvasSize, normalizeAspectRatio, type CanvasAspectRatio } from '../engine/canvasFormat';
import { activeVisualClips, cameraZoomAt, clipAudioGain, clipPlaybackRate, mediaTimeAt, normalizeMediaScale, terminalFadeOutSeconds } from '../engine/timelineEditing';
import type { PortraitRetouch } from '../engine/portraitRetouch';
import type { ClipColorGrade } from '../engine/colorGrade';
import { useColorGradeFilter } from './VideoGradeFilter';
import { TimelineAudioLayer } from './TimelineAudioLayer';
import { syncTimelineMedia, TimelineVideoLayer } from './TimelineVideoLayer';
import { PreviewTransform } from './PreviewTransform';
import { CardView } from './CardView';
import { StageCaption } from './StageCaption';
import { MotionStageIframe } from './MotionStageIframe';
import { TitleStage } from './TitleStage';
import { SubjectTitleStage } from './SubjectTitleStage';
import { isSubjectTitle, subjectTitleAt, titlePunchScale } from '../engine/titleStyles';
import { ReferenceMotionStage } from './ReferenceMotionStage';
import { ImageMotionStage } from './ImageMotionStage';
import { useTemplateSchema } from './GithubThumbCard';
import { buildMotionIframeUrl } from '../constants/githubPresets';

function GithubStageLayer({ clip, playhead, playing, camera, aspectRatio }: { clip: TimelineClip; playhead: number; playing: boolean; camera?: TimelineClip; aspectRatio?: CanvasAspectRatio }) {
  const gm = clip.githubMotion!;
  const schema = useTemplateSchema(gm.templateId);
  if (!schema) return null;
  const src = buildMotionIframeUrl(gm.templateId, gm.styleId, gm.variables, schema, gm.exportMode);
  const videoClock = playing && camera && gm.exportMode === 'transparent' && gm.variables.foreground
    ? { clipId: camera.id, expectedTime: mediaTimeAt(camera, playhead), rate: clipPlaybackRate(camera) }
    : undefined;
  const fadeIn = gm.templateId === 'shot-terminal-sequence'
    ? Math.min(clip.duration, Math.max(0, Number(gm.variables.terminalFadeIn) || 0))
    : 0;
  const fadeOut = terminalFadeOutSeconds(clip);
  const localTime = playhead - clip.start;
  const fadeProgress = Math.max(0, Math.min(1, fadeIn ? localTime / fadeIn : 1,
    fadeOut ? (clip.duration - localTime) / fadeOut : 1));
  const opacity = fadeProgress * fadeProgress * (3 - 2 * fadeProgress);
  return (
    <div className="stage-gh" style={fadeIn || fadeOut ? { opacity } : undefined} data-visual-clip-id={clip.id} data-testid="stage-gh" data-template={gm.templateId} data-style={gm.styleId}>
      <MotionStageIframe key={clip.id} mode="timeline" src={src} localTime={localTime} clipDuration={clip.duration - fadeOut} playing={playing} videoClock={videoClock} playbackRange={gm.playbackRange} aspectRatio={aspectRatio} />
    </div>
  );
}

interface Props {
  state: ProjectState;
  playhead: number;
  playing: boolean;
  volume: number;
  sourcePreview: MediaAsset | null;
  screenPreview: ScreenRecording | null;
  /** 预设预览浮层打开时卸载舞台 iframe，保证最多一个活动 iframe */
  hideGithub?: boolean;
  onTogglePlay: () => void;
  onSeek: (t: number) => void;
  onVolume: (v: number) => void;
  onCloseSource: () => void;
  scaleDraft?: { id: string; value: number } | null;
  volumeDraft?: { id: string; value: number } | null;
  portraitDraft?: { id: string; value: PortraitRetouch } | null;
  gradeDraft?: { id: string; value: ClipColorGrade } | null;
  selectedOverlayId?: string | null;
  onCommitOverlay?: (id: string, value: OverlayTransform) => void;
  onSelectTransform?: (id: string) => void;
  onPreviewScale?: (id: string, value: number | null) => void;
  onCommitScale?: (id: string, value: number) => void;
}

export function Preview({ state, playhead, playing, volume, sourcePreview, screenPreview, hideGithub, onTogglePlay, onSeek, onVolume, onCloseSource, scaleDraft, volumeDraft, gradeDraft, portraitDraft, selectedOverlayId, onCommitOverlay, onSelectTransform, onPreviewScale, onCommitScale }: Props) {
  const [transformId, setTransformId] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const transformVideoRef = useRef<HTMLVideoElement>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const pipScreenVideoRef = useRef<HTMLVideoElement>(null);
  const { clips, assets } = state;
  const screenRecordings = state.screenRecordings ?? [];
  const total = timelineDuration(clips);

  const cam = activeClip(clips, 'camera', playhead);
  const voi = activeClip(clips.filter(clip => !clip.audioEffect), 'voiceover', playhead);
  const gap = activeClip(clips, 'screen_gap', playhead);
  const visualStack = activeVisualClips(clips, playhead);
  const upcomingTransition = transitionWindow(clips, playhead, .65);
  const renderStack = upcomingTransition
    ? activeVisualClips(clips.map(clip => clip.id === upcomingTransition.from.id || clip.id === upcomingTransition.to.id
      ? { ...clip, start: playhead, duration: 1 } : clip), playhead)
    : visualStack;
  const layerOrder = new Map(renderStack.map((clip, index) => [clip.id, (renderStack.length - index) * 3]));
  const layerZ = (clip: TimelineClip) => layerOrder.get(clip.id) ?? 0;
  const pip = visualStack.find(clip => clip.track === 'pip');
  const graphics = visualStack.filter(clip => clip.track === 'subtitle' || clip.track === 'packaging');
  const camAsset = cam ? resolveCameraAsset(assets, cam) : undefined;
  const voiAsset = voi ? resolveVoiceoverAsset(assets, voi) : undefined;
  const captionVoice = voiAsset ? voi : camAsset ? cam : undefined;
  const captionWordSource = voiAsset?.sourceWords ?? (voiAsset ? undefined : camAsset?.sourceWords);
  const captionSourceRate = captionVoice ? clipPlaybackRate(captionVoice) : 1;
  const stageAspectRatio = normalizeAspectRatio(state.aspectRatio);
  const { width: stageW, height: stageH } = getCanvasSize(stageAspectRatio);
  const stageAspectNumber = stageW / stageH;

  const displayedGrade = (clip: TimelineClip | undefined) => clip && gradeDraft?.id === clip.id ? gradeDraft.value : clip?.colorGrade;
  const displayedPortrait = (clip: TimelineClip) => {
    if (clip.track !== 'camera') return undefined;
    return portraitDraft?.id === clip.id ? portraitDraft.value : clip.portraitRetouch;
  };
  const pipGrade = useColorGradeFilter(displayedGrade(pip));
  const pipData = pip?.pictureInPicture;
  const pipScreenRec = pipData ? screenRecordings.find((r) => r.id === pipData.screenRecordingId) : undefined;
  const pipLocalTime = pip ? Math.max(0, playhead - pip.start) : 0;
  const pipSourceOffset = pipData ? (pipData.sourceStart ?? 0) + pipLocalTime : 0;
  const pipRecSufficient = Boolean(
    pipScreenRec && (pipScreenRec.duration <= 0 || pipSourceOffset < pipScreenRec.duration + 0.05),
  );
  const pipNeedsCamera = pipData ? pipPresetRequiresCamera(pipData.preset) : true;
  const pipCameraReady = Boolean(cam && camAsset?.objectUrl);
  const pipFrame =
    pip && pipData && pipRecSufficient && (!pipNeedsCamera || pipCameraReady)
      ? evaluatePipMotionAt(pipData, pipLocalTime, pip.duration, stageAspectRatio)
      : null;
  const showPip = Boolean(pipFrame?.active);
  const showPipScreen = Boolean(showPip && pipFrame && pipFrame.screenOpacity > 0 && pipScreenRec);
  const pipScreenUrl = pipScreenRec ? getScreenRecordingUrl(pipScreenRec.id) : undefined;
  const gapCoverage = gap ? evaluateScreenGapCoverage(gap, screenRecordings) : null;
  const pipZ = pip ? layerZ(pip) : 0;
  function resolveVideoLayer(clip: TimelineClip, pictureTime: number) {
    const z = layerZ(clip);
    if (clip.track !== 'camera' && clip.track !== 'screen_gap') return;
    if (clip.track === 'camera') {
      const asset = resolveCameraAsset(assets, clip);
      if (!asset?.objectUrl || (showPip && pipZ > z && pipNeedsCamera && clip.id === cam?.id)) return;
      return { clip, url: asset.objectUrl, z };
    }
    const coverage = clip === gap ? gapCoverage : evaluateScreenGapCoverage(clip, screenRecordings);
    if (coverage?.status !== 'full' && (coverage?.status !== 'short' || pictureTime - clip.start >= coverage.coveredSeconds)) return;
    if (showPip && pipZ > z && pipScreenRec?.id === coverage.recording.id) return;
    return { clip, url: getScreenRecordingUrl(coverage.recording.id), z };
  }
  const playingTimeline = playing && !sourcePreview && !screenPreview;
  const [readyShots, setReadyShots] = useState<Record<string, string>>({});
  const onShotFrameReady = useCallback((id: string, url: string, ready: boolean) => {
    setReadyShots(previous => {
      if (ready) return previous[id] === url ? previous : { ...previous, [id]: url };
      if (previous[id] !== url) return previous;
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }, []);

  const videoLayers = visualStack.flatMap(clip => {
    const item = resolveVideoLayer(clip, playhead);
    return item ? [item] : [];
  });
  const outgoing = upcomingTransition && resolveVideoLayer(upcomingTransition.from,
    Math.min(playhead, upcomingTransition.from.start + upcomingTransition.from.duration - .001));
  const incoming = upcomingTransition && resolveVideoLayer(upcomingTransition.to, Math.max(playhead, upcomingTransition.to.start));
  const pairedTransition = outgoing && incoming ? upcomingTransition : null;
  const motion = pairedTransition?.active ? transitionFrame(pairedTransition.spec.id, pairedTransition.progress) : null;
  const transitionZ = outgoing && incoming ? Math.max(outgoing.z, incoming.z) : 0;
  const foregroundVideo = videoLayers[0];
  const titleCamera = !showPip && !pairedTransition && foregroundVideo?.clip.track === 'camera' ? foregroundVideo.clip : undefined;
  const titleAssetId = titleCamera ? resolveCameraAsset(assets, titleCamera)?.id : undefined;
  const matchingTitle = titleCamera && graphics.find(clip => Boolean(subjectTitleAt(clip, titleCamera, titleAssetId, playhead)));
  const punch = matchingTitle?.titleStyle?.punch;
  const titleZoom = matchingTitle && punch ? titlePunchScale(punch, playhead - matchingTitle.start, matchingTitle.duration) : 1;
  const cutLookAhead = .75;
  const videoCuts = !sourcePreview && !screenPreview && !pairedTransition && !showPip
    ? clips.filter(clip => !clip.disabled && (clip.track === 'camera' || clip.track === 'screen_gap'))
    : [];
  const nextCut = foregroundVideo && videoCuts
    .filter(clip => clip.start > playhead && clip.start - playhead <= cutLookAhead &&
      clip.start <= foregroundVideo.clip.start + foregroundVideo.clip.duration + 1e-6)
    .sort((a, b) => a.start - b.start)
    .map(clip => resolveVideoLayer(clip, clip.start))
    .find(layer => layer !== undefined);
  const waitingForFrame = foregroundVideo && readyShots[foregroundVideo.clip.id] !== foregroundVideo.url;
  const previousCut = waitingForFrame && (playingTimeline || playhead - foregroundVideo.clip.start <= cutLookAhead) && videoCuts
    .filter(clip => clip.start < foregroundVideo.clip.start &&
      clip.start + clip.duration + 1e-6 >= foregroundVideo.clip.start)
    .sort((a, b) => b.start - a.start)
    .map(clip => resolveVideoLayer(clip, Math.min(playhead, clip.start + clip.duration - .001)))
    .find(layer => layer !== undefined);
  const heldPrevious = previousCut && !videoLayers.some(layer => layer.clip.id === previousCut.clip.id);
  const shotLayers = pairedTransition && outgoing && incoming
    ? [...videoLayers.filter(item => item.clip.id !== outgoing.clip.id && item.clip.id !== incoming.clip.id), outgoing, incoming]
    : [...videoLayers, ...(nextCut ? [nextCut] : []), ...(heldPrevious && previousCut ? [previousCut] : [])];

  function shotStyle(clip: TimelineClip, z: number): CSSProperties {
    const isIncoming = clip.id === pairedTransition?.to.id;
    if (!motion) {
      if (heldPrevious && clip.id === previousCut.clip.id) return { zIndex: foregroundVideo.z };
      const hidden = isIncoming || clip.id === nextCut?.clip.id ||
        Boolean(previousCut && clip.id === foregroundVideo?.clip.id);
      return { zIndex: z, opacity: hidden ? 0 : undefined };
    }
    if (pairedTransition?.spec.id === CLIP_PIP_PRESET.id) {
      if (isIncoming) return { zIndex: transitionZ };
      if (clip.id === pairedTransition.from.id) {
        const frame = clipPipFrame(pairedTransition.progress);
        return {
          zIndex: transitionZ + 1, opacity: frame.opacity,
          left: frame.x * 100 + '%', top: frame.y * 100 + '%', right: 'auto', bottom: 'auto',
          width: frame.size * 100 + '%', height: frame.size * 100 + '%',
          overflow: 'hidden', borderRadius: frame.shrink * .8 + 'cqw',
          boxShadow: '0 .4cqw 1.6cqw rgba(0,0,0,' + frame.shrink * .44 + ')',
        };
      }
    }
    if (isIncoming) return {
      zIndex: transitionZ + 1, opacity: motion.incoming.opacity,
      scale: String(motion.incoming.scale), filter: 'blur(' + motion.incoming.blur + 'cqw)',
      clipPath: 'inset(0 0 0 ' + ((1 - motion.incoming.reveal) * 100) + '%)',
    };
    if (clip.id === pairedTransition?.from.id) return {
      zIndex: transitionZ, scale: String(motion.outgoing.scale), filter: 'blur(' + motion.outgoing.blur + 'cqw)',
    };
    return { zIndex: z };
  }
  const pipCameraClip = showPip && pipFrame?.showCamera && camAsset?.objectUrl ? cam : undefined;

  const getAudioContext = useCallback(() => {
    if (!audioContext.current && typeof AudioContext !== 'undefined') audioContext.current = new AudioContext();
    return audioContext.current;
  }, []);
  useEffect(() => () => {
    if (audioContext.current) void audioContext.current.close().catch(() => undefined);
    audioContext.current = null;
  }, []);

  const getGain = (clip: TimelineClip) =>
    volumeDraft?.id === clip.id ? clipAudioGain({ ...clip, audioVolume: volumeDraft.value }) : clipAudioGain(clip);
  const audioLayers = clips.flatMap((clip) => {
    const ahead = clip.track === 'voiceover' ? .7 : 0;
    if (clip.disabled || playhead < clip.start - ahead || playhead >= clip.start + clip.duration) return [];
    const gain = getGain(clip);
    if (clip.track === 'screen_gap') {
      const coverage = clip === gap ? gapCoverage : evaluateScreenGapCoverage(clip, screenRecordings);
      if (!gain || (coverage?.status !== 'full' &&
        (coverage?.status !== 'short' || playhead - clip.start >= coverage.coveredSeconds))) return [];
      return [{ clip, url: getScreenRecordingUrl(coverage.recording.id), gain }];
    }
    const asset = clip.track === 'voiceover' ? resolveVoiceoverAsset(assets, clip)
      : clip.track === 'camera' && !voi ? resolveCameraAsset(assets, clip) : undefined;
    return asset?.objectUrl ? [{ clip, url: asset.objectUrl, gain }] : [];
  });

  useEffect(() => {
    const video = pipScreenVideoRef.current;
    if (!video) return;
    if (showPipScreen && pipScreenUrl) syncTimelineMedia(video, pipSourceOffset, playingTimeline);
    else video.pause();
  }, [playingTimeline, showPipScreen, pipScreenUrl, pipSourceOffset]);

  const pipCameraStyle =
    pipFrame && pipCameraClip
      ? {
          position: 'absolute' as const,
          left: `${pipFrame.leftPct}%`,
          top: `${pipFrame.topPct}%`,
          width: `${pipFrame.widthPct}%`,
          height: `${pipFrame.heightPct}%`,
          borderRadius: `${pipFrame.borderRadiusPx}px`,
          objectFit: pipFrame.cameraObjectFit,
          objectPosition: pipFrame.cameraObjectFit === 'cover' ? 'center 22%' : 'center center',
          zIndex: 2,
          boxShadow:
            pipFrame.progress > 0.01
              ? pipFrame.preset === 'person-split'
                ? '0 10px 30px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.12)'
                : '0 8px 24px rgba(0, 0, 0, 0.45)'
              : undefined,
          overflow: 'hidden' as const,
        }
      : undefined;

  const topRawLayer = videoLayers[0];
  const pipOnTop = showPip && (!topRawLayer || pipZ > topRawLayer.z);
  const transformSource = videoLayers.find((layer) => layer.clip.id === transformId)?.clip ??
    (pipCameraClip?.id === transformId ? pipCameraClip : undefined);
  const stageClip = transformSource ?? (pipOnTop ? pipCameraClip : topRawLayer?.clip);
  const transformEnabled = !sourcePreview && !screenPreview && !hideGithub && Boolean(onSelectTransform);
  const editableClip = transformEnabled ? stageClip : undefined;
  const canTransform = editableClip !== undefined;
  const overlay = (clip: TimelineClip, z: number, target: string, anchor: string, children: ReactNode) => (
    <StageOverlay key={clip.id} id={clip.id} z={z} target={target} anchor={anchor}
      value={readOverlayTransform(clip, stageAspectRatio)} selected={selectedOverlayId === clip.id}
      onSelect={transformEnabled && !playing ? () => { setTransformId(null); onSelectTransform?.(clip.id); } : undefined}
      onCommit={onCommitOverlay ? value => onCommitOverlay(clip.id, value) : undefined}>
      {children}
    </StageOverlay>
  );
  const packagingAnchor = stageAspectRatio === '9:16' ? '50% 16%' : '30% 14%';
  const renderGraphic = (clip: TimelineClip) => {
    const time = playhead - clip.start;
    const z = layerZ(clip);
    if (clip.titleStyle) {
      const style = clip.titleStyle;
      if (isSubjectTitle(style.id)) {
        const matte = titleCamera && subjectTitleAt(clip, titleCamera, titleAssetId, playhead);
        if (!matte || !titleCamera) return null;
        const source = { ...titleCamera, sourceStart: (titleCamera.sourceStart ?? 0) - matte.subject.start };
        return <SubjectTitleStage key={clip.id} clip={source} title={style} duration={clip.duration} playhead={playhead}
          time={time} playing={playingTimeline} url={getScreenRecordingUrl(matte.subject.matteId)}
          zoom={displayedScale(titleCamera) / 100 * cameraZoomAt(titleCamera, playhead) * titleZoom} width={stageW} height={stageH}
          transform={readOverlayTransform(clip, stageAspectRatio)} z={z} />;
      }
      const x = style.position === 'left' ? 6 : style.position === 'right' ? 94 : 50;
      return overlay(clip, z, '.title-stage > div', x + '% 57%',
        <TitleStage style={style} time={time} duration={clip.duration} />);
    }
    if (clip.track === 'subtitle' && clip.subtitleText) {
      return overlay(clip, z, '.stage-sub', '50% ' + (100 - normalizeCaptionStyle(state.captionStyle).bottom) + '%',
        <StageCaption text={clip.subtitleText} emphasis={clip.subtitleEmphasis} color={clip.subtitleColor}
          style={state.captionStyle} localTime={time} duration={clip.duration}
          aspectRatio={stageAspectRatio} sourceWords={captionWordSource}
          sourceOffset={captionVoice ? mediaTimeAt(captionVoice, clip.start) : 0} sourceRate={captionSourceRate} />);
    }
    if (clip.githubMotion && !hideGithub) return overlay(clip, z, '.stage-gh', '50% 50%',
      <GithubStageLayer clip={clip} playhead={playhead} playing={playingTimeline}
        camera={videoLayers.find(layer => layer.clip.track === 'camera' && layer.z < z)?.clip} aspectRatio={stageAspectRatio} />);
    if (clip.imageMotion) return overlay(clip, z, '.stage-image-motion', '50% 50%',
      <ImageMotionStage data={clip.imageMotion} localTime={time} clipDuration={clip.duration} />);
    if (clip.referenceMotion) return overlay(clip, z, '[data-overlay-part]', '50% 50%',
      <ReferenceMotionStage motion={clip.referenceMotion} time={time} duration={clip.duration} />);
    if (clip.packagingData) return overlay(clip, z, '.stage-card', packagingAnchor,
      <div className="stage-card" data-testid="stage-card"><CardView data={clip.packagingData} /></div>);
    return null;
  };
  const transformOpen = Boolean(editableClip && !playing && transformId === editableClip.id);
  const displayedScale = (clip: TimelineClip | undefined) =>
    normalizeMediaScale(clip && scaleDraft?.id === clip.id ? scaleDraft.value : clip?.mediaScale);
  const startTransform = (clip = editableClip) => {
    if (!transformEnabled || !clip) return;
    setTransformId(clip.id);
    onSelectTransform?.(clip.id);
  };
  const stopTransform = () => {
    if (transformId) onPreviewScale?.(transformId, null);
    setTransformId(null);
  };

  useEffect(() => {
    if (transformId && (!editableClip || editableClip.id !== transformId || playing)) stopTransform();
  }, [editableClip?.id, transformId, playing]);

  const shortcuts = useRef({ startTransform, stopTransform, canTransform, transformOpen });
  shortcuts.current = { startTransform, stopTransform, canTransform, transformOpen };
  useEffect(() => {
    if (!onSelectTransform) return;
    const onTransformKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey ||
          (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable], [role="textbox"]')) ||
          document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      const current = shortcuts.current;
      if (event.key.toLowerCase() === 't' && !event.shiftKey && current.canTransform) {
        event.preventDefault();
        current.startTransform();
      } else if (event.key === 'Escape' && current.transformOpen) {
        event.preventDefault();
        current.stopTransform();
      }
    };
    window.addEventListener('keydown', onTransformKey, true);
    return () => window.removeEventListener('keydown', onTransformKey, true);
  }, [Boolean(onSelectTransform)]);

  return (
    <section className="preview">
      <div className="stage-fit">
        <div
          ref={stageRef}
          className="stage"
          data-aspect-ratio={stageAspectRatio}
          data-browser-style={showPip ? pipFrame?.browserFrame?.style : undefined}
          style={{
            aspectRatio: `${stageW} / ${stageH}`,
            width: `min(100cqw, calc(100cqh * ${stageAspectNumber}))`,
          }}
        >
        <div className="timeline-visual-layers">
          {shotLayers.map(({ clip, url, z }) => {
            const incomingShot = clip.id === pairedTransition?.to.id;
            const extended = incomingShot || clip.id === pairedTransition?.from.id;
            const preloading = Boolean((incomingShot && !motion) || clip.id === nextCut?.clip.id);
            const holding = Boolean(heldPrevious && clip.id === previousCut.clip.id);
            const pictureTime = preloading ? clip.start : holding ? clip.start + clip.duration - .001 : playhead;
            const isOnTimeline = playhead >= clip.start && playhead < clip.start + clip.duration;
            return (
              <div className="timeline-clip-layer" key={clip.id} style={shotStyle(clip, z)}
                data-shot-id={clip.id} data-media-frame={clip.mediaFrame}
                data-transition-role={extended && motion ? (incomingShot ? 'incoming' : 'outgoing') : undefined}
                data-transition={extended && motion ? pairedTransition?.spec.id : undefined}>
                <TimelineVideoLayer
                  clip={clip} url={url} playhead={pictureTime} playing={playingTimeline && !preloading && !holding}
                  onFrameReady={onShotFrameReady} holdFrame={holding}
                  testId={isOnTimeline ? (clip.track === 'camera' ? 'stage-camera-video' : 'stage-screen-video') : 'transition-handle-video'}
                  style={{ scale: String(displayedScale(clip) / 100 * cameraZoomAt(clip, pictureTime) * (clip.id === titleCamera?.id ? titleZoom : 1)),
                    pointerEvents: preloading ? 'none' : undefined }}
                  viewAspect={stageAspectNumber}
                  colorGrade={displayedGrade(clip)} portraitRetouch={displayedPortrait(clip)} extended={extended}
                  adoptedRef={editableClip?.id === clip.id ? transformVideoRef : undefined}
                  onSelect={transformEnabled && !preloading ? () => startTransform(clip) : undefined}
                />
              </div>
            );
          })}
          {!!motion?.light && <div className="transition-light" data-testid="transition-light"
            style={{ opacity: motion.light, zIndex: transitionZ + 2 }} />}
          {showPip && pip && overlay(pip, pipZ, '.stage-pip-screen', '50% 50%', (
            <div className="timeline-pip-composite">
              {pipGrade.definition}
              {pipFrame && pipFrame.backdropOpacity > 0 && (
                <div
                  className={`pip-stage-backdrop pip-backdrop-${pipFrame.preset}`}
                  data-testid="stage-pip-backdrop"
                  style={{ opacity: pipFrame.backdropOpacity }}
                />
              )}
              <div
                className={
                  showPip && pipFrame?.preset === 'browser-window'
                    ? 'pip-browser-window stage-pip-layer'
                    : showPip && pipFrame?.preset === 'person-split'
                      ? 'pip-split-screen-pane stage-pip-layer'
                      : showPip && pipFrame?.preset === 'screen-focus'
                        ? 'pip-focus-viewport stage-pip-layer'
                        : 'stage-pip-screen-wrap'
                }
                data-pip-preset={showPip && pipFrame ? pipFrame.preset : undefined}
                data-pip-layout={showPip && pipFrame?.splitLayout ? pipFrame.splitLayout : undefined}
                style={
                  showPip && pipFrame?.preset === 'browser-window' && pipFrame.browserFrame
                    ? {
                        left: `${pipFrame.browserFrame.leftPct}%`,
                        top: `${pipFrame.browserFrame.topPct}%`,
                        width: `${pipFrame.browserFrame.widthPct}%`,
                        height: `${pipFrame.browserFrame.heightPct}%`,
                        borderRadius: `${pipFrame.browserFrame.borderRadiusPx}px`,
                        opacity: pipFrame.browserFrame.opacity,
                        transform: `translateY(${pipFrame.browserFrame.translateYPct}%) scale(${pipFrame.browserFrame.scale})`,
                      }
                    : showPip && pipFrame?.preset === 'person-split'
                      ? {
                          left: `${pipFrame.screenRect.leftPct}%`,
                          top: `${pipFrame.screenRect.topPct}%`,
                          width: `${pipFrame.screenRect.widthPct}%`,
                          height: `${pipFrame.screenRect.heightPct}%`,
                          borderRadius: `${pipFrame.screenRect.borderRadiusPx}px`,
                          opacity: pipFrame.screenRect.opacity,
                        }
                      : undefined
                }
              >
                {showPip && pipFrame?.preset === 'browser-window' && pipFrame.browserFrame && (
                  <div className="pip-browser-chrome" data-testid="stage-pip-browser-chrome">
                    <div className="pip-browser-dots" aria-hidden="true">
                      <span className="dot-r" />
                      <span className="dot-y" />
                      <span className="dot-g" />
                    </div>
                    <div className="pip-browser-url">
                      {pipFrame.browserFrame.titleText ? `${pipFrame.browserFrame.titleText} · ` : ''}
                      {pipFrame.browserFrame.urlText}
                    </div>
                  </div>
                )}
                <div
                  key="pip-screen-video-slot"
                  className={
                    showPip && pipFrame?.preset === 'browser-window'
                      ? 'pip-browser-viewport'
                      : showPip && pipFrame?.preset === 'screen-focus'
                        ? 'pip-focus-transform'
                        : 'stage-pip-video-slot'
                  }
                  style={
                    showPip && pipFrame?.preset === 'screen-focus' && pipFrame.screenFocus
                      ? {
                          transform: `translate(${pipFrame.screenFocus.translateXPct}%, ${pipFrame.screenFocus.translateYPct}%) scale(${pipFrame.screenFocus.scale})`,
                        }
                      : undefined
                  }
                >
                  <video
                    ref={pipScreenVideoRef}
                    src={showPip ? pipScreenUrl : undefined}
                    muted
                    playsInline
                    preload="auto"
                    data-testid="stage-pip-screen"
                    style={{ filter: pipGrade.url }}
                    className={'stage-video stage-pip-screen' + (showPipScreen ? '' : ' hidden')}
                  />
                </div>
                {showPip && pipFrame?.preset === 'screen-focus' && pipFrame.screenFocus && pipFrame.screenFocus.ringOpacity > 0.01 && (
                  <div
                    className="pip-focus-pulse"
                    style={{
                      left: `${pipFrame.screenFocus.targetX * 100}%`,
                      top: `${pipFrame.screenFocus.targetY * 100}%`,
                      opacity: pipFrame.screenFocus.ringOpacity,
                    }}
                  />
                )}
              </div>
              {pipCameraClip && camAsset?.objectUrl && (
                <TimelineVideoLayer key={pipCameraClip.id} clip={pipCameraClip} url={camAsset.objectUrl}
                  playhead={playhead} playing={playingTimeline} testId="stage-pip-camera"
                  style={{ ...pipCameraStyle, scale: String(displayedScale(pipCameraClip) / 100 * cameraZoomAt(pipCameraClip, playhead)) }}
                  colorGrade={displayedGrade(pipCameraClip)} portraitRetouch={displayedPortrait(pipCameraClip)}
                  adoptedRef={editableClip?.id === pipCameraClip.id ? transformVideoRef : undefined}
                  onSelect={transformEnabled ? () => startTransform(pipCameraClip) : undefined} />
              )}
              <div className="stage-pip-indicator" data-testid="stage-pip"
                data-pip-preset={pipFrame?.preset} data-pip-phase={pipFrame?.phase} />
            </div>
          ))}
          {graphics.map(renderGraphic)}
        </div>
        {audioLayers.map(({ clip, url, gain }) => (
          <TimelineAudioLayer key={clip.id} clip={clip} url={url} playhead={playhead}
            playing={playingTimeline && playhead >= clip.start} gain={gain * volume} getContext={getAudioContext} />
        ))}

        {transformOpen && editableClip && (
          <PreviewTransform
            key={editableClip.id}
            stage={stageRef}
            video={transformVideoRef}
            scale={displayedScale(editableClip)}
            onPreview={(next) => onPreviewScale?.(editableClip.id, next)}
            onCommit={(next) => onCommitScale?.(editableClip.id, next)}
          />
        )}

        {sourcePreview && (
          <div className="source-overlay">
            <div className="source-head">
              <span>源素材预览 · {projectMediaKind(sourcePreview) === 'video' ? '视频' : '音频'} · {sourcePreview.fileName}</span>
              <button className="icon-btn" onClick={onCloseSource}><X size={16} /> 返回时间轴预览</button>
            </div>
            {projectMediaKind(sourcePreview) === 'video' ? (
              <video src={sourcePreview.objectUrl} controls className="source-media" />
            ) : (
              <audio src={sourcePreview.objectUrl} controls className="source-audio" />
            )}
          </div>
        )}
        {screenPreview && (
          <div className="source-overlay" data-testid="screen-preview-overlay">
            <div className="source-head">
              <span>录屏素材预览（静音） · {screenPreview.name} · {fmtTime(screenPreview.duration).slice(0, 5)}</span>
              <button className="icon-btn" onClick={onCloseSource}><X size={16} /> 返回时间轴预览</button>
            </div>
            <video src={getScreenRecordingUrl(screenPreview.id)} controls muted className="source-media" />
          </div>
        )}
      </div>
      </div>
      <div className="controls">
        <button className="icon-btn" title="回到开头" onClick={() => onSeek(0)}><SkipBack size={18} /></button>
        <button className="play-btn" data-testid="play" aria-label={playing ? "暂停" : "播放"} title={playing ? "暂停（空格）" : "播放（空格）"} onClick={onTogglePlay}>{playing ? <Pause size={22} /> : <Play size={22} />}</button>
        <button className="icon-btn" title="跳到结尾" onClick={() => onSeek(total)}><SkipForward size={18} /></button>
        <span className="timecode" data-testid="timecode">{fmtTime(playhead)} / {fmtTime(total)}</span>
        {canTransform && (
          <button type="button" className="icon-btn preview-transform-toggle" aria-pressed={transformOpen}
            data-testid="toggle-preview-transform" title="变换画面（Ctrl+T 或 T）" aria-label="变换画面"
            onClick={transformOpen ? stopTransform : () => startTransform()}><Scan size={17} /> 变换</button>
        )}
        <Volume2 size={16} />
        <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => onVolume(Number(e.target.value))} className="vol" />
      </div>
    </section>
  );
}
