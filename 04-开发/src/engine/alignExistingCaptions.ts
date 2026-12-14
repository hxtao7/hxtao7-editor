import type { MediaAsset, ProjectState, TimelineClip, WholeFilmAlignmentIssue } from '../types';
import { matchCaptionSourceRange, type CaptionWord } from './captionTiming';
import { resolveCameraAsset } from './exportClient';
import { resolveVoiceoverAsset } from './voiceoverExport';
import { fmtTime } from './media';
import { isReplaceableAiClip } from './projectState';

const round = (n: number) => Math.round(n * 1000) / 1000;

export interface TimedTranscriptSpan {
  start: number;
  end: number;
  text: string;
}

export interface AlignmentResult {
  clips: TimelineClip[];
  receipts: string[];
  unresolved: number;
  alignedCount: number;
  voiceFixedCount: number;
  issues: WholeFilmAlignmentIssue[];
  embeddedCaptionRisk: boolean;
}

function parseStamp(raw: string): number {
  const parts = raw.replace(',', '.').split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return NaN;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return NaN;
}

/** 解析形如 [00:28.5–00:31.2] 文案 或 00:28.5-00:31.2 文案 的可靠时间戳转写 */
export function parseTimestampedTranscript(text?: string): TimedTranscriptSpan[] {
  if (!text || !text.trim()) return [];
  const spans: TimedTranscriptSpan[] = [];
  const lineRe = /^\s*[\[(【]?\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*(?:[-–—~]|->|至|到)\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*[\])】]?\s*(.+?)\s*$/;
  for (const rawLine of text.split(/\r?\n/)) {
    const match = lineRe.exec(rawLine);
    if (!match) continue;
    const start = parseStamp(match[1]);
    const end = parseStamp(match[2]);
    const body = match[3].trim();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start + 0.05 || !body) continue;
    spans.push({ start: round(start), end: round(end), text: body });
  }
  return spans.sort((a, b) => a.start - b.start);
}

function spansToWords(spans: TimedTranscriptSpan[]): CaptionWord[] {
  const words: CaptionWord[] = [];
  for (const span of spans) {
    const tokens = span.text.match(/[a-zA-Z0-9]+(?:[.,][a-zA-Z0-9]+)*|[\p{L}\p{N}]/gu) ?? [];
    if (!tokens.length) continue;
    const step = (span.end - span.start) / tokens.length;
    tokens.forEach((tok, idx) => {
      words.push({
        text: tok,
        start: round(span.start + step * idx),
        end: round(span.start + step * (idx + 1)),
      });
    });
  }
  return words;
}

const CN_DIGIT: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
const CN_UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 };

function chineseNumeralToDigits(raw: string): string {
  if (/^[零〇一二两兩三四五六七八九]+$/.test(raw)) {
    return Array.from(raw).map((c) => String(CN_DIGIT[c])).join('');
  }
  let total = 0;
  let section = 0;
  let current = 0;
  for (const ch of raw) {
    if (ch in CN_DIGIT) {
      current = CN_DIGIT[ch];
    } else if (ch in CN_UNIT) {
      const unit = CN_UNIT[ch];
      if (unit === 10000) {
        section = (section + current) * unit;
        total += section;
        section = 0;
        current = 0;
      } else {
        const factor = current === 0 && unit === 10 && section === 0 ? 1 : current;
        section += factor * unit;
        current = 0;
      }
    }
  }
  return String(total + section + current);
}

function normalizeText(text: string, foldNumerals = false): string {
  let out = text.normalize('NFKC').toLowerCase();
  if (foldNumerals) {
    out = out.replace(/[零〇一二两兩三四五六七八九十百千万]+(?:点[零〇一二三四五六七八九]+)?/g, (seq) => {
      const [intPart, fracPart] = seq.split('点');
      const intStr = chineseNumeralToDigits(intPart);
      if (!fracPart) return intStr;
      return intStr + '.' + Array.from(fracPart).map((c) => String(CN_DIGIT[c] ?? c)).join('');
    });
  }
  return out.replace(/[^\p{L}\p{N}]/gu, '');
}

