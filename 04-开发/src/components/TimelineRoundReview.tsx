import type { RoundChangeKind, RoundStatus, TimelineRound } from '../engine/timelineRoundReview';
import type { TimelineClip } from '../types';
import { fmtTime } from '../engine/media';

export interface TimelineRoundReviewProps {
  round: TimelineRound;
  status: RoundStatus;
  onSeek: (time: number, id?: string) => void;
  onUndo: () => void;
}

const KIND_LABEL: Record<RoundChangeKind, string> = {
  add: '新增',
  update: '调整',
  remove: '删除',
};

const fmtRange = (c: TimelineClip) => `${fmtTime(c.start)}-${fmtTime(c.start + c.duration)}`;

export function TimelineRoundReview({ round, status, onSeek, onUndo }: TimelineRoundReviewProps) {
  return (
    <details className="round-review">
      <summary>本轮修改 ({round.changes.length})</summary>
      <div className="round-review-list">
        {round.changes.map((c) => {
          const target = c.after ?? c.before!;
          const moved =
            c.kind === 'update' &&
            !!c.before &&
            !!c.after &&
            (c.before.start !== c.after.start || c.before.duration !== c.after.duration);
          const range = moved ? `${fmtRange(c.before!)} → ${fmtRange(c.after!)}` : fmtRange(target);
          return (
            <button
              key={c.id}
              type="button"
              className="tool-btn round-review-item"
              onClick={() => onSeek(target.start, c.after?.id)}
            >
              <span>{KIND_LABEL[c.kind]}</span>
              <span>{target.label}</span>
              <span>{range}</span>
            </button>
          );
        })}
      </div>
      <div className="round-review-footer">
        <button type="button" className="tool-btn" disabled={status !== 'ready'} onClick={onUndo}>
          撤回本轮
        </button>
        {status === 'conflict' && <span>本轮片段已有后续改动，无法整轮撤回</span>}
        {status === 'reverted' && <span>已撤回</span>}
      </div>
    </details>
  );
}
