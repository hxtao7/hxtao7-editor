import { AlertCircle, Loader2, RefreshCw, UserRound, X } from 'lucide-react';
import type { HeygenAvatarItem } from '../engine/heygenClient';

interface HeygenModalProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  avatars: HeygenAvatarItem[];
  hasMore: boolean;
  onRetry: () => void;
  onClose: () => void;
}

export function HeygenModal({ open, loading, error, avatars, hasMore, onRetry, onClose }: HeygenModalProps) {
  if (!open) return null;

  return (
    <div className="heygen-backdrop" data-testid="heygen-modal" role="dialog" aria-modal="true" aria-label="HeyGen 私有数字人形象">
      <div className="heygen-modal">
        <div className="heygen-head">
          <div className="heygen-title">
            <UserRound size={16} />
            <span>HeyGen 私有数字人形象（只读）</span>
          </div>
          <button className="icon-btn" onClick={onClose} data-testid="heygen-modal-close">
            <X size={15} /> 关闭
          </button>
        </div>

        <div className="heygen-body">
          {loading && (
            <div className="heygen-state loading" data-testid="heygen-loading">
              <Loader2 size={16} className="spin" />
              <span>正在查询 HeyGen 私有形象列表…</span>
            </div>
          )}

          {!loading && error && (
            <div className="heygen-state error" data-testid="heygen-error">
              <AlertCircle size={16} />
              <span className="heygen-error-text">{error}</span>
              <button className="mini-btn" onClick={onRetry} data-testid="heygen-retry">
                <RefreshCw size={13} /> 重试
              </button>
            </div>
          )}

          {!loading && !error && avatars.length === 0 && (
            <div className="heygen-state empty" data-testid="heygen-empty">
              <span>当前 HeyGen 账户暂无私有数字人形象。</span>
              <button className="mini-btn" onClick={onRetry} data-testid="heygen-retry">
                <RefreshCw size={13} /> 刷新
              </button>
            </div>
          )}

          {!loading && !error && avatars.length > 0 && (
            <>
              <ul className="heygen-list" data-testid="heygen-list">
                {avatars.map((avatar) => (
                  <li key={avatar.id} className="heygen-item" data-testid="heygen-avatar-item">
                    <div className="heygen-item-main">
                      <span className="heygen-item-name">{avatar.name}</span>
                      <span className="heygen-item-meta">
                        ID: {avatar.id} · 造型数: {avatar.looksCount}
                      </span>
                    </div>
                    <span className="heygen-status">{avatar.status}</span>
                  </li>
                ))}
              </ul>
              {hasMore && (
                <div className="heygen-more-note" data-testid="heygen-has-more">
                  当前仅显示首批私有形象（最多 50 个），账户中还有更多形象。
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
