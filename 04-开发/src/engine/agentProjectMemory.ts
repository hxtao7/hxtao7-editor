type ChatMessage = { role: 'user' | 'assistant'; content: string };
const confirmed = /已确认|以后|今后|一贯|平时|通常|默认|固定|记住|习惯|我(?:想要|喜欢|希望)|就按/;
const weights = (text: string) => new Set(text.toLowerCase().match(/[a-z0-9]{2,}|\p{Script=Han}/gu) ?? []);
const score = (text: string, current: Set<string>) =>
  (confirmed.test(text) ? 8 : 0) + [...weights(text)].filter(term => current.has(term)).length;
const encoder = new TextEncoder();

export function fitProjectChat<T extends { messages: ChatMessage[] }>(input: T, limit = 120 * 1024): T {
  const size = (messages: ChatMessage[]) => encoder.encode(JSON.stringify({ ...input, messages })).length;
  if (size(input.messages) <= limit) return input;
  const latest = input.messages.at(-1);
  if (!latest || size([latest]) > limit) throw new Error('这条消息和项目附件超出单次处理范围，请缩短消息。');
  const rounds: ChatMessage[][] = [];
  for (const item of input.messages.slice(0, -1)) {
    if (item.role === 'user' || !rounds.length) rounds.push([item]);
    else rounds.at(-1)!.push(item);
  }
  const current = weights(latest.content);
  const prior = rounds.map((group, index) => ({ group, index, score: score(group[0].content, current) }));
  const selected = new Set<number>();
  const recent = [...prior].reverse();
  function pack() {
    return [...prior.filter(item => selected.has(item.index)).flatMap(item => item.group), latest!];
  }
  function include(index: number, budget: number) {
    selected.add(index);
    if (size(pack()) <= budget) return true;
    selected.delete(index);
    return false;
  }
  // Reserve capacity for older confirmed decisions and passages relevant to the current message.
  const remaining = limit - size([latest]);
  for (const item of recent) {
    if (!include(item.index, limit - Math.min(24000, Math.floor(remaining / 4)))) break;
  }
  for (const item of [...prior].sort((a, b) => b.score - a.score || b.index - a.index)) {
    if (item.score > 0 && !selected.has(item.index)) include(item.index, limit);
  }
  for (const item of recent) {
    if (!selected.has(item.index) && !include(item.index, limit)) break;
  }
  return { ...input, messages: pack() };
}

export function priorEditingRequests(messages: readonly { role: string; text: string }[], current: string): string {
  const terms = weights(current);
  const ranked = messages.flatMap((item, index) => item.role === 'user' && item.text !== current && item.text.trim()
    ? [{ index, text: item.text.trim().slice(0, 480), score: score(item.text, terms) }]
    : []).sort((a, b) => b.score - a.score || b.index - a.index);
  const selected = [];
  let remaining = 2400;
  for (const item of ranked) {
    if (item.text.length + 1 > remaining) continue;
    selected.push(item);
    remaining -= item.text.length + 1;
  }
  return selected.sort((a, b) => a.index - b.index).map(item => item.text).join('\n');
}
