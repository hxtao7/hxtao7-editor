import { StrictMode, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { MotionPlaybackRange, ProjectState } from './types';
import { motionTimeAt, terminalFadeOutSeconds } from './engine/timelineEditing';
import { paintPortraitExportFrames } from './components/usePortraitVideo';
import { Preview } from './components/Preview';
import { activeVisualClips } from './engine/timelineEditing';
import './styles.css';
import './exportRender.css';

declare global {
  interface Window {
    __exportRenderReady?: boolean;
    __exportRenderError?: string;
    __exportRenderFrame?: (playheadSec: number) => Promise<void>;
  }
}

type GsapTimelineLike = {
  duration(): number;
  repeat(n: number): unknown;
  pause(): unknown;
  seek(t: number, suppress?: boolean): unknown;
};

function nextRaf(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function waitForVideoReady(video: HTMLVideoElement, timeoutMs: number): Promise<void> {
  const hasSrc = Boolean(video.currentSrc || video.getAttribute('src'));
  if (!hasSrc) return;
  if (!video.seeking && video.readyState >= 2) return;

  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.removeEventListener('seeked', onCheck);
      video.removeEventListener('canplay', onCheck);
      video.removeEventListener('loadeddata', onCheck);
      video.removeEventListener('error', finish);
      resolve();
    };
    const onCheck = () => {
      if (!video.seeking && video.readyState >= 2) {
        finish();
      }
    };
    const timer = setTimeout(finish, timeoutMs);
    video.addEventListener('seeked', onCheck);
    video.addEventListener('canplay', onCheck);
    video.addEventListener('loadeddata', onCheck);
    video.addEventListener('error', finish);
    onCheck();
  });
}

async function waitForVisibleVideos(rootEl: HTMLElement, isFirstFrame: boolean): Promise<void> {
  const timeoutMs = isFirstFrame ? 4000 : 2000;
  const videos = Array.from(rootEl.querySelectorAll<HTMLVideoElement>('video.stage-video'));
  const visibleVideos = videos.filter((v) => !v.classList.contains('hidden'));
  await Promise.all(visibleVideos.map((v) => waitForVideoReady(v, timeoutMs)));
}

async function waitForVisibleImages(rootEl: HTMLElement, isFirstFrame: boolean): Promise<void> {
  const timeoutMs = isFirstFrame ? 4000 : 2000;
  const deadline = performance.now() + timeoutMs;

  while (performance.now() < deadline) {
    const stages = Array.from(rootEl.querySelectorAll<HTMLElement>('[data-testid="stage-image-motion"]'));
    if (stages.length === 0) return;
    const allSettled = stages.every((el) => {
      const state = el.getAttribute('data-image-loaded');
      return state === 'loaded' || state === 'error';
    });
    if (allSettled) return;
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function awaitWithTimeout(work: Promise<unknown>, timeoutMs: number): Promise<void> {
  if (timeoutMs <= 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      work.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function waitAndSeekGithubIframe(
  rootEl: HTMLElement,
  clipId: string,
  localTime: number,
  clipDuration: number,
  playbackRange: MotionPlaybackRange | undefined,
  timeoutMs: number,
): Promise<void> {
  const deadline = performance.now() + timeoutMs;

  while (performance.now() < deadline) {
    const iframe = rootEl.querySelector<HTMLIFrameElement>('.stage-gh[data-visual-clip-id="' + CSS.escape(clipId) + '"] iframe');
    if (iframe) {
      try {
        const win = iframe.contentWindow as (Window & {
          __timelines?: { main?: GsapTimelineLike };
          __cardSceneMediaReady?: () => Promise<unknown> | unknown;
        }) | null;
        const docReady = iframe.contentDocument?.readyState === 'complete';
        const tl = win?.__timelines?.main;
        if (docReady && tl) {
          tl.repeat(0);
          tl.pause();
          tl.seek(motionTimeAt(localTime, clipDuration, tl.duration(), playbackRange), false);
          if (typeof win.__cardSceneMediaReady === 'function') {
            const remainingMs = Math.max(250, deadline - performance.now());
            try {
              await awaitWithTimeout(Promise.resolve(win.__cardSceneMediaReady()), remainingMs);
            } catch {
              // ignore media ready errors so export does not stall
            }
          }
          return;
        }
      } catch {
        // ignore transient iframe load state
      }
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

const noop = () => undefined;

function ExportRenderApp() {
  const [project, setProject] = useState<ProjectState | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const firstFrameRef = useRef(true);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const jobId = params.get('jobId')?.trim();
    if (!jobId) {
      window.__exportRenderError = '缺少 jobId 参数';
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/export/jobs/${encodeURIComponent(jobId)}/state`, {
          cache: 'no-store',
        });
        if (!res.ok) {
          window.__exportRenderError = `加载导出项目状态失败（HTTP ${res.status}）`;
          return;
        }
        const data = (await res.json()) as { project?: ProjectState };
        if (!data?.project) {
          window.__exportRenderError = '导出项目状态数据无效';
          return;
        }
        if (!cancelled) {
          setProject(data.project);
        }
      } catch (err) {
        window.__exportRenderError = err instanceof Error ? err.message : '加载导出项目状态异常';
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!project) return;

    window.__exportRenderFrame = async (playheadSec: number) => {
      const isFirst = firstFrameRef.current;
      firstFrameRef.current = false;

      flushSync(() => {
        setPlayhead(playheadSec);
      });

      await nextRaf();

      const rootEl = rootRef.current;
      if (rootEl) {
        await waitForVisibleVideos(rootEl, isFirst);
        await paintPortraitExportFrames(rootEl);
        await waitForVisibleImages(rootEl, isFirst);

        await Promise.all(activeVisualClips(project.clips, playheadSec).flatMap(clip => clip.githubMotion ? [
          waitAndSeekGithubIframe(rootEl, clip.id, Math.max(0, playheadSec - clip.start), clip.duration - terminalFadeOutSeconds(clip),
            clip.githubMotion.playbackRange, isFirst ? 3000 : 1500),
        ] : []));
      }

      await nextRaf();
      await nextRaf();
    };

    window.__exportRenderReady = true;
    return () => {
      window.__exportRenderReady = false;
      delete window.__exportRenderFrame;
    };
  }, [project]);

  if (!project) {
    return <div className="export-render-root" ref={rootRef} />;
  }

  return (
    <div className="export-render-root" ref={rootRef}>
      <Preview
        state={project}
        playhead={playhead}
        playing={false}
        volume={0}
        sourcePreview={null}
        screenPreview={null}
        hideGithub={false}
        onTogglePlay={noop}
        onSeek={noop}
        onVolume={noop}
        onCloseSource={noop}
      />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ExportRenderApp />
  </StrictMode>,
);
