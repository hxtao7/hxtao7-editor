import { useEffect, useRef, useState, type ReactNode } from 'react';

const AUDIO_CLAIM_EVENT = 'template-demo-audio-claim';

export interface TemplateDemoVideoProps {
  src: string;
  title: string;
  testId: string;
  fallback: ReactNode;
  className?: string;
}

/**
 * 模板卡片内置真实样片播放器：
 * 进入可视区域时静音循环自动播放（尊重 prefers-reduced-motion），滑出或收起时暂停/卸载；
 * 提供原生播放/暂停与全屏控制，点击视频区域不会误触打开编辑器；样片缺失时降级为原图形。
 */
export function TemplateDemoVideo({ src, title, testId, fallback, className = 'preset-thumb preset-thumb-demo' }: TemplateDemoVideoProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [isVisible, setIsVisible] = useState(false);
  const hasError = failedSrc === src;

  useEffect(() => {
    if (hasError) return;
    const container = containerRef.current;
    if (!container || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setIsVisible(Boolean(entry?.isIntersecting));
      },
      { threshold: 0.2 },
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, [hasError]);

  useEffect(() => {
    if (hasError) return;
    const video = videoRef.current;
    if (!video) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (isVisible && !prefersReducedMotion) {
      video.muted = true;
      void video.play().catch(() => {
        // 浏览器自动播放策略拦截时保持静音待命，用户可手动点击播放
      });
    } else {
      video.pause();
    }
  }, [hasError, isVisible, src]);

  useEffect(() => {
    const onAudioClaim = (event: Event) => {
      const customEvent = event as CustomEvent<string>;
      if (customEvent.detail !== testId && videoRef.current) {
        videoRef.current.muted = true;
      }
    };
    window.addEventListener(AUDIO_CLAIM_EVENT, onAudioClaim);
    return () => {
      window.removeEventListener(AUDIO_CLAIM_EVENT, onAudioClaim);
    };
  }, [testId]);

  useEffect(() => {
    return () => {
      videoRef.current?.pause();
    };
  }, []);

  const handleVolumeChange = () => {
    const video = videoRef.current;
    if (video && !video.muted && !video.paused) {
      window.dispatchEvent(new CustomEvent<string>(AUDIO_CLAIM_EVENT, { detail: testId }));
    }
  };

  return (
    <div
      ref={containerRef}
      className={`${className}${hasError ? ' is-fallback' : ''}`}
      data-testid={testId}
    >
      {hasError ? (
        <div className="template-demo-fallback" aria-label={`${title} 示例视频暂不可用`}>
          {fallback}
          <span className="template-demo-fallback-hint">示例视频未就绪</span>
        </div>
      ) : (
        <video
          key={src}
          ref={videoRef}
          className="template-demo-video"
          src={src}
          muted
          playsInline
          loop
          controls
          preload="metadata"
          aria-label={`${title} 效果示例视频`}
          onError={() => setFailedSrc(src)}
          onVolumeChange={handleVolumeChange}
        />
      )}
    </div>
  );
}
