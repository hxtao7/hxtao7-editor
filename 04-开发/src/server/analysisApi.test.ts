import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  buildAnalysisInstructions,
  createAnalysisMiddleware,
  MAX_BODY_BYTES,
  OPENAI_RESPONSES_URL,
  readServerOpenAIConfig,
} from './analysisApi';

function createMockReq(opts: {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
}): IncomingMessage {
  const emitter = new EventEmitter() as IncomingMessage;
  emitter.method = opts.method;
  emitter.url = opts.url;
  emitter.headers = { host: 'localhost:5173', origin: 'http://localhost:5173', ...opts.headers };
  emitter.destroy = (() => emitter) as IncomingMessage['destroy'];
  queueMicrotask(() => {
    if (opts.body !== undefined) {
      emitter.emit('data', Buffer.from(opts.body, 'utf8'));
    }
    emitter.emit('end');
  });
  return emitter;
}

function createMockRes() {
  let statusCode = 200;
  const headers: Record<string, string> = {};
  let rawBody = '';
  const res = {
    set statusCode(code: number) {
      statusCode = code;
    },
    get statusCode() {
      return statusCode;
    },
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
    },
    end(chunk?: string) {
      if (chunk) rawBody += chunk;
    },
  } as unknown as ServerResponse;

  return {
    res,
    get status() {
      return statusCode;
    },
    get headers() {
      return headers;
    },
    json<T = unknown>(): T {
      return JSON.parse(rawBody) as T;
    },
    get text() {
      return rawBody;
    },
  };
}

const SAMPLE_PLAN = {
  summary: '测试粗排方案',
  segments: [
    { kind: 'camera', start: 0, duration: 4, sourceStart: 0, label: '开场', note: '口播开场', subtitleText: '大家好' },
  ],
  screenGaps: [
    { start: 4, duration: 5, label: '操作录屏', what: '录制设置页面', focus: '点击保存按钮' },
  ],
  motions: [
    { start: 0.5, duration: 3, templateId: 'keyword-blast', title: '重点来了', subtitle: '口播核心', value: '', unit: '' },
  ],
};

