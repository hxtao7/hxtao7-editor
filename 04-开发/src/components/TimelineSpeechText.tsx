
import { useMemo, useState } from 'react';
import type { TimelineClip } from '../types';
import { fmtTime } from '../engine/media';
import { canAnchorEffect, type SpeechAnchor, type SpeechToken } from '../engine/speechAnchors';

interface Props {
  tokens: SpeechToken[];
  clips: TimelineClip[];
  selectedIds: string[];
  onSeek: (time: number) => void;
  onBind: (anchor: SpeechAnchor | null) => void;
}

const anchorKey = (anchor: SpeechAnchor) => JSON.stringify([anchor.speechClipId, anchor.assetId, anchor.sourceTime]);

export function TimelineSpeechText({ tokens, clips, selectedIds, onSeek, onBind }: Props) {
  const [open, setOpen] = useState(false);
  const [wordId, setWordId] = useState<string | null>(null);
  const word = open && tokens.find(token => token.id === wordId);
  const boundKeys = useMemo(() => new Set(clips.flatMap(clip => clip.speechAnchor ? [anchorKey(clip.speechAnchor)] : [])), [clips]);
  const selected = open ? clips.filter(clip => selectedIds.includes(clip.id) && canAnchorEffect(clip)) : [];
  const linked = selected.filter(clip => clip.speechAnchor);
  const selectedLink = linked.at(-1)?.speechAnchor;
  const anchorPresent = selectedLink && tokens.some(token => token.anchor && anchorKey(token.anchor) === anchorKey(selectedLink));
  const hasAudio = selected.some(clip => clip.track === 'voiceover' && !clip.audioEffect);
  const hasBindableSelection = word && word.anchor && selected.some(clip => clip.id !== word.anchor?.speechClipId);

  return (
    <details className="timeline-speech" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>口播文字</summary>
      {open && (tokens.length ? (
        <>
          <div className="timeline-speech-text" aria-label="口播文字与时间">
            {tokens.map(token => (
              <button key={token.id} type="button" className="timeline-speech-word"
                aria-pressed={token.id === wordId}
                data-bound={token.anchor && boundKeys.has(anchorKey(token.anchor)) ? true : undefined}
                title={fmtTime(token.at) + (token.anchor ? '' : ' · 字幕段落定位')}
                onClick={() => { setWordId(token.id); onSeek(token.at); }}>{token.text}</button>
            ))}
          </div>
          <div className="timeline-speech-actions">
            {word && <span>{fmtTime(word.at)}{!word.anchor && ' · 字幕段落定位'}</span>}
            {hasBindableSelection && word && word.anchor ? (
              <button type="button" className="tool-btn" onClick={() => { if (word.anchor) onBind(word.anchor); }}>
                {hasAudio ? '绑定选中片段（音频作为音效）' : '绑定选中动效或音效'}
              </button>
            ) : <span>点词定位，选中动效或音效后可绑定</span>}
            {linked.length > 0 && (
              <>
                <span>{anchorPresent ? '已绑定' : '当前找不到原词'}「{selectedLink?.text}」</span>
                <button type="button" className="tool-btn" onClick={() => onBind(null)}>解除绑定</button>
              </>
            )}
          </div>
        </>
      ) : <div className="timeline-import-note">导入口播并完成识别后，这里会显示可定位的文字。</div>)}
    </details>
  );
}

