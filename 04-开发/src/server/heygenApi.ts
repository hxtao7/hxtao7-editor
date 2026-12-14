import type { IncomingMessage, ServerResponse } from 'node:http';
import { isSameOriginRequest, type FetchLike } from './analysisApi';

export const HEYGEN_AVATARS_URL = 'https://api.heygen.com/v3/avatars?ownership=private&limit=50';
export const HEYGEN_LOOKS_URL = 'https://api.heygen.com/v3/avatars/looks?ownership=private';
export const HEYGEN_VOICES_URL = 'https://api.heygen.com/v3/models/audio/voices';
export const HEYGEN_VIDEOS_URL = 'https://api.heygen.com/v3/videos';
export const DEFAULT_HEYGEN_TIMEOUT_MS = 15_000;
export const MAX_HEYGEN_POST_BODY_BYTES = 64 * 1024;
export const MAX_HEYGEN_SCRIPT_CHARS = 5_000;
export const MAX_HEYGEN_VIDEO_FILE_BYTES = 500 * 1024 * 1024;

const HEYGEN_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
const HEYGEN_ASPECT_RATIO_REGEX = /^(16:9|9:16|1:1|4:3|3:4)$/;
const HEYGEN_REQUEST_ID_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;

export interface ServerHeygenConfig {
  apiKey: string;
  configured: boolean;
}

export interface HeygenAvatarItem {
  id: string;
  name: string;
  status: string;
  looksCount: number;
}

export interface HeygenAvatarsResponse {
  avatars: HeygenAvatarItem[];
  hasMore: boolean;
}

export interface HeygenVideoCreateInput {
  avatarId: string;
  voiceId: string;
  script: string;
  aspectRatio?: string;
  requestId?: string;
}

export interface HeygenVideoStatusResponse {
  videoId: string;
  status: string;
  duration?: number;
  error?: string;
}

export interface HeygenMiddlewareOptions {
  getEnv?: () => Record<string, string | undefined>;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

/** 仅从服务端环境变量读取 WORKBENCH_HEYGEN_API_KEY；绝不读取 VITE_ 前缀 */
export function readServerHeygenConfig(env: Record<string, string | undefined> = process.env): ServerHeygenConfig {
  const apiKey = (env.WORKBENCH_HEYGEN_API_KEY ?? '').trim();
  return {
    apiKey,
    configured: apiKey.length > 0,
  };
}

/** 校验并裁剪 HeyGen v3 私有形象响应，仅保留最小只读字段 */
export function parseHeygenAvatarsResponse(
  responseJson: unknown,
): { ok: true; data: HeygenAvatarsResponse } | { ok: false; error: string } {
  if (!responseJson || typeof responseJson !== 'object' || Array.isArray(responseJson)) {
    return { ok: false, error: 'HeyGen 响应格式无效' };
  }

  const root = responseJson as { data?: unknown; has_more?: unknown };
  if (!Array.isArray(root.data)) {
    return { ok: false, error: 'HeyGen 响应缺少有效的 data 列表' };
  }

  const avatars: HeygenAvatarItem[] = [];
  for (const raw of root.data) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: 'HeyGen 响应中的形象条目格式无效' };
    }
    const item = raw as { id?: unknown; name?: unknown; status?: unknown; looks_count?: unknown };
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id) {
      return { ok: false, error: 'HeyGen 响应中的形象缺少有效 id' };
    }
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : id;
    const status = typeof item.status === 'string' && item.status.trim() ? item.status.trim() : 'unknown';
    const looksCount =
      typeof item.looks_count === 'number' && Number.isFinite(item.looks_count) && item.looks_count >= 0
        ? Math.trunc(item.looks_count)
        : 0;

    avatars.push({ id, name, status, looksCount });
  }

  return {
    ok: true,
    data: {
      avatars,
      hasMore: Boolean(root.has_more),
    },
  };
}

function sanitizeJsonWithoutCredentials(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) {
    return value ?? null;
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonWithoutCredentials(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/api[_-]?key|token|secret|password|authorization|credential/i.test(k)) {
        continue;
      }
      out[k] = sanitizeJsonWithoutCredentials(v, depth + 1);
    }
    return out;
  }
  return undefined;
}

