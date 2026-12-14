import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { UsageGroup } from '../constants/agentQuota';
import { antigravityUsage, codexUsage, type CodexRateLimits } from './agentQuota';
import { DEFAULT_WORKBENCH_GPT_MODEL, type WorkbenchAgentModel } from '../constants/gptModels';

type Block = { type: 'text'; text: string } | { type: 'image'; mimeType: string; data: string };
type AgentPayload = { instructions: string; input: string | Array<{ role: string; content: string | unknown[] }>; text?: { format?: { type: string; name: string; strict: boolean; schema: unknown } } };
type RpcModel = { modelId: string; name?: string; displayName?: string };
type RpcMessage = {
  id?: number | string;
  method?: string;
  error?: { message?: string };
  result?: unknown;
  params?: { update?: { sessionUpdate?: string; content?: { type: string; text?: string } } };
};
type GoogleSession = { sessionId: string; models?: { availableModels: RpcModel[] } };
const MAX_REPLY = 512 * 1024;

export class LocalAgentError extends Error {
  constructor(message: string, public readonly status = 502) { super(message); }
}

function agentFailure(provider: string, details: string) {
  if (/429|quota|rate.limit|resource.exhausted|usage limit|usage cap/i.test(details)) {
    return new LocalAgentError(provider + ' 当前模型额度不足或请求过多，请切换模型或稍后重试。', 429);
  }
  if (/unauthenticated|unauthorized|not logged in|login required|\b401\b/i.test(details)) {
    return new LocalAgentError('请先在本机登录 ' + provider + '，再重试。', 503);
  }
  return new LocalAgentError(provider + ' 未完成请求，请检查本机登录和模型状态后重试。');
}

