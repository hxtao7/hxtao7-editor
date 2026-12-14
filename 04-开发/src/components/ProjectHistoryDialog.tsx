import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Clock, FolderOpen, Loader2, RefreshCw, X } from 'lucide-react';
import type { ProjectState } from '../types';
import {
  listProjectHistory,
  loadProjectFromHistory,
  type ProjectHistoryEntry,
} from '../engine/projectHistory';

function formatSavedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function ProjectHistoryDialog({
  activeId,
  onOpen,
  onClose,
}: {
  activeId?: string;
  onOpen: (project: ProjectState) => Promise<void>;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const mountedRef = useRef(true);
  const listAbortRef = useRef<AbortController | null>(null);
  const openAbortRef = useRef<AbortController | null>(null);
  const listEpochRef = useRef(0);
  const openingRef = useRef(false);

  const [entries, setEntries] = useState<ProjectHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  const abortAll = useCallback(() => {
    listEpochRef.current += 1;
    listAbortRef.current?.abort();
    listAbortRef.current = null;
    openAbortRef.current?.abort();
    openAbortRef.current = null;
    openingRef.current = false;
  }, []);

  const handleRequestClose = useCallback(() => {
    abortAll();
    const el = dialogRef.current;
    if (el?.open && typeof el.close === 'function') {
      try {
        el.close();
      } catch {
        /* ignore */
      }
    }
    onClose();
  }, [abortAll, onClose]);

  const fetchEntries = useCallback(async () => {
    const epoch = ++listEpochRef.current;
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;

    setLoading(true);
    setError(null);
    setOpenError(null);

    try {
      const list = await listProjectHistory(controller.signal);
      if (!mountedRef.current || controller.signal.aborted || epoch !== listEpochRef.current) return;
      setEntries(list);
    } catch (err) {
      if (!mountedRef.current || controller.signal.aborted || epoch !== listEpochRef.current) return;
      if (err instanceof Error && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : '加载项目历史失败');
    } finally {
      if (listAbortRef.current === controller) {
        listAbortRef.current = null;
      }
      if (mountedRef.current && epoch === listEpochRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const el = dialogRef.current;
    if (el && !el.open) {
      if (typeof el.showModal === 'function') {
        try {
          el.showModal();
        } catch {
          el.setAttribute('open', '');
        }
      } else {
        el.setAttribute('open', '');
      }
    }
    void fetchEntries();

    return () => {
      mountedRef.current = false;
      abortAll();
      if (el?.open && typeof el.close === 'function') {
        try {
          el.close();
        } catch {
          /* ignore */
        }
      }
    };
  }, [abortAll, fetchEntries]);

  const handleSelectEntry = async (entry: ProjectHistoryEntry) => {
    if (openingRef.current || entry.id === activeId) return;
    openingRef.current = true;
    setOpeningId(entry.id);
    setOpenError(null);

    openAbortRef.current?.abort();
    const controller = new AbortController();
    openAbortRef.current = controller;

    try {
      const project = await loadProjectFromHistory(entry.id, controller.signal);
      if (!mountedRef.current || controller.signal.aborted) return;
      await onOpen(project);
      if (!mountedRef.current || controller.signal.aborted) return;
      handleRequestClose();
    } catch (err) {
      if (!mountedRef.current || controller.signal.aborted) return;
      if (err instanceof Error && err.name === 'AbortError') return;
      setOpenError(err instanceof Error ? err.message : '打开历史项目失败，请重试。');
    } finally {
      if (openAbortRef.current === controller) {
        openAbortRef.current = null;
      }
      openingRef.current = false;
      if (mountedRef.current) {
        setOpeningId(null);
      }
    }
  };

  return (
    <dialog
      ref={dialogRef}
      data-testid="project-history-dialog"
      aria-label="项目历史"
      onCancel={(e) => {
        e.preventDefault();
        handleRequestClose();
      }}
      style={{
        width: 'min(520px, 94vw)',
        maxWidth: '94vw',
        maxHeight: '80vh',
        padding: 0,
        margin: 'auto',
        border: '1px solid var(--line)',
        borderRadius: 12,
        background: 'var(--panel)',
        color: 'var(--text)',
        boxShadow: '0 18px 48px rgba(0, 0, 0, 0.55)',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          maxHeight: '80vh',
          width: '100%',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '12px 14px',
            borderBottom: '1px solid var(--line)',
            background: 'var(--panel2)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14 }}>
            <Clock size={16} />
            <span>项目历史</span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={handleRequestClose}
            aria-label="关闭项目历史"
          >
            <X size={15} /> 关闭
          </button>
        </div>

        <div
          style={{
            padding: 14,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            flex: 1,
            minHeight: 0,
          }}
        >
          {openError && (
            <div className="heygen-state error" role="alert">
              <AlertCircle size={16} />
              <span className="heygen-error-text">{openError}</span>
            </div>
          )}

          {loading && (
            <div className="heygen-state loading">
              <Loader2 size={16} className="spin" />
              <span>正在加载项目历史…</span>
            </div>
          )}

          {!loading && error && (
            <div className="heygen-state error" role="alert">
              <AlertCircle size={16} />
              <span className="heygen-error-text">{error}</span>
              <button
                type="button"
                className="mini-btn"
                disabled={openingId !== null}
                onClick={() => void fetchEntries()}
              >
                <RefreshCw size={13} /> 重试
              </button>
            </div>
          )}

          {!loading && !error && entries.length === 0 && (
            <div className="heygen-state empty">
              <span>暂无已保存的历史项目。</span>
              <button
                type="button"
                className="mini-btn"
                disabled={openingId !== null}
                onClick={() => void fetchEntries()}
              >
                <RefreshCw size={13} /> 刷新
              </button>
            </div>
          )}

          {!loading && !error && entries.length > 0 && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                overflowY: 'auto',
                maxHeight: '52vh',
                paddingRight: 2,
              }}
            >
              {entries.map((entry) => {
                const isCurrent = Boolean(activeId && entry.id === activeId);
                const isOpeningThis = openingId === entry.id;
                const isDisabled = isCurrent || openingId !== null;

                return (
                  <button
                    key={entry.id}
                    type="button"
                    data-testid="project-history-entry"
                    disabled={isDisabled}
                    onClick={() => void handleSelectEntry(entry)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      width: '100%',
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: 8,
                      border: `1px solid ${isCurrent ? 'var(--orange)' : 'var(--line)'}`,
                      background: 'var(--panel2)',
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <span
                          style={{
                            fontWeight: 600,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {entry.name || '未命名项目'}
                        </span>
                        {isCurrent && (
                          <span className="demo-badge small" style={{ flexShrink: 0 }}>
                            当前项目
                          </span>
                        )}
                      </div>
                      <span style={{ fontSize: 12, color: 'var(--dim)', fontVariantNumeric: 'tabular-nums' }}>
                        {formatSavedAt(entry.savedAt)} · {entry.clipCount} 个片段
                      </span>
                    </div>

                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: 12,
                        color: isCurrent ? 'var(--dim)' : 'var(--orange)',
                        fontWeight: 600,
                        flexShrink: 0,
                      }}
                    >
                      {isOpeningThis ? (
                        <>
                          <Loader2 size={13} className="spin" /> 打开中…
                        </>
                      ) : isCurrent ? (
                        '已打开'
                      ) : (
                        <>
                          <FolderOpen size={13} /> 打开
                        </>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 8,
            padding: '10px 14px',
            borderTop: '1px solid var(--line)',
            background: 'var(--panel2)',
            flexShrink: 0,
          }}
        >
          {!loading && !error && entries.length > 0 && (
            <button
              type="button"
              className="mini-btn"
              disabled={openingId !== null}
              onClick={() => void fetchEntries()}
              style={{ marginRight: 'auto' }}
            >
              <RefreshCw size={13} /> 刷新列表
            </button>
          )}
          <button type="button" className="mini-btn" onClick={handleRequestClose}>
            取消
          </button>
        </div>
      </div>
    </dialog>
  );
}