export function extractHeygenListPayload(
  responseJson: unknown,
): { ok: true; body: { data: unknown; hasMore?: boolean } } | { ok: false; error: string } {
  if (!responseJson || typeof responseJson !== 'object' || Array.isArray(responseJson)) {
    return { ok: false, error: 'HeyGen 响应格式无效' };
  }
  const root = responseJson as Record<string, unknown>;
  const rawData = 'data' in root && root.data !== undefined ? root.data : root;
  const sanitized = sanitizeJsonWithoutCredentials(rawData);
  const body: { data: unknown; hasMore?: boolean } = { data: sanitized };
  if (typeof root.has_more === 'boolean') {
    body.hasMore = root.has_more;
  }
  return { ok: true, body };
}

export function validateHeygenCreateVideoBody(
  rawBody: unknown,
): { ok: true; input: HeygenVideoCreateInput } | { ok: false; error: string; code: string } {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { ok: false, error: '请求体必须为 JSON 对象', code: 'INVALID_BODY' };
  }
  const allowedKeys = new Set(['avatarId', 'voiceId', 'script', 'aspectRatio', 'requestId']);
  for (const key of Object.keys(rawBody as Record<string, unknown>)) {
    if (!allowedKeys.has(key)) {
      return { ok: false, error: '请求包含不允许的字段', code: 'UNKNOWN_FIELD' };
    }
  }

  const record = rawBody as Record<string, unknown>;
  const avatarId = typeof record.avatarId === 'string' ? record.avatarId.trim() : '';
  if (!HEYGEN_ID_REGEX.test(avatarId)) {
    return { ok: false, error: 'avatarId 格式不合法', code: 'INVALID_AVATAR_ID' };
  }

  const voiceId = typeof record.voiceId === 'string' ? record.voiceId.trim() : '';
  if (!HEYGEN_ID_REGEX.test(voiceId)) {
    return { ok: false, error: 'voiceId 格式不合法', code: 'INVALID_VOICE_ID' };
  }

  if (typeof record.script !== 'string') {
    return { ok: false, error: 'script 必须为非空字符串', code: 'INVALID_SCRIPT' };
  }
  const script = record.script.trim();
  if (!script) {
    return { ok: false, error: '口播文案不能为空', code: 'EMPTY_SCRIPT' };
  }
  if (script.length > MAX_HEYGEN_SCRIPT_CHARS) {
    return {
      ok: false,
      error: `口播文案超出长度上限（最多 ${MAX_HEYGEN_SCRIPT_CHARS} 字符）`,
      code: 'SCRIPT_TOO_LONG',
    };
  }

  let aspectRatio: string | undefined;
  if (record.aspectRatio !== undefined) {
    if (typeof record.aspectRatio !== 'string' || !HEYGEN_ASPECT_RATIO_REGEX.test(record.aspectRatio.trim())) {
      return { ok: false, error: 'aspectRatio 参数不合法', code: 'INVALID_ASPECT_RATIO' };
    }
    aspectRatio = record.aspectRatio.trim();
  }

  let requestId: string | undefined;
  if (record.requestId !== undefined) {
    if (typeof record.requestId !== 'string' || !HEYGEN_REQUEST_ID_REGEX.test(record.requestId.trim())) {
      return { ok: false, error: 'requestId 格式不合法', code: 'INVALID_REQUEST_ID' };
    }
    requestId = record.requestId.trim();
  }

  return {
    ok: true,
    input: {
      avatarId,
      voiceId,
      script,
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(requestId ? { requestId } : {}),
    },
  };
}

function sanitizeSafeErrorMessage(rawError: unknown): string | undefined {
  let msg = '';
  if (typeof rawError === 'string') {
    msg = rawError.trim();
  } else if (rawError && typeof rawError === 'object') {
    const obj = rawError as { message?: unknown; code?: unknown; detail?: unknown };
    if (typeof obj.message === 'string' && obj.message.trim()) {
      msg = obj.message.trim();
    } else if (typeof obj.detail === 'string' && obj.detail.trim()) {
      msg = obj.detail.trim();
    } else if (typeof obj.code === 'string' && obj.code.trim()) {
      msg = `上游错误码: ${obj.code.trim()}`;
    }
  }
  if (!msg) {
    return undefined;
  }
  // 脱敏 URL 与疑似密钥凭据
  const stripped = msg
    .replace(/https?:\/\/\S+/gi, '[已脱敏链接]')
    .replace(/\b(?:sk|key|Bearer)[-_A-Za-z0-9.=]{8,}\b/gi, '[已脱敏凭据]')
    .slice(0, 240);
  return stripped || '数字人视频生成失败';
}

