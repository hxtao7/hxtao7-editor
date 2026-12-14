import { useLayoutEffect, useRef, type RefObject } from 'react';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { PORTRAIT_CONTROLS, portraitRegions, type PortraitRetouch } from '../engine/portraitRetouch';

const framePainters = new WeakMap<HTMLVideoElement, (force?: boolean) => Promise<void>>();
let detectorRequest: Promise<FaceLandmarker> | undefined;

function getDetector() {
  detectorRequest ??= import('@mediapipe/tasks-vision').then(({ FaceLandmarker }) => {
    const base = new URL(import.meta.env.BASE_URL + 'vendor/portrait-retouch/', location.origin).href;
    return FaceLandmarker.createFromOptions({
      wasmLoaderPath, wasmBinaryPath,
    }, {
      baseOptions: { modelAssetPath: base + 'face_landmarker.task', delegate: 'CPU' },
      runningMode: 'IMAGE',
      numFaces: 1,
      minFaceDetectionConfidence: .55,
    });
  }).catch((error: unknown) => {
    detectorRequest = undefined;
    throw error;
  });
  return detectorRequest;
}

function resize(canvas: HTMLCanvasElement, width: number, height: number) {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
}

function buffer() {
  const canvas = document.createElement('canvas');
  return { canvas, context: canvas.getContext('2d')! };
}

type Regions = NonNullable<ReturnType<typeof portraitRegions>>;
type Ellipse = Regions['underEyes'][number];

function ellipse(ctx: CanvasRenderingContext2D, shape: Ellipse, x: number, y: number) {
  ctx.beginPath();
  ctx.ellipse(shape.x - x, shape.y - y, shape.rx, shape.ry, shape.angle, 0, 2 * Math.PI);
  ctx.fill();
}

function drawUnderEye(ctx: CanvasRenderingContext2D, eye: Ellipse, x: number, y: number, strength: number) {
  ctx.save();
  ctx.translate(eye.x - x, eye.y - y);
  ctx.rotate(eye.angle);
  ctx.scale(eye.rx, eye.ry);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, 'rgba(255, 226, 205, ' + strength * .39 + ')');
  gradient.addColorStop(.45, 'rgba(255, 226, 205, ' + strength * .23 + ')');
  gradient.addColorStop(1, 'rgba(255, 226, 205, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function drawRetouch(
  frame: HTMLCanvasElement, output: HTMLCanvasElement, areas: Regions,
  settings: PortraitRetouch, effect: ReturnType<typeof buffer>, mask: ReturnType<typeof buffer>,
) {
  const { faceWidth, outline, protectedFeatures, underEyes } = areas;
  const feather = Math.max(1, faceWidth * .018);
  const padding = Math.ceil(feather * 4);
  const x = Math.max(0, Math.floor(areas.left) - padding);
  const y = Math.max(0, Math.floor(areas.top) - padding);
  const width = Math.min(output.width, Math.ceil(areas.right) + padding) - x;
  const height = Math.min(output.height, Math.ceil(areas.bottom) + padding) - y;
  if (width < 1 || height < 1) return;

  resize(effect.canvas, width, height);
  resize(mask.canvas, width, height);
  const effectCtx = effect.context;
  const maskCtx = mask.context;
  const sample = () => effectCtx.drawImage(frame, x, y, width, height, 0, 0, width, height);
  effectCtx.clearRect(0, 0, width, height);
  sample();

  effectCtx.save();
  if (settings.smooth) {
    effectCtx.filter = 'blur(' + Math.max(1, faceWidth * .016) + 'px)';
    effectCtx.globalAlpha = settings.smooth * .008;
    sample();
  }
  if (settings.evenTone) {
    effectCtx.globalCompositeOperation = 'color';
    effectCtx.filter = 'blur(' + Math.max(1, faceWidth * .045) + 'px) saturate(0.82)';
    effectCtx.globalAlpha = settings.evenTone * .008;
    sample();
  }
  if (settings.brighten) {
    effectCtx.globalCompositeOperation = 'screen';
    effectCtx.filter = 'none';
    effectCtx.globalAlpha = settings.brighten * .0034;
    effectCtx.fillStyle = '#fff';
    effectCtx.fillRect(0, 0, width, height);
  }
  effectCtx.restore();

  maskCtx.clearRect(0, 0, width, height);
  maskCtx.save();
  maskCtx.filter = 'blur(' + feather + 'px)';
  maskCtx.fillStyle = '#fff';
  maskCtx.beginPath();
  outline.forEach((point, index) => {
    if (index === 0) maskCtx.moveTo(point.x - x, point.y - y);
    else maskCtx.lineTo(point.x - x, point.y - y);
  });
  maskCtx.closePath();
  maskCtx.fill();
  maskCtx.globalCompositeOperation = 'destination-out';
  for (const shape of protectedFeatures) ellipse(maskCtx, shape, x, y);
  maskCtx.restore();

  effectCtx.save();
  effectCtx.globalCompositeOperation = 'destination-in';
  effectCtx.drawImage(mask.canvas, 0, 0);
  effectCtx.restore();
  const out = output.getContext('2d')!;
  out.drawImage(effect.canvas, x, y);

  // Fade under-eye shadows with a local lift, separately from skin smoothing.
  if (settings.darkCircles) {
    effectCtx.clearRect(0, 0, width, height);
    for (const eye of underEyes) drawUnderEye(effectCtx, eye, x, y, settings.darkCircles / 100);
    effectCtx.save();
    effectCtx.globalCompositeOperation = 'destination-in';
    effectCtx.drawImage(mask.canvas, 0, 0);
    effectCtx.restore();
    out.drawImage(effect.canvas, x, y);
  }
}

