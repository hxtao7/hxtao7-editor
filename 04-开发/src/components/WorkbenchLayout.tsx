import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from 'lucide-react';
import './workbenchLayout.css';

const NARROW_MAX_WIDTH = 960;
const MIN_MEDIA_WIDTH = 180;
const MAX_MEDIA_WIDTH = 520;
const MIN_CENTER_WIDTH = 340;
const NARROW_MEDIA_QUERY = `(max-width: ${NARROW_MAX_WIDTH}px)`;

function detectInitialNarrow(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    const mql = window.matchMedia(NARROW_MEDIA_QUERY);
    if (mql.matches) return true;
  }
  return window.innerWidth > 0 && window.innerWidth <= NARROW_MAX_WIDTH;
}

export function WorkbenchLayout({
  left,
  center,
  right,
}: {
  left: ReactNode;
  center: ReactNode;
  right: ReactNode;
}) {
  const [isNarrow, setIsNarrow] = useState<boolean>(detectInitialNarrow);
  const [desktopLeftOpen, setDesktopLeftOpen] = useState(true);
  const [mediaWidth, setMediaWidth] = useState(270);
  const mediaDrag = useRef<{ pointerId: number; startX: number; width: number; maximum: number } | null>(null);
  const changeMediaWidth = (width: number, maximum: number) => {
    setMediaWidth(Math.round(Math.max(MIN_MEDIA_WIDTH, Math.min(MAX_MEDIA_WIDTH, maximum, width))));
  };

  const [desktopRightOpen, setDesktopRightOpen] = useState(true);
  const [narrowActiveDrawer, setNarrowActiveDrawer] = useState<'left' | 'right' | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const mql = typeof window.matchMedia === 'function' ? window.matchMedia(NARROW_MEDIA_QUERY) : null;

    const syncViewport = (matchesFromEvent?: boolean) => {
      const nextNarrow =
        typeof matchesFromEvent === 'boolean'
          ? matchesFromEvent
          : (mql ? mql.matches : false) || (window.innerWidth > 0 && window.innerWidth <= NARROW_MAX_WIDTH);

      setIsNarrow((prev) => {
        if (prev !== nextNarrow && nextNarrow) {
          setNarrowActiveDrawer(null);
        }
        return nextNarrow;
      });
    };

    syncViewport();

    const handleMqlChange = (e: MediaQueryListEvent) => syncViewport(e.matches);
    const handleResize = () => syncViewport();

    if (mql) {
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', handleMqlChange);
      } else if (typeof mql.addListener === 'function') {
        mql.addListener(handleMqlChange);
      }
    }
    window.addEventListener('resize', handleResize);

    return () => {
      if (mql) {
        if (typeof mql.removeEventListener === 'function') {
          mql.removeEventListener('change', handleMqlChange);
        } else if (typeof mql.removeListener === 'function') {
          mql.removeListener(handleMqlChange);
        }
      }
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  const leftOpen = isNarrow ? narrowActiveDrawer === 'left' : desktopLeftOpen;
  const hasInspector = right != null;
  const rightOpen = hasInspector && (isNarrow ? narrowActiveDrawer === 'right' : desktopRightOpen);
  const drawerOpen = isNarrow && (leftOpen || rightOpen);

  const closeNarrowDrawer = useCallback(() => {
    setNarrowActiveDrawer(null);
  }, []);

  useEffect(() => {
    if (!isNarrow || narrowActiveDrawer === null || typeof window === 'undefined') return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNarrowActiveDrawer(null);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isNarrow, narrowActiveDrawer]);

  const toggleLeft = () => {
    if (isNarrow) {
      setNarrowActiveDrawer((cur) => (cur === 'left' ? null : 'left'));
    } else {
      setDesktopLeftOpen((open) => !open);
    }
  };

  const toggleRight = () => {
    if (isNarrow) {
      setNarrowActiveDrawer((cur) => (cur === 'right' ? null : 'right'));
    } else {
      setDesktopRightOpen((open) => !open);
    }
  };

  return (
    <div
      className={
        'workbench-layout' +
        (isNarrow ? ' is-narrow' : ' is-desktop') +
        (leftOpen ? ' left-open' : ' left-collapsed') +
        (rightOpen ? ' right-open' : ' right-collapsed')
      }
      style={{ '--wb-media-width': mediaWidth + 'px', '--wb-center-min-width': MIN_CENTER_WIDTH + 'px' } as CSSProperties}
      data-testid="workbench-layout"
      data-viewport={isNarrow ? 'narrow' : 'desktop'}
    >
      <div className="wb-bar" role="toolbar" aria-label="侧栏显示控制">
        <button
          type="button"
          className={'wb-toggle-btn' + (leftOpen ? ' is-open' : '')}
          aria-expanded={leftOpen}
          aria-controls="wb-media-sidebar"
          data-testid="toggle-media-sidebar"
          onClick={toggleLeft}
        >
          {leftOpen ? <PanelLeftClose size={14} aria-hidden="true" /> : <PanelLeftOpen size={14} aria-hidden="true" />}
          <span>{leftOpen ? '收起素材' : '素材'}</span>
        </button>
        {hasInspector && <button
          type="button"
          className={'wb-toggle-btn' + (rightOpen ? ' is-open' : '')}
          aria-expanded={rightOpen}
          aria-controls="wb-inspector-sidebar"
          data-testid="toggle-inspector-sidebar"
          onClick={toggleRight}
        >
          <span>{rightOpen ? '收起片段属性' : '片段属性'}</span>
          {rightOpen ? <PanelRightClose size={14} aria-hidden="true" /> : <PanelRightOpen size={14} aria-hidden="true" />}
        </button>}
      </div>

      <div className="wb-body">
        {drawerOpen && (
          <div
            className="wb-backdrop"
            data-testid="sidebar-backdrop"
            aria-hidden="true"
            onClick={closeNarrowDrawer}
          />
        )}

        <div
          id="wb-media-sidebar"
          className={'wb-sidebar wb-sidebar-left' + (leftOpen ? ' is-open' : ' is-collapsed')}
          data-testid="media-sidebar-slot"
          aria-hidden={!leftOpen}
        >
          {left}
        </div>

        {!isNarrow && leftOpen && (
          <div className="wb-media-splitter" data-testid="media-sidebar-splitter"
            role="separator" aria-label="调整素材栏与剪辑区域宽度" aria-orientation="vertical"
            aria-controls="wb-media-sidebar" tabIndex={0} title="左右拖动，调整素材栏宽度"
            onPointerDown={event => {
              if (!event.isPrimary || event.button !== 0) return;
              const handle = event.currentTarget;
              const width = handle.previousElementSibling?.getBoundingClientRect().width ?? mediaWidth;
              const centerWidth = handle.nextElementSibling?.getBoundingClientRect().width ?? MIN_CENTER_WIDTH;
              mediaDrag.current = { pointerId: event.pointerId, startX: event.clientX, width,
                maximum: width + centerWidth - MIN_CENTER_WIDTH };
              handle.setPointerCapture(event.pointerId);
              event.preventDefault();
            }}
            onPointerMove={event => {
              const drag = mediaDrag.current;
              if (drag?.pointerId === event.pointerId) {
                changeMediaWidth(drag.width + event.clientX - drag.startX, drag.maximum);
              }
            }}
            onLostPointerCapture={event => {
              if (mediaDrag.current?.pointerId === event.pointerId) mediaDrag.current = null;
            }}
            onKeyDown={event => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              const handle = event.currentTarget;
              const width = handle.previousElementSibling?.getBoundingClientRect().width ?? mediaWidth;
              const centerWidth = handle.nextElementSibling?.getBoundingClientRect().width ?? MIN_CENTER_WIDTH;
              changeMediaWidth(width + (event.key === 'ArrowRight' ? 24 : -24), width + centerWidth - MIN_CENTER_WIDTH);
              event.preventDefault();
            }}
          ><span /></div>
        )}

        <div className="wb-center-slot" data-testid="workbench-center-slot">
          {center}
        </div>

        {hasInspector && <div
          id="wb-inspector-sidebar"
          className={'wb-sidebar wb-sidebar-right' + (rightOpen ? ' is-open' : ' is-collapsed')}
          data-testid="inspector-sidebar-slot"
          aria-hidden={!rightOpen}
        >
          {right}
        </div>}
      </div>
    </div>
  );
}