export function parseHeygenVideoStatusPayload(
  responseJson: unknown,
  fallbackVideoId?: string,
): { ok: true; data: HeygenVideoStatusResponse; videoUrl?: string } | { ok: false; error: string } {
  if (!responseJson || typeof responseJson !== 'object' || Array.isArray(responseJson)) {
    return { ok: false, error: 'HeyGen 视频响应格式无效' };
  }
  const root = responseJson as Record<string, unknown>;
  const source =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const rawId =
    typeof source.video_id === 'string' && source.video_id.trim()
      ? source.video_id.trim()
      : typeof source.id === 'string' && source.id.trim()
        ? source.id.trim()
        : fallbackVideoId ?? '';

  if (!rawId || !HEYGEN_ID_REGEX.test(rawId)) {
    return { ok: false, error: 'HeyGen 响应缺少有效的视频 ID' };
  }

  const status =
    typeof source.status === 'string' && source.status.trim() ? source.status.trim() : 'pending';

  const duration =
    typeof source.duration === 'number' && Number.isFinite(source.duration) && source.duration >= 0
      ? source.duration
      : undefined;

  const errorMsg = sanitizeSafeErrorMessage(source.error ?? root.error);
  const videoUrl =
    typeof source.video_url === 'string' && source.video_url.trim() ? source.video_url.trim() : undefined;

  const data: HeygenVideoStatusResponse = {
    videoId: rawId,
    status,
    ...(duration !== undefined ? { duration } : {}),
    ...(errorMsg ? { error: errorMsg } : {}),
  };

  return { ok: true, data, videoUrl };
}

export function isAllowedHeygenCdnUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (parsed.port && parsed.port !== '443') {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const allowed =
    host === 'heygen.ai' ||
    host.endsWith('.heygen.ai') ||
    host === 'heygen.com' ||
    host.endsWith('.heygen.com');
  return allowed ? parsed : null;
}

async function readJsonBodyWithLimit(
  req: IncomingMessage,
  maxBytes: number,
): Promise<{ ok: true; json: unknown } | { ok: false; status: number; code: string; error: string }> {
  const declaredLen = req.headers['content-length'];
  if (typeof declaredLen === 'string' && declaredLen.trim()) {
    const parsedLen = Number(declaredLen);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', error: '请求体过大' };
    }
  }

  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      total += buf.length;
      if (total > maxBytes) {
        return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', error: '请求体过大' };
      }
      chunks.push(buf);
    }
  } catch {
    return { ok: false, status: 400, code: 'READ_BODY_FAILED', error: '读取请求体失败' };
  }

  const rawText = Buffer.concat(chunks).toString('utf8').trim();
  if (!rawText) {
    return { ok: false, status: 400, code: 'EMPTY_BODY', error: '请求体不能为空' };
  }

  try {
    return { ok: true, json: JSON.parse(rawText) };
  } catch {
    return { ok: false, status: 400, code: 'INVALID_JSON_BODY', error: '请求体不是合法 JSON' };
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function mapUpstreamError(status: number): { status: number; code: string; error: string } {
  if (status === 401) {
    return {
      status: 401,
      code: 'UPSTREAM_UNAUTHORIZED',
      error: 'HeyGen 鉴权失败（401），请检查本机 .env.local 中的 WORKBENCH_HEYGEN_API_KEY 是否有效',
    };
  }
  if (status === 403) {
    return {
      status: 403,
      code: 'UPSTREAM_FORBIDDEN',
      error: 'HeyGen 拒绝访问（403），请检查 API 密钥权限或账号状态',
    };
  }
  if (status === 429) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      error: 'HeyGen 请求过于频繁（429 限流），请稍后再试',
    };
  }
  return {
    status: 502,
    code: 'UPSTREAM_ERROR',
    error: `HeyGen 上游服务返回异常（HTTP ${status}），请稍后重试`,
  };
}