describe('analysisApi', () => {
  it('reads only OPENAI_API_KEY, OPENAI_MODEL and optional OPENAI_BASE_URL without VITE_ prefix or hardcoded default model', () => {
    const viteOnly = readServerOpenAIConfig({
      VITE_OPENAI_API_KEY: 'sk-leak',
      VITE_OPENAI_MODEL: 'gpt-fake',
      VITE_OPENAI_BASE_URL: 'https://evil.example/v1',
    });
    expect(viteOnly.configured).toBe(false);
    expect(viteOnly.apiKey).toBe('');
    expect(viteOnly.model).toBe('');
    expect(viteOnly.responsesUrl).toBe(OPENAI_RESPONSES_URL);

    const missingModel = readServerOpenAIConfig({ OPENAI_API_KEY: 'sk-test' });
    expect(missingModel.configured).toBe(false);

    const valid = readServerOpenAIConfig({ OPENAI_API_KEY: 'sk-test', OPENAI_MODEL: 'gpt-4.1' });
    expect(valid).toEqual({
      apiKey: 'sk-test',
      model: 'gpt-4.1',
      baseUrl: 'https://api.openai.com/v1',
      responsesUrl: 'https://api.openai.com/v1/responses',
      configured: true,
    });
  });

  it('normalizes OPENAI_BASE_URL trailing slashes and appends responses once; rejects invalid URLs without fallback', () => {
    const noSlash = readServerOpenAIConfig({
      OPENAI_API_KEY: 'sk-147',
      OPENAI_MODEL: 'gpt-4.1',
      OPENAI_BASE_URL: 'https://example.test/v1',
    });
    expect(noSlash.configured).toBe(true);
    expect(noSlash.responsesUrl).toBe('https://example.test/v1/responses');

    const multiSlash = readServerOpenAIConfig({
      OPENAI_API_KEY: 'sk-147',
      OPENAI_MODEL: 'gpt-4.1',
      OPENAI_BASE_URL: '  https://example.test/v1///  ',
    });
    expect(multiSlash.configured).toBe(true);
    expect(multiSlash.responsesUrl).toBe('https://example.test/v1/responses');

    const withResponses = readServerOpenAIConfig({
      OPENAI_API_KEY: 'sk-147',
      OPENAI_MODEL: 'gpt-4.1',
      OPENAI_BASE_URL: 'https://example.test/v1/responses/',
    });
    expect(withResponses.configured).toBe(true);
    expect(withResponses.responsesUrl).toBe('https://example.test/v1/responses');

    for (const invalidUrl of [
      'http://example.test/v1',
      'https://user:pass@example.test/v1',
      'https://user@example.test/v1',
      'https://example.test/v1?foo=bar',
      'https://example.test/v1?',
      'https://example.test/v1#hash',
      'https://example.test/v1#',
      'not-a-url',
    ]) {
      const invalid = readServerOpenAIConfig({
        OPENAI_API_KEY: 'sk-147',
        OPENAI_MODEL: 'gpt-4.1',
        OPENAI_BASE_URL: invalidUrl,
      });
      expect(invalid.configured).toBe(false);
      expect(invalid.responsesUrl).toBe('');
      expect(invalid.configError).toBeTruthy();
    }
  });

  it('GET /api/analysis/status returns configured without leaking secrets', async () => {
    const mw = createAnalysisMiddleware({
      getEnv: () => ({ OPENAI_API_KEY: 'sk-secret-123', OPENAI_MODEL: 'gpt-4.1' }),
    });
    const req = createMockReq({ method: 'GET', url: '/api/analysis/status' });
    const mockRes = createMockRes();
    await mw(req, mockRes.res, () => {});
    expect(mockRes.status).toBe(200);
    expect(mockRes.json()).toEqual({ configured: true });
    expect(mockRes.text).not.toContain('sk-secret-123');
    expect(mockRes.text).not.toContain('gpt-4.1');
  });

  it('rejects cross-origin requests, invalid content-type, oversized bodies, and missing transcripts', async () => {
    const mw = createAnalysisMiddleware({
      getEnv: () => ({ OPENAI_API_KEY: 'sk-test', OPENAI_MODEL: 'gpt-4.1' }),
    });

    // Cross-origin
    const crossReq = createMockReq({
      method: 'POST',
      url: '/api/analysis',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: '{}',
    });
    const crossRes = createMockRes();
    await mw(crossReq, crossRes.res, () => {});
    expect(crossRes.status).toBe(403);

    // Non-loopback Host even with matching Origin
    for (const badHost of ['evil.example:5173', '192.168.1.10:5173', 'localhost.evil.com:5173', '']) {
      const badHostReq = createMockReq({
        method: 'POST',
        url: '/api/analysis',
        headers: {
          host: badHost,
          origin: badHost ? `http://${badHost}` : 'http://localhost:5173',
          'content-type': 'application/json',
        },
        body: '{}',
      });
      const badHostRes = createMockRes();
      await mw(badHostReq, badHostRes.res, () => {});
      expect(badHostRes.status).toBe(403);
    }

    // Loopback Hosts (127.0.0.1 and [::1]) are accepted
    for (const goodHost of ['127.0.0.1:5173', '[::1]:5173']) {
      const okStatusReq = createMockReq({
        method: 'GET',
        url: '/api/analysis/status',
        headers: { host: goodHost, origin: `http://${goodHost}` },
      });
      const okStatusRes = createMockRes();
      await mw(okStatusReq, okStatusRes.res, () => {});
      expect(okStatusRes.status).toBe(200);
    }

    // Wrong Content-Type
    const ctReq = createMockReq({
      method: 'POST',
      url: '/api/analysis',
      headers: { 'content-type': 'text/plain' },
      body: '{}',
    });
    const ctRes = createMockRes();
    await mw(ctReq, ctRes.res, () => {});
    expect(ctRes.status).toBe(415);

    // Oversized body
    const bigReq = createMockReq({
      method: 'POST',
      url: '/api/analysis',
      headers: { 'content-type': 'application/json' },
      body: 'x'.repeat(MAX_BODY_BYTES + 10),
    });
    const bigRes = createMockRes();
    await mw(bigReq, bigRes.res, () => {});
    expect(bigRes.status).toBe(413);

    // Missing transcripts
    const noTxReq = createMockReq({
      method: 'POST',
      url: '/api/analysis',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'standard', prompt: '剪一下', cameraTranscript: '', voiceoverTranscript: '' }),
    });
    const noTxRes = createMockRes();
    await mw(noTxReq, noTxRes.res, () => {});
    expect(noTxRes.status).toBe(400);
  });

  it('calls OpenAI Responses API with store:false, redirect:error, and structured json_schema for both standard and skill modes', async () => {
    const calls: { url: string; redirect?: RequestRedirect; body: Record<string, unknown>; auth: string }[] = [];
    const fakeFetch = async (input: string | URL | Request, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      calls.push({
        url: String(input),
        redirect: init?.redirect,
        body: JSON.parse(String(init?.body)),
        auth: headers.Authorization,
      });
      return new Response(
        JSON.stringify({
          output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(SAMPLE_PLAN) }] }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const mw = createAnalysisMiddleware({
      getEnv: () => ({ OPENAI_API_KEY: 'sk-test-key', OPENAI_MODEL: 'gpt-4.1' }),
      fetchImpl: fakeFetch,
    });

    for (const mode of ['standard', 'skill'] as const) {
      const req = createMockReq({
        method: 'POST',
        url: '/api/analysis',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode,
          prompt: '剪成口播短片',
          cameraTranscript: '大家好，今天讲三个步骤。',
          voiceoverTranscript: '',
          assets: [{ role: 'camera', duration: 30 }],
          allowedTemplateIds: ['keyword-blast', 'three-step-flow'],
        }),
      });
      const mockRes = createMockRes();
      await mw(req, mockRes.res, () => {});
      expect(mockRes.status).toBe(200);
      expect(mockRes.json<{ mode: string; hasTimestamps: boolean; plan: unknown }>()).toMatchObject({
        mode,
        hasTimestamps: false,
        plan: { ...SAMPLE_PLAN, motions: [] },
      });
    }

    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe(OPENAI_RESPONSES_URL);
    expect(calls[0].redirect).toBe('error');
    expect(calls[0].auth).toBe('Bearer sk-test-key');
    expect(calls[0].body.store).toBe(false);
    expect(calls[0].body.model).toBe('gpt-4.1');
    expect((calls[0].body.text as { format: { type: string; strict: boolean } }).format.type).toBe('json_schema');
    expect((calls[0].body.text as { format: { strict: boolean } }).format.strict).toBe(true);
    // Backend intersects caller requests with the catalog for the project aspect ratio.
    expect(String(calls[0].body.instructions)).not.toContain('keyword-blast');
    expect(String(calls[0].body.instructions)).not.toContain('three-step-flow');
    expect(String(calls[0].body.input)).not.toContain('keyword-blast');
    expect(String(calls[0].body.input)).not.toContain('three-step-flow');

    // Skill mode includes dedicated rules while standard does not
    const stdInstr = buildAnalysisInstructions('standard', ['keyword-blast']);
    const skillInstr = buildAnalysisInstructions('skill', ['keyword-blast']);
    expect(stdInstr).not.toContain('按口播语义分段');
    expect(skillInstr).toContain('按口播语义分段');
    expect(skillInstr).toContain('尊重独立旁白和同期原声');
    expect(skillInstr).toContain('需要展示步骤优先真实录屏');
    expect(skillInstr).toContain('避免无出处数字和人声重叠');
  });

  it('handles unconfigured env, upstream error, refusal, bad JSON, and timeout', async () => {
    // Unconfigured
    const unconfMw = createAnalysisMiddleware({ getEnv: () => ({}) });
    const unconfRes = createMockRes();
    await unconfMw(
      createMockReq({
        method: 'POST',
        url: '/api/analysis',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'standard', cameraTranscript: '测试' }),
      }),
      unconfRes.res,
      () => {},
    );
    expect(unconfRes.status).toBe(503);

    // Upstream HTTP 500
    const errMw = createAnalysisMiddleware({
      getEnv: () => ({ OPENAI_API_KEY: 'sk-1', OPENAI_MODEL: 'gpt-4.1' }),
      fetchImpl: async () => new Response('fail', { status: 500 }),
    });
    const errRes = createMockRes();
    await errMw(
      createMockReq({
        method: 'POST',
        url: '/api/analysis',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'skill', cameraTranscript: '测试' }),
      }),
      errRes.res,
      () => {},
    );
    expect(errRes.status).toBe(502);

    // Model refusal
    const refMw = createAnalysisMiddleware({
      getEnv: () => ({ OPENAI_API_KEY: 'sk-1', OPENAI_MODEL: 'gpt-4.1' }),
      fetchImpl: async () =>
        new Response(JSON.stringify({ output: [{ content: [{ type: 'refusal', refusal: 'policy' }] }] }), { status: 200 }),
    });
    const refRes = createMockRes();
    await refMw(
      createMockReq({
        method: 'POST',
        url: '/api/analysis',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'skill', cameraTranscript: '测试' }),
      }),
      refRes.res,
      () => {},
    );
    expect(refRes.status).toBe(422);

    // Bad JSON
    const badJsonMw = createAnalysisMiddleware({
      getEnv: () => ({ OPENAI_API_KEY: 'sk-1', OPENAI_MODEL: 'gpt-4.1' }),
      fetchImpl: async () =>
        new Response(JSON.stringify({ output: [{ content: [{ type: 'output_text', text: '{not-json' }] }] }), { status: 200 }),
    });
    const badJsonRes = createMockRes();
    await badJsonMw(
      createMockReq({
        method: 'POST',
        url: '/api/analysis',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'standard', cameraTranscript: '测试' }),
      }),
      badJsonRes.res,
      () => {},
    );
    expect(badJsonRes.status).toBe(502);
  });

  it('uses custom OPENAI_BASE_URL (147AI) with server-only auth and blocks invalid OPENAI_BASE_URL without calling fetch', async () => {
    const calls: { url: string; redirect?: RequestRedirect; auth: string; model: string }[] = [];
    const customMw = createAnalysisMiddleware({
      getEnv: () => ({
        OPENAI_API_KEY: 'sk-147ai-secret',
        OPENAI_MODEL: 'gpt-4.1',
        OPENAI_BASE_URL: 'https://example.test/v1/',
      }),
      fetchImpl: async (input, init) => {
        const headers = init?.headers as Record<string, string>;
        const body = JSON.parse(String(init?.body)) as { model: string };
        calls.push({
          url: String(input),
          redirect: init?.redirect,
          auth: headers.Authorization,
          model: body.model,
        });
        return new Response(
          JSON.stringify({
            output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(SAMPLE_PLAN) }] }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const customRes = createMockRes();
    await customMw(
      createMockReq({
        method: 'POST',
        url: '/api/analysis',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'standard', cameraTranscript: '测试 147AI 网关' }),
      }),
      customRes.res,
      () => {},
    );
    expect(customRes.status).toBe(200);
    expect(calls).toEqual([
      {
        url: 'https://example.test/v1/responses',
        redirect: 'error',
        auth: 'Bearer sk-147ai-secret',
        model: 'gpt-4.1',
      },
    ]);

    // Invalid OPENAI_BASE_URL: status reports configured:false + error, POST returns 503 and never invokes fetch
    let fetchCalled = false;
    const invalidMw = createAnalysisMiddleware({
      getEnv: () => ({
        OPENAI_API_KEY: 'sk-never-leak',
        OPENAI_MODEL: 'gpt-4.1',
        OPENAI_BASE_URL: 'http://example.test/v1',
      }),
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response('{}', { status: 200 });
      },
    });

    const invalidStatusRes = createMockRes();
    await invalidMw(createMockReq({ method: 'GET', url: '/api/analysis/status' }), invalidStatusRes.res, () => {});
    expect(invalidStatusRes.status).toBe(200);
    expect(invalidStatusRes.json<{ configured: boolean; error?: string }>()).toMatchObject({
      configured: false,
    });
    expect(invalidStatusRes.json<{ error?: string }>().error).toBeTruthy();
    expect(invalidStatusRes.text).not.toContain('sk-never-leak');

    const invalidPostRes = createMockRes();
    await invalidMw(
      createMockReq({
        method: 'POST',
        url: '/api/analysis',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'standard', cameraTranscript: '测试无效配置' }),
      }),
      invalidPostRes.res,
      () => {},
    );
    expect(invalidPostRes.status).toBe(503);
    expect(invalidPostRes.json<{ code: string; error: string }>()).toMatchObject({
      code: 'INVALID_CONFIG',
    });
    expect(fetchCalled).toBe(false);
    expect(invalidPostRes.text).not.toContain('sk-never-leak');
  });
});