function launch(binary: string, args: string[], cwd: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const env = { ...process.env, TMP: cwd, TEMP: cwd, TMPDIR: cwd };
  for (const key of Object.keys(env)) {
    if (/^(WORKBENCH_(OPENAI|HEYGEN)_|OPENAI_(API_KEY|BASE_URL)$|CODEX_API_KEY$|GOOGLE_API_KEY$|GEMINI_API_KEY$|ANTHROPIC_API_KEY$|HEYGEN_API_KEY$)/i.test(key)) delete env[key as keyof typeof env];
  }
  return spawn(binary, args, { cwd, env, signal, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
}

async function withRpc<T>(
  provider: string, binary: string, args: string[], cwd: string, signal: AbortSignal,
  run: (call: <R>(method: string, params: object) => Promise<R>, notify: (method: string) => void, chunks: string[]) => Promise<T>,
) {
  const child = launch(binary, args, cwd, signal);
  const lines = createInterface({ input: child.stdout });
  const pending = new Map<number | string, { resolve: (data: unknown) => void; reject: (error: unknown) => void }>();
  const chunks: string[] = [];
  let replySize = 0;
  let nextId = 0;
  let diagnostics = '';
  let terminalError: unknown;
  const fail = (error: unknown) => {
    terminalError = error;
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  const close = new Promise<void>(resolve => child.once('close', () => {
    fail(signal.aborted ? signal.reason : agentFailure(provider, diagnostics));
    resolve();
  }));
  child.on('error', error => fail(signal.aborted ? signal.reason : agentFailure(provider, error.message)));
  child.stdin.on('error', error => fail(signal.aborted ? signal.reason : agentFailure(provider, error.message)));
  child.stderr.on('data', data => { diagnostics = (diagnostics + String(data)).slice(-8000); });
  const write = (message: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  lines.on('line', line => {
    let value: RpcMessage;
    try { value = JSON.parse(line) as RpcMessage; } catch { return; }
    if (!value || typeof value !== 'object') return;
    if (value.id != null && value.method) {
      write(value.method === 'session/request_permission'
        ? { id: value.id, result: { outcome: { outcome: 'cancelled' } } }
        : { id: value.id, error: { code: -32601, message: 'Method not supported' } });
    } else if (value.id != null) {
      const request = pending.get(value.id);
      pending.delete(value.id);
      if (value.error) request?.reject(agentFailure(provider, value.error.message || ''));
      else request?.resolve(value.result);
    } else {
      const update = value.params?.update;
      const text = update?.content?.text;
      if (update?.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text' && text) {
        replySize += text.length;
        if (replySize > MAX_REPLY) fail(new LocalAgentError(provider + ' 的回复过长。'));
        else chunks.push(text);
      }
    }
  });
  const call = <R>(method: string, params: object) => new Promise<R>((resolve, reject) => {
    if (terminalError) return reject(terminalError);
    const id = ++nextId;
    pending.set(id, { resolve: data => resolve(data as R), reject });
    write({ id, method, params });
  });
  try {
    return await run(call, method => write({ method }), chunks);
  } finally {
    lines.close();
    child.kill();
    await close;
  }
}

function preparePrompt(payload: AgentPayload) {
  const schema = payload.text?.format?.schema;
  const blocks: Block[] = [{ type: 'text', text: payload.instructions +
    '\n只使用工作台提供的上下文完成当前请求。无需调用外部工具或修改任何文件。' +
    (schema ? '\n只输出一个符合此 JSON Schema 的 JSON 对象，不加说明或 Markdown：\n' + JSON.stringify(schema) : '') }];
  if (typeof payload.input === 'string') blocks.push({ type: 'text', text: payload.input });
  else for (const message of payload.input) {
    blocks.push({ type: 'text', text: message.role === 'assistant' ? '之前的助手回复：' : '用户消息：' });
    if (typeof message.content === 'string') blocks.push({ type: 'text', text: message.content });
    else for (const item of message.content) {
      const part = item as { type?: string; text?: string; image_url?: string };
      if (part.type === 'input_text' && part.text) blocks.push({ type: 'text', text: part.text });
      if (part.type === 'input_image') {
        const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,([a-z0-9+/=]+)$/i.exec(part.image_url || '');
        if (!match) throw new LocalAgentError('参考图片格式无法读取。', 422);
        blocks.push({ type: 'image', mimeType: match[1], data: match[2] });
      }
    }
  }
  return { schema, blocks };
}

async function codexReply(model: string, blocks: Block[], schema: unknown, cwd: string, signal: AbortSignal) {
  const args = ['exec', '--ignore-user-config', '--ephemeral', '--sandbox', 'read-only', '--skip-git-repo-check',
    '--disable', 'shell_tool', '-c', 'web_search="disabled"', '--json', '--color', 'never', '-m', model];
  if (schema) {
    const file = path.join(cwd, 'reply.schema.json');
    await writeFile(file, JSON.stringify(schema));
    args.push('--output-schema', file);
  }
  const prompt: string[] = [];
  let imageNumber = 0;
  for (const block of blocks) {
    if (block.type === 'text') { prompt.push(block.text); continue; }
    const extension = block.mimeType.split('/')[1];
    const file = path.join(cwd, 'reference-' + ++imageNumber + '.' + extension);
    await writeFile(file, Buffer.from(block.data, 'base64'));
    args.push('-i', file);
    prompt.push('此处对应附件 ' + imageNumber + '。');
  }
  const child = launch('codex', [...args, '-'], cwd, signal);
  const lines = createInterface({ input: child.stdout });
  let answer = '';
  let diagnostics = '';
  let done = false;
  child.stderr.on('data', data => { diagnostics = (diagnostics + String(data)).slice(-8000); });
  const onClose = new Promise<number | null>(resolve => child.once('close', resolve));
  const outcome = new Promise<number | null>((resolve, reject) => {
    child.on('error', reject);
    child.stdin.on('error', reject);
    onClose.then(resolve);
    lines.on('line', line => {
      try {
        const event = JSON.parse(line);
        if (event.type === 'item.completed' && event.item?.type === 'agent_message') answer = event.item.text;
        if (event.type === 'turn.completed') done = true;
        if (event.type === 'error' || event.type === 'turn.failed') {
          diagnostics = (diagnostics + (event.message || event.error?.message || '')).slice(-8000);
        }
      } catch { /* Ignore diagnostic lines. */ }
    });
  });
  child.stdin.end(prompt.join('\n\n'));
  try {
    const code = await outcome;
    if (code !== 0 || !done || !answer || answer.length > MAX_REPLY) throw agentFailure('Codex', diagnostics);
    return answer;
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof LocalAgentError) throw error;
    throw agentFailure('Codex', diagnostics);
  } finally {
    lines.close();
    child.kill();
    await onClose;
  }
}

function withGoogle<T>(cwd: string, signal: AbortSignal, run: (session: GoogleSession, call: <R>(method: string, params: object) => Promise<R>, chunks: string[]) => Promise<T>) {
  return withRpc('反重力', 'agy', ['acp', '--sandbox', '--include-default-customizations=false', '--log-file', path.join(cwd, 'acp.log')], cwd, signal, async (call, _notify, chunks) => {
    await call('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'hxtao7-workbench', version: '0.1.0' } });
    const session = await call<GoogleSession>('session/new', { cwd, mcpServers: [] });
    return run(session, call, chunks);
  });
}

async function googleQuotas(cwd: string, signal: AbortSignal) {
  const child = launch('agy', ['usage', '--json'], cwd, signal);
  child.stderr.resume();
  let output = '';
  let failed = false;
  child.on('error', () => { failed = true; });
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    if (failed) return;
    if (output.length + chunk.length > MAX_REPLY) {
      failed = true;
      child.kill();
      return;
    }
    output += chunk;
  });
  const code = await new Promise<number | null>(resolve => child.once('close', resolve));
  if (failed || code !== 0) throw new Error('Quota command failed');
  return antigravityUsage(JSON.parse(output.replace(/^\uFEFF/, '')));
}

export function createLocalAgentService(root: string) {
  async function inSession<T>(work: (cwd: string) => Promise<T>) {
    await mkdir(root, { recursive: true });
    const cwd = await mkdtemp(path.join(root, 'run-'));
    try { return await work(cwd); }
    finally {
      if (path.dirname(path.resolve(cwd)) === path.resolve(root)) {
        await rm(cwd, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }).catch(() => undefined);
      }
    }
  }
  async function discover() {
    const probes = await Promise.allSettled([
      inSession(cwd => withRpc('Codex', 'codex', ['app-server', '--listen', 'stdio://'], cwd, AbortSignal.timeout(12000), async (call, notify) => {
        await call('initialize', { clientInfo: { name: 'hxtao7-workbench', version: '0.1.0' } });
        notify('initialized');
        const list = await call<{ data: Array<{ model: string; displayName: string; hidden?: boolean }> }>('model/list', { limit: 100, includeHidden: false });
        return list.data.filter(model => !model.hidden).map(({ model, displayName }): WorkbenchAgentModel => ({ id: model, label: displayName, provider: 'codex' }));
      })),
      inSession(cwd => withGoogle(cwd, AbortSignal.timeout(12000), async session =>
        (session.models?.availableModels ?? []).map((model): WorkbenchAgentModel => ({
          id: model.modelId, label: model.name || model.displayName || model.modelId, provider: 'antigravity',
        })))),
    ]);
    return probes.flatMap(probe => probe.status === 'fulfilled' ? probe.value : []);
  }
  let discovery: Promise<WorkbenchAgentModel[]> | undefined;
  let expiresAt = 0;
  function models() {
    if (!discovery || Date.now() >= expiresAt) {
      expiresAt = Infinity;
      discovery = discover().then(list => {
        expiresAt = Date.now() + (new Set(list.map(item => item.provider)).size === 2 ? 120000 : 7000);
        return list;
      }).catch(() => { expiresAt = Date.now() + 7000; return []; });
    }
    return discovery;
  }
  let quotaRequest: Promise<UsageGroup[]> | undefined;
  let quotaExpiresAt = 0;
  function quotas() {
    if (!quotaRequest || Date.now() >= quotaExpiresAt) {
      quotaExpiresAt = Infinity;
      quotaRequest = Promise.allSettled([
        inSession(cwd => withRpc('Codex', 'codex', ['app-server', '--listen', 'stdio://'], cwd, AbortSignal.timeout(12000), async (call, notify) => {
          await call('initialize', { clientInfo: { name: 'hxtao7-workbench', version: '0.1.0' } });
          notify('initialized');
          return codexUsage(await call<CodexRateLimits>('account/rateLimits/read', {}));
        })),
        inSession(cwd => googleQuotas(cwd, AbortSignal.timeout(12000))),
      ]).then(results => {
        quotaExpiresAt = Date.now() + 6000;
        return results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
      });
    }
    return quotaRequest;
  }

  return {
    quotas,
    async status() {
      const entries = await models();
      const defaultModel = entries.find(item => item.id === DEFAULT_WORKBENCH_GPT_MODEL)?.id ?? entries[0]?.id;
      return { configured: entries.length > 0, models: entries, defaultModel };
    },
    async respond(model: WorkbenchAgentModel, payload: AgentPayload, signal: AbortSignal) {
      const { schema, blocks } = preparePrompt(payload);
      const result = await inSession(cwd => model.provider === 'codex'
        ? codexReply(model.id, blocks, schema, cwd, signal)
        : withGoogle(cwd, signal, async (session, call, chunks) => {
          await call('session/set_mode', { sessionId: session.sessionId, modeId: 'plan' });
          await call('session/set_model', { sessionId: session.sessionId, modelId: model.id });
          const answer = await call<{ stopReason: string }>('session/prompt', { sessionId: session.sessionId, prompt: blocks });
          if (answer.stopReason !== 'end_turn' || !chunks.length) throw agentFailure('反重力', answer.stopReason);
          return chunks.join('');
        }));
      const text = result.trim();
      const output = schema ? (text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)?.[1] ?? text) : text;
      return Response.json({ output: [{ content: [{ type: 'output_text', text: output }] }] });
    },
  };
}

export type LocalAgentService = ReturnType<typeof createLocalAgentService>;