function matchVideoRoute(
  urlPath: string,
): { kind: 'status' | 'file'; rawId: string } | null {
  const prefix = '/api/heygen/videos/';
  if (!urlPath.startsWith(prefix)) {
    return null;
  }
  const rest = urlPath.slice(prefix.length);
  if (!rest) {
    return null;
  }
  const parts = rest.split('/');
  if (parts.length === 1) {
    try {
      return { kind: 'status', rawId: decodeURIComponent(parts[0]) };
    } catch {
      return { kind: 'status', rawId: '' };
    }
  }
  if (parts.length === 2 && parts[1] === 'file') {
    try {
      return { kind: 'file', rawId: decodeURIComponent(parts[0]) };
    } catch {
      return { kind: 'file', rawId: '' };
    }
  }
  return null;
}

export function createHeygenMiddleware(options: HeygenMiddlewareOptions = {}) {
  const getEnv = options.getEnv ?? (() => process.env);
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_HEYGEN_TIMEOUT_MS;

  return async function heygenMiddleware(req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> {
    const urlPath = (req.url ?? '').split('?')[0];
    const videoRoute = matchVideoRoute(urlPath);
    const isKnownStaticRoute =
      urlPath === '/api/heygen/avatars' ||
      urlPath === '/api/heygen/looks' ||
      urlPath === '/api/heygen/voices' ||
      urlPath === '/api/heygen/videos';

    if (!isKnownStaticRoute && !videoRoute) {
      next();
      return;
    }

    if (!isSameOriginRequest(req)) {
      sendJson(res, 403, { error: '仅允许同源本机请求', code: 'FORBIDDEN_ORIGIN' });
      return;
    }

    const expectedMethod = urlPath === '/api/heygen/videos' ? 'POST' : 'GET';
    if (req.method !== expectedMethod) {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }

    if (videoRoute && !HEYGEN_ID_REGEX.test(videoRoute.rawId)) {
      sendJson(res, 400, { error: '视频 ID 格式不合法', code: 'INVALID_VIDEO_ID' });
      return;
    }

    let createInput: HeygenVideoCreateInput | undefined;
    if (urlPath === '/api/heygen/videos') {
      const bodyResult = await readJsonBodyWithLimit(req, MAX_HEYGEN_POST_BODY_BYTES);
      if (!bodyResult.ok) {
        sendJson(res, bodyResult.status, { error: bodyResult.error, code: bodyResult.code });
        return;
      }
      const validated = validateHeygenCreateVideoBody(bodyResult.json);
      if (!validated.ok) {
        sendJson(res, 400, { error: validated.error, code: validated.code });
        return;
      }
      createInput = validated.input;
    }

    const config = readServerHeygenConfig(getEnv());
    if (!config.configured) {
      sendJson(res, 503, {
        error: '服务端未配置 WORKBENCH_HEYGEN_API_KEY，请在本机 .env.local 中配置后重试',
        code: 'NOT_CONFIGURED',
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      if (urlPath === '/api/heygen/avatars') {
        const upstreamRes = await fetchImpl(HEYGEN_AVATARS_URL, {
          method: 'GET',
          redirect: 'error',
          headers: {
            Accept: 'application/json',
            'x-api-key': config.apiKey,
          },
          signal: controller.signal,
        });

        if (!upstreamRes.ok) {
          const mapped = mapUpstreamError(upstreamRes.status);
          sendJson(res, mapped.status, { error: mapped.error, code: mapped.code });
          return;
        }

        let upstreamJson: unknown;
        try {
          upstreamJson = await upstreamRes.json();
        } catch {
          sendJson(res, 502, { error: 'HeyGen 返回的响应不是合法 JSON', code: 'INVALID_JSON' });
          return;
        }

        const parsed = parseHeygenAvatarsResponse(upstreamJson);
        if (!parsed.ok) {
          sendJson(res, 502, { error: parsed.error, code: 'INVALID_RESPONSE' });
          return;
        }

        sendJson(res, 200, parsed.data);
        return;
      }

      if (urlPath === '/api/heygen/looks' || urlPath === '/api/heygen/voices') {
        const targetUrl = urlPath === '/api/heygen/looks' ? HEYGEN_LOOKS_URL : HEYGEN_VOICES_URL;
        const upstreamRes = await fetchImpl(targetUrl, {
          method: 'GET',
          redirect: 'error',
          headers: {
            Accept: 'application/json',
            'x-api-key': config.apiKey,
          },
          signal: controller.signal,
        });

        if (!upstreamRes.ok) {
          const mapped = mapUpstreamError(upstreamRes.status);
          sendJson(res, mapped.status, { error: mapped.error, code: mapped.code });
          return;
        }

        let upstreamJson: unknown;
        try {
          upstreamJson = await upstreamRes.json();
        } catch {
          sendJson(res, 502, { error: 'HeyGen 返回的响应不是合法 JSON', code: 'INVALID_JSON' });
          return;
        }

        const extracted = extractHeygenListPayload(upstreamJson);
        if (!extracted.ok) {
          sendJson(res, 502, { error: extracted.error, code: 'INVALID_RESPONSE' });
          return;
        }

        sendJson(res, 200, extracted.body);
        return;
      }

      if (urlPath === '/api/heygen/videos' && createInput) {
        const headers: Record<string, string> = {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'x-api-key': config.apiKey,
        };
        if (createInput.requestId) {
          headers['Idempotency-Key'] = createInput.requestId;
        }

        const payload: Record<string, unknown> = {
          type: 'avatar',
          avatar_id: createInput.avatarId,
          voice_id: createInput.voiceId,
          script: createInput.script,
          ...(createInput.aspectRatio ? { aspect_ratio: createInput.aspectRatio } : {}),
          output_format: 'mp4',
        };

        const upstreamRes = await fetchImpl(HEYGEN_VIDEOS_URL, {
          method: 'POST',
          redirect: 'error',
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        if (!upstreamRes.ok) {
          const mapped = mapUpstreamError(upstreamRes.status);
          sendJson(res, mapped.status, { error: mapped.error, code: mapped.code });
          return;
        }

        let upstreamJson: unknown;
        try {
          upstreamJson = await upstreamRes.json();
        } catch {
          sendJson(res, 502, { error: 'HeyGen 返回的响应不是合法 JSON', code: 'INVALID_JSON' });
          return;
        }

        const parsed = parseHeygenVideoStatusPayload(upstreamJson);
        if (!parsed.ok) {
          sendJson(res, 502, { error: parsed.error, code: 'INVALID_RESPONSE' });
          return;
        }

        sendJson(res, 200, parsed.data);
        return;
      }

      if (videoRoute) {
        const statusUrl = `${HEYGEN_VIDEOS_URL}/${encodeURIComponent(videoRoute.rawId)}`;
        const statusRes = await fetchImpl(statusUrl, {
          method: 'GET',
          redirect: 'error',
          headers: {
            Accept: 'application/json',
            'x-api-key': config.apiKey,
          },
          signal: controller.signal,
        });

        if (!statusRes.ok) {
          const mapped = mapUpstreamError(statusRes.status);
          sendJson(res, mapped.status, { error: mapped.error, code: mapped.code });
          return;
        }

        let statusJson: unknown;
        try {
          statusJson = await statusRes.json();
        } catch {
          sendJson(res, 502, { error: 'HeyGen 返回的响应不是合法 JSON', code: 'INVALID_JSON' });
          return;
        }

        const parsedStatus = parseHeygenVideoStatusPayload(statusJson, videoRoute.rawId);
        if (!parsedStatus.ok) {
          sendJson(res, 502, { error: parsedStatus.error, code: 'INVALID_RESPONSE' });
          return;
        }

        if (videoRoute.kind === 'status') {
          sendJson(res, 200, parsedStatus.data);
          return;
        }

        // GET /api/heygen/videos/:id/file
        if (parsedStatus.data.status !== 'completed') {
          sendJson(res, 409, { error: '数字人视频尚未生成完成，暂不可下载', code: 'VIDEO_NOT_READY' });
          return;
        }

        if (!parsedStatus.videoUrl) {
          sendJson(res, 502, { error: '上游未返回有效的视频下载地址', code: 'MISSING_VIDEO_URL' });
          return;
        }

        const safeCdnUrl = isAllowedHeygenCdnUrl(parsedStatus.videoUrl);
        if (!safeCdnUrl) {
          sendJson(res, 502, { error: '上游视频资源地址未通过安全域名校验', code: 'UNSAFE_VIDEO_URL' });
          return;
        }

        const mediaRes = await fetchImpl(safeCdnUrl.toString(), {
          method: 'GET',
          redirect: 'error',
          headers: {
            Accept: 'video/mp4,video/*;q=0.9,application/octet-stream;q=0.8',
          },
          signal: controller.signal,
        });

        if (!mediaRes.ok) {
          sendJson(res, 502, { error: '拉取数字人视频文件失败，请稍后重试', code: 'VIDEO_FETCH_FAILED' });
          return;
        }

        const rawContentType = (mediaRes.headers.get('content-type') ?? '').toLowerCase();
        const mediaEssence = rawContentType.split(';')[0].trim();
        const validMediaType =
          mediaEssence === 'video/mp4' ||
          mediaEssence.startsWith('video/') ||
          mediaEssence === 'application/octet-stream';
        if (!validMediaType) {
          sendJson(res, 502, { error: '上游返回的文件类型不是有效视频', code: 'INVALID_VIDEO_CONTENT_TYPE' });
          return;
        }

        const contentLengthHeader = mediaRes.headers.get('content-length');
        let parsedLength: number | undefined;
        if (contentLengthHeader !== null && contentLengthHeader.trim() !== '') {
          const len = Number(contentLengthHeader);
          if (!Number.isFinite(len) || len <= 0) {
            sendJson(res, 502, { error: '上游返回的视频文件长度无效', code: 'INVALID_VIDEO_LENGTH' });
            return;
          }
          if (len > MAX_HEYGEN_VIDEO_FILE_BYTES) {
            sendJson(res, 502, { error: '上游视频文件体积超出允许上限', code: 'VIDEO_TOO_LARGE' });
            return;
          }
          parsedLength = Math.trunc(len);
        }

        res.statusCode = 200;
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Cache-Control', 'no-store');
        if (parsedLength !== undefined) {
          res.setHeader('Content-Length', String(parsedLength));
        }

        if (mediaRes.body && typeof mediaRes.body.getReader === 'function') {
          const reader = mediaRes.body.getReader();
          let streamedBytes = 0;
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) {
                break;
              }
              if (value && value.byteLength > 0) {
                streamedBytes += value.byteLength;
                if (streamedBytes > MAX_HEYGEN_VIDEO_FILE_BYTES) {
                  await reader.cancel().catch(() => undefined);
                  res.destroy();
                  return;
                }
                const ok = res.write(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
                if (!ok) {
                  await new Promise<void>((resolve) => res.once('drain', resolve));
                }
              }
            }
            if (streamedBytes === 0) {
              res.destroy();
              return;
            }
            res.end();
          } catch {
            await reader.cancel().catch(() => undefined);
            res.destroy();
          }
          return;
        }

        const arrayBuf = await mediaRes.arrayBuffer();
        if (arrayBuf.byteLength <= 0 || arrayBuf.byteLength > MAX_HEYGEN_VIDEO_FILE_BYTES) {
          if (!res.headersSent) {
            sendJson(res, 502, { error: '上游返回的视频文件长度无效', code: 'INVALID_VIDEO_LENGTH' });
          } else {
            res.destroy();
          }
          return;
        }
        res.end(Buffer.from(arrayBuf));
        return;
      }
    } catch (err) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const isAbort = err instanceof Error && err.name === 'AbortError';
      if (isAbort) {
        sendJson(res, 504, { error: 'HeyGen 查询超时，请稍后重试', code: 'TIMEOUT' });
      } else {
        sendJson(res, 502, { error: '连接 HeyGen 服务时发生网络错误', code: 'UPSTREAM_EXCEPTION' });
      }
    } finally {
      clearTimeout(timer);
    }
  };
}
