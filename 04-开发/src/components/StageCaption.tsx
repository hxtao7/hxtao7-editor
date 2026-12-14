import { useMemo, type CSSProperties } from 'react';
import { captionParts, type CaptionWord } from '../engine/captionTiming';
import { FEATURED_CAPTION_PRESETS, normalizeCaptionStyle, type CaptionStyle } from '../constants/captionStyles';

function splitEmphasis(text: string, emphasis?: string) {
  const explicit = emphasis?.trim();
  const match = explicit && text.includes(explicit) ? explicit :
    text.match(/《([^《》]{2,10})》/)?.[1] ??
    text.match(/\d[\d,.]*(?:%|％|倍|秒|分钟|小时|万|亿|元)/)?.[0] ??
    text.split(/[，。！？、；：,.!?;:\n]/).map(part => part.trim()).filter(part => part.length > 2 && part.length <= 12).at(-1);
  if (!match || match === text || match.length > 14) return null;
  const index = text.lastIndexOf(match);
  return [text.slice(0,index), match, text.slice(index + match.length)] as const;
}
const clamp = (value: number) => Math.min(1, Math.max(0, value));

export function StageCaption({ text, emphasis, color, style, localTime, duration = 3, aspectRatio, sourceWords, sourceOffset, sourceRate = 1, sample = false }: {
  text: string;
  emphasis?: string;
  color?: string;
  style?: CaptionStyle;
  localTime: number;
  duration?: number;
  aspectRatio: '16:9' | '9:16';
  sample?: boolean;
  sourceWords?: CaptionWord[];
  sourceOffset?: number;
  sourceRate?: number;
}) {
  const settings = normalizeCaptionStyle(style);
  const entrance = clamp(localTime / 0.29);
  const ease = 1 - Math.pow(1 - entrance, 3);
  const pop = 1 - Math.pow(1 - entrance, 2) * Math.cos(entrance * Math.PI * 2.2) * 0.28;
  const isFeatured = FEATURED_CAPTION_PRESETS.some(preset => preset.id === settings.preset);
  const wordMotion = settings.preset === 'reveal-words' || settings.preset === 'follow-words' ? settings.preset : undefined;
  const words = useMemo(() => wordMotion && captionParts(text, duration * sourceRate, wordMotion, sourceWords, sourceOffset),
    [text, duration, wordMotion, sourceWords, sourceOffset, sourceRate]);
  const wordTime = localTime * sourceRate;
  const parts = isFeatured && !wordMotion ? splitEmphasis(text, emphasis) : null;
  const isRise = settings.preset === 'rise' || isFeatured;
  const fontSize = sample ? 17 : (aspectRatio === '9:16' ? 4.4 : 2.55) * settings.scale / 100;
  const variables = {
    color,
    fontSize: String(fontSize) + (sample ? 'px' : 'cqw'),
    ...(sample ? {} : { bottom: settings.bottom + '%' }),
    opacity: isRise ? Math.max(isFeatured ? 0.35 : 0.12, ease) : 1,
    transform: 'translateX(-50%) translateY(' + (isRise ? (1 - ease) * (isFeatured ? 20 : 50) : 0) + '%) scale(' + (settings.preset === 'pop' ? pop : 1) + ')',
    '--caption-sweep': clamp(localTime / Math.max(duration, 0.1)) * 100 + '%',
    '--caption-reveal': clamp((localTime - 0.1) / 0.3) * 100 + '%',
  } as CSSProperties;
  return (
    <div className={'stage-sub caption-' + settings.preset + (parts ? ' has-caption-focus' : '')}
      data-testid={sample ? undefined : 'stage-caption'} data-caption-preset={settings.preset} data-caption-timing={words?.timing} style={variables}>
      {words ? words.parts.map((part, index) => {
        const hidden = wordMotion === 'reveal-words' && wordTime < part.start;
        const active = part.spoken && wordTime >= part.start && wordTime < part.end;
        const age = Math.max(0, wordTime - part.start) / sourceRate;
        const scale = 1 + Math.max(0, 1 - age / .14) * .16;
        return <span key={index} className={'caption-token' + (active ? ' is-active' : '')}
          style={{ visibility: hidden ? 'hidden' : undefined, transform: wordMotion === 'reveal-words' && active ? 'scale(' + scale + ')' : undefined }}>{part.text}</span>;
      }) : parts ? <><span className="caption-lead">{parts[0]}</span><strong className="caption-focus">{parts[1]}</strong><span className="caption-tail">{parts[2]}</span></> : text}
    </div>
  );
}