export async function paintPortraitExportFrames(root: HTMLElement) {
  const painters = Array.from(root.querySelectorAll('video')).flatMap(video => {
    const paint = framePainters.get(video);
    return paint ? [paint] : [];
  });
  if (!painters.length) return;
  // Seeking can finish before Chromium presents the newly decoded frame to canvas.
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  await Promise.all(painters.map(paint => paint(true)));
}

export function usePortraitVideo(
  videoRef: RefObject<HTMLVideoElement>, canvasRef: RefObject<HTMLCanvasElement>,
  settings: PortraitRetouch | undefined, url: string,
) {
  const active = settings?.enabled === true && PORTRAIT_CONTROLS.some(({ key }) => settings[key] > 0);
  const paintRef = useRef<() => void>();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useLayoutEffect(() => {
    const video = videoRef.current;
    const output = canvasRef.current;
    if (!active || !video || !output) return;
    const frame = buffer(), sample = buffer(), effect = buffer(), mask = buffer();
    let detector: FaceLandmarker | undefined;
    let stopped = false;
    let pending = false;
    let callback = 0;
    let analyzedTime = -1;
    let renderedSettings: PortraitRetouch | undefined;
    let areas: Regions | null = null;

    function renderFrame(force = false, mediaTime?: number) {
      if (stopped || !video || !output) return;
      if (!video.videoWidth || video.seeking || video.readyState < 2) {
        if (force) throw new Error('人像美化等不到出镜视频画面，请检查素材能否播放。');
        return;
      }
      const params = settingsRef.current;
      if (!detector || !params?.enabled) return;
      const time = mediaTime ?? video.currentTime;
      if (force || time !== analyzedTime) {
        const renderScale = Math.min(1, 1920 / Math.max(video.videoWidth, video.videoHeight));
        resize(frame.canvas, Math.round(video.videoWidth * renderScale), Math.round(video.videoHeight * renderScale));
        // Freeze one decoded frame for both the base picture and the face treatment.
        frame.context.drawImage(video, 0, 0, frame.canvas.width, frame.canvas.height);
        const detectScale = Math.min(1, 512 / Math.max(frame.canvas.width, frame.canvas.height));
        resize(sample.canvas, Math.round(frame.canvas.width * detectScale), Math.round(frame.canvas.height * detectScale));
        sample.context.drawImage(frame.canvas, 0, 0, sample.canvas.width, sample.canvas.height);
        const result = detector.detect(sample.canvas);
        areas = portraitRegions(result.faceLandmarks[0] ?? [], frame.canvas.width, frame.canvas.height);
        analyzedTime = time;
        renderedSettings = undefined;
      }
      if (params !== renderedSettings) {
        resize(output, frame.canvas.width, frame.canvas.height);
        output.getContext('2d')!.drawImage(frame.canvas, 0, 0);
        if (areas) drawRetouch(frame.canvas, output, areas, params, effect, mask);
        renderedSettings = params;
      }
      output.dataset.portraitStatus = areas ? 'applied' : 'no-face';
      output.dataset.portraitFrame = String(time);
    }

    async function paint(force = false) {
      detector ??= await getDetector().catch(() => {
        throw new Error('无法加载本地人像美化，请刷新工作台再试。');
      });
      renderFrame(force);
    }

    function showOriginalOnError() {
      if (!output || stopped) return;
      delete output.dataset.portraitFrame;
      output.dataset.portraitStatus = 'error';
    }

    function requestPaint() {
      if (pending || stopped) return;
      pending = true;
      void paint().catch(showOriginalOnError).finally(() => { pending = false; });
    }

    function onFrame(_now: number, metadata: VideoFrameCallbackMetadata) {
      if (stopped || !video) return;
      if (detector && output?.dataset.portraitStatus !== 'error') {
        try { renderFrame(false, metadata.mediaTime); } catch { showOriginalOnError(); }
      }
      callback = video.requestVideoFrameCallback(onFrame);
    }

    paintRef.current = requestPaint;
    framePainters.set(video, paint);
    video.addEventListener('loadeddata', requestPaint);
    video.addEventListener('seeked', requestPaint);
    callback = video.requestVideoFrameCallback(onFrame);
    requestPaint();

    return () => {
      stopped = true;
      paintRef.current = undefined;
      framePainters.delete(video);
      video.removeEventListener('loadeddata', requestPaint);
      video.removeEventListener('seeked', requestPaint);
      video.cancelVideoFrameCallback(callback);
      delete output.dataset.portraitFrame;
      delete output.dataset.portraitStatus;
    };
  }, [active, canvasRef, url, videoRef]);

  useLayoutEffect(() => { paintRef.current?.(); }, [settings]);
  return active;
}
