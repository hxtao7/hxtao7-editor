// 生成 16 秒示例独立旁白 WAV（音调节拍，非真实语音），仅用于本地导入测试
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'test-media');
mkdirSync(dir, { recursive: true });
const rate = 16000;
const seconds = 16;
const n = rate * seconds;
const buf = Buffer.alloc(44 + n * 2);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) {
  const t = i / rate;
  const syl = Math.floor(t * 3.5);
  const env = Math.max(0, Math.sin(((t * 3.5) % 1) * Math.PI));
  const f = 180 + (syl % 5) * 40;
  const v = Math.sin(2 * Math.PI * f * t) * env * 0.4;
  buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
}
const out = join(dir, '示例独立旁白-16s.wav');
writeFileSync(out, buf);
console.log('written', out);
