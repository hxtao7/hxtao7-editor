import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const endpoint = 'http://127.0.0.1:5173/api/timeline-sync';
const [action, session, editFile] = process.argv.slice(2);

async function request(suffix = '', options) {
  const response = await fetch(endpoint + suffix, { ...options, signal: AbortSignal.timeout(4500) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? '读取或同步工作台失败。');
  return result;
}

try {
  if (action === 'list') {
    console.log(JSON.stringify(await request(), null, 2));
  } else if (action === 'read' && session) {
    const editor = await request('?session=' + encodeURIComponent(session));
    console.log(JSON.stringify({ name: editor.name, projectId: editor.projectId, clips: editor.clips }, null, 2));
  } else if (action === 'apply' && session && editFile) {
    // Edit file contains the projectId and changes from the live snapshot.
    // Each change needs {before: JSON.stringify(previousClip) or null for insertion, clip: completeNewClip}.
    const { projectId, changes, recordings, soundEffects, cameraSources, removeSubtitles } = JSON.parse((await readFile(editFile, 'utf8')).replace(/^\uFEFF/, ''));
    const id = randomUUID();
    await request('', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'enqueue', session, batch: { id, projectId, changes, recordings, soundEffects, cameraSources, removeSubtitles } }) });
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      await delay(350);
      const editor = await request('?session=' + encodeURIComponent(session));
      const result = editor.results.find(item => item.id === id);
      if (!result) continue;
      console.log(JSON.stringify(result));
      if (result.status !== 'applied') process.exitCode = 1;
      break;
    }
    if (!process.exitCode && Date.now() >= deadline) throw new Error('工作台尚未返回执行结果。提交编号 ' + id);
  } else {
    console.error('node scripts/timeline-sync.mjs list | read <session> | apply <session> <changes.json>');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