interface TimedChar {
  char: string;
  start: number;
  end: number;
}

function buildTimedChars(words: CaptionWord[], low: number, high: number, foldNumerals = false): TimedChar[] {
  const out: TimedChar[] = [];
  for (const word of words) {
    if (word.end < low - 0.05 || word.start > high + 0.05) continue;
    const chars = Array.from(normalizeText(word.text, foldNumerals));
    if (!chars.length) continue;
    const step = (word.end - word.start) / chars.length;
    for (let i = 0; i < chars.length; i++) {
      out.push({
        char: chars[i],
        start: word.start + step * i,
        end: word.start + step * (i + 1),
      });
    }
  }
  return out;
}

function lcsLength(a: string[], b: string[]): number {
  const m = a.length;
  const n = b.length;
  if (!m || !n) return 0;
  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  for (let i = 1; i <= m; i++) {
    curr.fill(0);
    for (let j = 1; j <= n; j++) {
      curr[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], curr[j - 1]);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

interface VoiceCandidate {
  start: number;
  end: number;
  tier: 1 | 2 | 3;
  similarity: number;
  distance: number;
  voiceClipId: string;
}

function searchInWords(
  text: string,
  words: CaptionWord[],
  voiceClip: TimelineClip,
  captionStart: number,
  maxDriftSec: number,
): VoiceCandidate[] {
  const offset = voiceClip.sourceStart ?? 0;
  const low = offset;
  const high = offset + voiceClip.duration;
  const nearSource = captionStart - voiceClip.start + offset;
  const results: VoiceCandidate[] = [];

  // Tier 1: exact normalized match via captionTiming (first within ±4s, then wider across clip)
  const exactNear = matchCaptionSourceRange(text, words, nearSource, Math.min(4, maxDriftSec), low, high);
  if (exactNear) {
    const start = round(Math.max(voiceClip.start, voiceClip.start + exactNear.start - offset));
    const end = round(Math.min(voiceClip.start + voiceClip.duration, voiceClip.start + exactNear.end - offset));
    if (end - start >= 0.25) {
      results.push({ start, end, tier: 1, similarity: 1, distance: Math.abs(start - captionStart), voiceClipId: voiceClip.id });
    }
  }

  // Tier 1 wide & Tier 2 numeral-normalized search across entire voice clip window
  for (const fold of [false, true] as const) {
    const tier: 1 | 2 = fold ? 2 : 1;
    if (tier === 1 && results.length > 0) continue;
    const phrase = normalizeText(text, fold);
    const phraseChars = Array.from(phrase);
    if (phraseChars.length < 2) continue;
    const timed = buildTimedChars(words, low, high, fold);
    if (timed.length < phraseChars.length) continue;
    const source = timed.map((item) => item.char).join('');
    let pos = source.indexOf(phrase);
    while (pos >= 0) {
      const idx = Array.from(source.slice(0, pos)).length;
      const first = timed[idx];
      const last = timed[idx + phraseChars.length - 1];
      if (first && last) {
        const start = round(Math.max(voiceClip.start, voiceClip.start + first.start - offset));
        const end = round(Math.min(voiceClip.start + voiceClip.duration, voiceClip.start + last.end - offset));
        const distance = Math.abs(start - captionStart);
        if (end - start >= 0.25 && distance <= maxDriftSec) {
          results.push({ start, end, tier, similarity: 1, distance, voiceClipId: voiceClip.id });
        }
      }
      pos = source.indexOf(phrase, pos + 1);
    }
    if (results.length > 0) break;
  }

  if (results.length > 0) return results;

  // Tier 3: bounded fuzzy match (for minor Chinese ASR homophone/filler differences, len >= 4)
  const phraseChars = Array.from(normalizeText(text, true));
  if (phraseChars.length < 4 || phraseChars.length > 48) return [];
  const timed = buildTimedChars(words, low, high, true);
  if (timed.length < 4) return [];
  const phraseSet = new Set(phraseChars);
  const winLen = phraseChars.length;
  const fuzzyHits: VoiceCandidate[] = [];
  for (let i = 0; i <= timed.length - Math.max(3, Math.floor(winLen * 0.8)); i++) {
    const first = timed[i];
    const startEst = voiceClip.start + first.start - offset;
    if (Math.abs(startEst - captionStart) > maxDriftSec) continue;
    if (!phraseSet.has(first.char) && i + 1 < timed.length && !phraseSet.has(timed[i + 1].char)) continue;
    const endIdx = Math.min(timed.length - 1, i + winLen - 1);
    const slice = timed.slice(i, endIdx + 1).map((c) => c.char);
    const lcs = lcsLength(phraseChars, slice);
    const sim = (2 * lcs) / (phraseChars.length + slice.length);
    if (sim >= 0.78) {
      const last = timed[endIdx];
      const start = round(Math.max(voiceClip.start, voiceClip.start + first.start - offset));
      const end = round(Math.min(voiceClip.start + voiceClip.duration, voiceClip.start + last.end - offset));
      if (end - start >= 0.3) {
        fuzzyHits.push({ start, end, tier: 3, similarity: sim, distance: Math.abs(start - captionStart), voiceClipId: voiceClip.id });
      }
    }
  }
  if (!fuzzyHits.length) return [];
  // Keep local peak per cluster (within 0.6s)
  fuzzyHits.sort((a, b) => b.similarity - a.similarity || a.distance - b.distance);
  const deduped: VoiceCandidate[] = [];
  for (const hit of fuzzyHits) {
    if (!deduped.some((kept) => Math.abs(kept.start - hit.start) < 0.6)) deduped.push(hit);
  }
  return deduped.slice(0, 3);
}

function resolveWordsForVoiceClip(
  state: ProjectState,
  clip: TimelineClip,
  asset: MediaAsset | undefined,
): { words: CaptionWord[]; precision: 'word' | 'segment' | 'none' } {
  if (asset?.sourceWords?.length) {
    return { words: asset.sourceWords, precision: 'word' };
  }
  if (asset?.sourceTranscript) {
    const spans = parseTimestampedTranscript(asset.sourceTranscript);
    if (spans.length) return { words: spansToWords(spans), precision: 'segment' };
  }
  const role = clip.track === 'camera' ? 'camera' : 'voiceover';
  const roleAssets = state.assets.filter((a) => a.role === role);
  const roleTranscript = state.transcripts?.[role];
  if (roleTranscript && (!asset || roleAssets.length <= 1)) {
    const spans = parseTimestampedTranscript(roleTranscript);
    if (spans.length) return { words: spansToWords(spans), precision: 'segment' };
  }
  return { words: [], precision: 'none' };
}

function hasSpokenWordsInSourceRange(words: CaptionWord[], start: number, end: number): boolean {
  return words.some((w) => w.end > start + 0.03 && w.start < end - 0.03);
}

export function detectEmbeddedCaptionRisk(state: ProjectState): boolean {
  const pattern = /内嵌字幕|硬字幕|自带字幕|烧录字幕|画面字幕|burned[- ]?in/i;
  if (state.agentRequirements && pattern.test(state.agentRequirements)) return true;
  if (state.assets.some((a) => a.role === 'camera' && (pattern.test(a.name) || pattern.test(a.fileName)))) return true;
  if (state.messages.slice(-8).some((m) => m.role === 'user' && pattern.test(m.text))) return true;
  return false;
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number, tol = 0.01): boolean {
  return Math.min(aEnd, bEnd) - Math.max(aStart, bStart) > tol;
}

/**
 * 第一阶段（确定性对齐）：
 * 基于现有主音、人声区间与可靠的时间戳转写修复可确定的音画/字幕错位；
 * 严格保留受保护的手调片段、已回填录屏和素材引用；
 * 任何冲突、歧义、或内嵌字幕叠加风险均输出具体诊断，不盲猜覆盖。
 */
export function alignTimelineDeterministically(state: ProjectState, inputClips: TimelineClip[], repairSwappedSubtitles = false): AlignmentResult {
  const clips = [...inputClips];
  const receipts: string[] = [];
  const issues: WholeFilmAlignmentIssue[] = [];
  let voiceFixedCount = 0;

  // 1. Check and safely resolve deterministic silence-edge main-voice overlaps (never cut speech or protected clips)
  const voiceIndices = clips
    .map((clip, idx) => ({ clip, idx }))
    .filter(({ clip }) => clip.track === 'camera' || clip.track === 'voiceover')
    .sort((a, b) => a.clip.start - b.clip.start);

  for (let i = 0; i < voiceIndices.length; i++) {
    for (let j = i + 1; j < voiceIndices.length; j++) {
      const a = clips[voiceIndices[i].idx];
      const b = clips[voiceIndices[j].idx];
      const aEnd = a.start + a.duration;
      const bEnd = b.start + b.duration;
      if (b.start >= aEnd - 0.005) break;
      const overlapStart = Math.max(a.start, b.start);
      const overlapEnd = Math.min(aEnd, bEnd);
      const overlapDur = round(overlapEnd - overlapStart);
      if (overlapDur <= 0.005) continue;

      const aReplaceable = isReplaceableAiClip(a, state.plan);
      const bReplaceable = isReplaceableAiClip(b, state.plan);
      const aAsset = a.track === 'camera' ? resolveCameraAsset(state.assets, a) : resolveVoiceoverAsset(state.assets, a);
      const bAsset = b.track === 'camera' ? resolveCameraAsset(state.assets, b) : resolveVoiceoverAsset(state.assets, b);

      let resolved = false;
      if (aReplaceable && aAsset?.sourceWords?.length && overlapDur <= 2.0) {
        const aOff = a.sourceStart ?? 0;
        const cutSrcStart = aOff + (b.start - a.start);
        const cutSrcEnd = aOff + a.duration;
        const nextDur = round(b.start - a.start);
        if (nextDur >= 0.5 && !hasSpokenWordsInSourceRange(aAsset.sourceWords, cutSrcStart, cutSrcEnd)) {
          clips[voiceIndices[i].idx] = { ...a, duration: nextDur };
          receipts.push(`${fmtTime(a.start)}–${fmtTime(a.start + nextDur)} 收齐主音静音尾边界「${a.label}」`);
          voiceFixedCount++;
          resolved = true;
        }
      }
      if (!resolved && bReplaceable && bAsset?.sourceWords?.length && overlapDur <= 2.0) {
        const bOff = b.sourceStart ?? 0;
        const cutSrcStart = bOff;
        const cutSrcEnd = bOff + (aEnd - b.start);
        const nextDur = round(bEnd - aEnd);
        if (nextDur >= 0.5 && !hasSpokenWordsInSourceRange(bAsset.sourceWords, cutSrcStart, cutSrcEnd)) {
          clips[voiceIndices[j].idx] = {
            ...b,
            start: round(aEnd),
            duration: nextDur,
            sourceStart: round(bOff + (aEnd - b.start)),
          };
          receipts.push(`${fmtTime(aEnd)}–${fmtTime(bEnd)} 收齐主音静音头边界「${b.label}」`);
          voiceFixedCount++;
          resolved = true;
        }
      }
      if (!resolved) {
        issues.push({
          clipId: b.id,
          kind: 'voice_overlap',
          start: round(overlapStart),
          end: round(overlapEnd),
          detail: `${fmtTime(overlapStart)}–${fmtTime(overlapEnd)} 主讲音轨重叠（「${a.label}」与「${b.label}」），涉及受保护片段或有效人声，未自动裁切`,
        });
      }
    }
  }

  // 2. Build voice transcript index from the (possibly edge-cleaned) main-voice clips
  const voices = clips
    .filter((clip) => clip.track === 'camera' || clip.track === 'voiceover')
    .sort((a, b) => a.start - b.start)
    .map((clip) => {
      const asset = clip.track === 'camera' ? resolveCameraAsset(state.assets, clip) : resolveVoiceoverAsset(state.assets, clip);
      const { words, precision } = resolveWordsForVoiceClip(state, clip, asset);
      return { clip, asset, words, precision };
    });

  // When two derived subtitles clearly follow the opposite adjacent recorded voice spans, repair only their timing.
  const retimed = new Set<string>();
  if (repairSwappedSubtitles) {
    const subtitles = clips.filter(clip => clip.track === 'subtitle' && clip.subtitleText).sort((a,b) => a.start - b.start);
    const similarity = (left: string, right: string) => {
      const a = Array.from(normalizeText(left, true));
      const b = Array.from(normalizeText(right, true));
      return a.length >= 14 && b.length >= 14 ? 2 * lcsLength(a,b) / (a.length + b.length) : 0;
    };
    const boundVoice = (clip: TimelineClip) => voices.filter(({clip: voice}) => voice.planId === clip.planId &&
      voice.assetId && voice.speechText && Math.abs(voice.start - clip.start) < 0.35 && Math.abs(voice.duration - clip.duration) < 0.7);
    for (let i = 0; i < subtitles.length - 1; i++) {
      const left = subtitles[i];
      const right = subtitles[i + 1];
      if (!left.planId || left.planId !== right.planId || retimed.has(left.id) || retimed.has(right.id)) continue;
      const first = boundVoice(left);
      const second = boundVoice(right);
      if (first.length !== 1 || second.length !== 1) continue;
      const a = first[0].clip;
      const b = second[0].clip;
      const aEnd = round(a.start + a.duration);
      const bEnd = round(b.start + b.duration);
      if (a.id === b.id || b.start < aEnd - 0.01) continue;
      if (similarity(left.subtitleText!, b.speechText!) < 0.82 || similarity(right.subtitleText!, a.speechText!) < 0.82 ||
          similarity(left.subtitleText!, a.speechText!) > 0.6 || similarity(right.subtitleText!, b.speechText!) > 0.6) continue;
      if (subtitles.some(c => c.id !== left.id && c.id !== right.id &&
          (overlaps(a.start,aEnd,c.start,c.start+c.duration,0.02) || overlaps(b.start,bEnd,c.start,c.start+c.duration,0.02)))) continue;
      clips[clips.indexOf(left)] = { ...left, start: b.start, duration: b.duration };
      clips[clips.indexOf(right)] = { ...right, start: a.start, duration: a.duration };
      retimed.add(left.id);
      retimed.add(right.id);
      receipts.push(fmtTime(a.start) + '–' + fmtTime(bEnd) + ' 按原口播校正两条互换的字幕');
    }
  }
  const anyVoiceHasTranscript = voices.some((v) => v.words.length > 0);
  const captions = clips.filter((clip) => clip.track === 'subtitle').sort((a, b) => a.start - b.start);
  const protectedCaptions = captions.filter((c) => !isReplaceableAiClip(c, state.plan));
  const aiCaptions = captions.filter((c) => isReplaceableAiClip(c, state.plan));

  // Check protected captions for overlaps or severe drift (report only, NEVER move protected captions!)
  for (let i = 0; i < protectedCaptions.length; i++) {
    const cap = protectedCaptions[i];
    const capEnd = cap.start + cap.duration;
    for (let j = i + 1; j < protectedCaptions.length; j++) {
      const other = protectedCaptions[j];
      if (overlaps(cap.start, capEnd, other.start, other.start + other.duration, 0.02)) {
        issues.push({
          clipId: cap.id,
          kind: 'subtitle_conflict',
          start: round(Math.max(cap.start, other.start)),
          end: round(Math.min(capEnd, other.start + other.duration)),
          detail: `${fmtTime(cap.start)}–${fmtTime(capEnd)} 受保护字幕「${(cap.subtitleText ?? cap.label).slice(0, 18)}」与另一条受保护字幕重叠，请手动调整`,
        });
      }
    }
    if (cap.subtitleText?.trim() && anyVoiceHasTranscript) {
      const hits = voices.flatMap((v) => (v.words.length ? searchInWords(cap.subtitleText!, v.words, v.clip, cap.start, 18) : []));
      hits.sort((a, b) => a.tier - b.tier || b.similarity - a.similarity || a.distance - b.distance);
      const best = hits[0];
      const runnerUp = hits[1];
      const unambiguous = best && (!runnerUp || runnerUp.tier > best.tier || best.similarity - runnerUp.similarity >= 0.08 || runnerUp.distance - best.distance >= 0.4);
      if (unambiguous && best.tier <= 2 && Math.abs(best.start - cap.start) >= 0.9) {
        issues.push({
          clipId: cap.id,
          kind: 'manual_protected_drift',
          start: round(cap.start),
          end: round(capEnd),
          detail: `受保护字幕「${cap.subtitleText.slice(0, 18)}」当前位于 ${fmtTime(cap.start)}–${fmtTime(capEnd)}，但主音转写对应 ${fmtTime(best.start)}–${fmtTime(best.end)}，已保留人工位置`,
        });
      }
    }
  }

  // Phase 1: compute unambiguous target timestamps for all AI-replaceable subtitles
  interface ProposedCaption {
    clip: TimelineClip;
    targetStart: number;
    targetEnd: number;
    matched: boolean;
    changed: boolean;
  }

  const proposals: ProposedCaption[] = [];
  let unresolved = 0;

  for (const caption of aiCaptions) {
    const text = caption.subtitleText?.trim() ?? '';
    const capEnd = round(caption.start + caption.duration);
    if (!text) {
      proposals.push({ clip: caption, targetStart: caption.start, targetEnd: capEnd, matched: false, changed: false });
      continue;
    }

    const candidates = voices
      .flatMap((v) => (v.words.length ? searchInWords(text, v.words, v.clip, caption.start, 18) : []))
      .sort((a, b) => a.tier - b.tier || b.similarity - a.similarity || a.distance - b.distance);

    const best = candidates[0];
    const second = candidates[1];
    const ambiguous = Boolean(
      best &&
        second &&
        second.tier === best.tier &&
        Math.abs(second.similarity - best.similarity) < 0.06 &&
        Math.abs(second.distance - best.distance) < 0.35 &&
        Math.abs(second.start - best.start) > 0.4,
    );

    if (!best || ambiguous) {
      unresolved++;
      const overlappingVoice = voices.find((v) => overlaps(caption.start, capEnd, v.clip.start, v.clip.start + v.clip.duration, 0.05));
      const reason = ambiguous
        ? '主音转写中存在多处相近匹配，无法唯一判定'
        : !anyVoiceHasTranscript || (overlappingVoice && !overlappingVoice.words.length)
          ? '对应主音缺少可靠的时间戳转写'
          : '在主音转写中未找到该字幕的可靠对应';
      issues.push({
        clipId: caption.id,
        kind: 'subtitle_unresolved',
        start: round(caption.start),
        end: capEnd,
        detail: `${fmtTime(caption.start)}–${fmtTime(capEnd)} 字幕「${text.slice(0, 20)}」未对齐：${reason}，已保留原时间`,
      });
      proposals.push({ clip: caption, targetStart: caption.start, targetEnd: capEnd, matched: false, changed: false });
      continue;
    }

    const nextDur = round(best.end - best.start);
    const needsMove = Math.abs(best.start - caption.start) >= 0.12 || Math.abs(nextDur - caption.duration) >= 0.18;
    proposals.push({
      clip: caption,
      targetStart: best.start,
      targetEnd: best.end,
      matched: true,
      changed: needsMove,
    });
  }

  // Phase 2: resolve target-vs-protected and target-vs-target overlaps chronologically (no domino rejection!)
  proposals.sort((a, b) => a.targetStart - b.targetStart || a.clip.start - b.clip.start);
  const updates = new Map<string, TimelineClip>();
  const committedRanges: Array<{ id: string; start: number; end: number; label: string }> = protectedCaptions.map((c) => ({
    id: c.id,
    start: c.start,
    end: round(c.start + c.duration),
    label: (c.subtitleText ?? c.label).slice(0, 18),
  }));

  let alignedCount = retimed.size;

  for (const item of proposals) {
    const origStart = item.clip.start;
    const origEnd = round(item.clip.start + item.clip.duration);
    if (!item.matched) {
      committedRanges.push({ id: item.clip.id, start: origStart, end: origEnd, label: (item.clip.subtitleText ?? item.clip.label).slice(0, 18) });
      continue;
    }

    let start = item.targetStart;
    let end = item.targetEnd;
    let blocked = false;
    let blockerLabel = '';

    for (const fixed of committedRanges) {
      if (!overlaps(start, end, fixed.start, fixed.end, 0.01)) continue;
      // Bounded non-destructive boundary clamp for tiny ASR word-edge touches (<= 0.22s)
      if (start < fixed.end && fixed.end - start <= 0.22 && end - fixed.end >= 0.35) {
        start = round(fixed.end);
      } else if (end > fixed.start && end - fixed.start <= 0.22 && fixed.start - start >= 0.35) {
        end = round(fixed.start);
      } else {
        blocked = true;
        blockerLabel = fixed.label;
        break;
      }
    }

    if (blocked || end - start < 0.25) {
      unresolved++;
      issues.push({
        clipId: item.clip.id,
        kind: 'subtitle_conflict',
        start: round(item.targetStart),
        end: round(item.targetEnd),
        detail: `字幕「${(item.clip.subtitleText ?? item.clip.label).slice(0, 20)}」目标时间 ${fmtTime(item.targetStart)}–${fmtTime(item.targetEnd)} 与「${blockerLabel || '已有字幕'}」重叠冲突，已保留原时间`,
      });
      committedRanges.push({ id: item.clip.id, start: origStart, end: origEnd, label: (item.clip.subtitleText ?? item.clip.label).slice(0, 18) });
      continue;
    }

    const duration = round(end - start);
    const origOverlapped = committedRanges.some((r) => overlaps(origStart, origEnd, r.start, r.end, 0.01));
    const effectivelyChanged = item.changed || origOverlapped || Math.abs(start - origStart) >= 0.12 || Math.abs(duration - item.clip.duration) >= 0.18;

    committedRanges.push({ id: item.clip.id, start, end, label: (item.clip.subtitleText ?? item.clip.label).slice(0, 18) });
    if (effectivelyChanged) {
      const next: TimelineClip = { ...item.clip, start, duration };
      updates.set(item.clip.id, next);
      alignedCount++;
      receipts.push(
        `${fmtTime(origStart)}→${fmtTime(start)}–${fmtTime(end)} 对齐字幕「${(item.clip.subtitleText ?? '').slice(0, 20)}」`,
      );
    }
  }

  const finalClips = updates.size > 0 || voiceFixedCount > 0 || retimed.size > 0 ? clips.map((clip) => updates.get(clip.id) ?? clip) : inputClips;

  // 3. Embedded caption overlap check
  const embeddedCaptionRisk = detectEmbeddedCaptionRisk(state);
  if (embeddedCaptionRisk) {
    const cameraClips = finalClips.filter((c) => c.track === 'camera');
    const overlappingSubOnCam = finalClips.filter(
      (c) => c.track === 'subtitle' && cameraClips.some((cam) => overlaps(c.start, c.start + c.duration, cam.start, cam.start + cam.duration, 0.05)),
    );
    if (overlappingSubOnCam.length > 0) {
      const first = overlappingSubOnCam[0];
      issues.push({
        clipId: first.id,
        kind: 'embedded_caption_risk',
        start: round(first.start),
        end: round(first.start + first.duration),
        detail: `检测到出镜素材可能含内嵌字幕，当前仍有 ${overlappingSubOnCam.length} 条外挂字幕位于出镜时段，已避让底栏动效并请核对是否重复叠字`,
      });
    }
  }

  return {
    clips: finalClips,
    receipts,
    unresolved,
    alignedCount,
    voiceFixedCount,
    issues,
    embeddedCaptionRisk,
  };
}

/** 保持局部编辑工作流与既有调用兼容 */
export function alignExistingCaptions(state: ProjectState, clips: TimelineClip[]) {
  const result = alignTimelineDeterministically(state, clips);
  return {
    clips: result.clips,
    receipts: result.receipts,
    unresolved: result.unresolved,
    issues: result.issues,
    alignedCount: result.alignedCount,
    voiceFixedCount: result.voiceFixedCount,
    embeddedCaptionRisk: result.embeddedCaptionRisk,
  };
}
