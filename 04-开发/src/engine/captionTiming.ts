export interface CaptionWord { text: string; start: number; end: number }
type Part = { text: string; start: number; end: number; spoken: boolean };

export function readCaptionWords(value: unknown): CaptionWord[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(word => {
    if (typeof word?.text !== 'string' || !word.text.trim() || !Number.isFinite(word.start) ||
        !Number.isFinite(word.end) || word.start < 0 || word.end < word.start) return [];
    return [{ text: word.text.slice(0, 100), start: word.start, end: word.end }];
  });
}

const characters = (text: string) => Array.from(text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''));
const Segmenter = (Intl as typeof Intl & { Segmenter?: new (
  locale: string, options: { granularity: 'word' },
) => { segment: (text: string) => Iterable<{ segment: string }> } }).Segmenter;
const segmenter = Segmenter ? new Segmenter('zh-CN', { granularity: 'word' }) : undefined;

export function captionParts(text: string, duration: number, motion: 'reveal-words' | 'follow-words',
  sourceWords?: CaptionWord[], sourceOffset = 0) {
  const tokens = motion === 'reveal-words' || !segmenter
    ? text.match(/[a-zA-Z0-9]+(?:[.,][a-zA-Z0-9]+)*|[\s\S]/gu) ?? []
    : Array.from(segmenter.segment(text), item => item.segment);
  const total = tokens.reduce((count, token) => count + characters(token).length, 0);
  const candidates = sourceWords?.filter(word => word.end > sourceOffset - 0.25 && word.start < sourceOffset + duration + 0.25) ?? [];
  const timed = candidates.flatMap(word => {
    const chars = characters(word.text);
    const step = (word.end - word.start) / chars.length;
    return chars.map((char, index) => ({ char, start: word.start + step * index, end: word.start + step * (index + 1) }));
  });
  const spoken = characters(text).join('');
  const source = timed.map(item => item.char).join('');
  let match: number | undefined;
  if (spoken) {
    let offset = source.indexOf(spoken);
    while (offset >= 0) {
      const index = Array.from(source.slice(0, offset)).length;
      const time = timed[index].start;
      if (match === undefined || Math.abs(time - sourceOffset) < Math.abs(timed[match].start - sourceOffset)) match = index;
      offset = source.indexOf(spoken, offset + 1);
    }
  }
  const expected = match === undefined ? [] : timed.slice(match, match + total);
  const actual = expected.length > 0 && expected[0].start < sourceOffset + duration &&
    expected[expected.length - 1].end > sourceOffset;
  let index = 0;
  let lastStart = 0;
  const parts = tokens.map((text): Part => {
    const length = characters(text).length;
    if (!length) return { text, start: lastStart, end: lastStart, spoken: false };
    const start = actual ? Math.max(0, expected[index].start - sourceOffset) : index / Math.max(total, 1) * duration;
    const end = actual ? Math.min(duration, expected[index + length - 1].end - sourceOffset) :
      (index + length) / Math.max(total, 1) * duration;
    index += length;
    lastStart = start;
    return { text, start, end, spoken: true };
  });
  return { parts, timing: actual ? 'speech' : 'estimated' };
}

export function matchCaptionSourceRange(text:string, words:CaptionWord[], near:number, radius:number, low:number, high:number) {
  const phrase=characters(text).join('');
  if(Array.from(phrase).length<2)return;
  const timed=words.filter(word=>word.end>Math.max(low,near-radius)&&word.start<high)
    .flatMap(word=>{
      const chars=characters(word.text);
      const step=(word.end-word.start)/chars.length;
      return chars.map((char,index)=>({char,start:word.start+step*index,end:word.start+step*(index+1)}));
    });
  const source=timed.map(item=>item.char).join('');
  const length=Array.from(phrase).length;
  const matches:{start:number;end:number;distance:number}[]=[];
  let offset=source.indexOf(phrase);
  while(offset>=0) {
    const index=Array.from(source.slice(0,offset)).length;
    const first=timed[index];
    const last=timed[index+length-1];
    if(first&&last&&first.start>=low-.02&&last.end<=high+.02&&Math.abs(first.start-near)<=radius)
      matches.push({start:Math.max(first.start,low),end:Math.min(last.end,high),distance:Math.abs(first.start-near)});
    offset=source.indexOf(phrase,offset+1);
  }
  matches.sort((a,b)=>a.distance-b.distance);
  if(matches[1]&&matches[1].distance-matches[0].distance<.18)return;
  return matches[0];
}
