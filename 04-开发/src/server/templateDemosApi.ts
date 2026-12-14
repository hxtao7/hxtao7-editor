import { existsSync } from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRecordingsMiddleware } from './recordingsApi';

const SHOT_TEMPLATE_IDS = [
  'shot-brand-ink',
  'shot-data-landscape',
  'shot-icon-field',
  'shot-orbit-title',
  'shot-stroke-build',
  'shot-word-roll',
  'shot-riso',
  'shot-spotlight',
  'shot-tilted-page',
  'shot-grazing-camera',
] as const;

const SHOT_DEMO_ROUTES: Record<string, readonly string[]> = Object.fromEntries(
  SHOT_TEMPLATE_IDS.flatMap((id) => [
    [`/api/template-demos/${id}`, [`template-${id}-portrait`]],
    [`/api/template-demos/${id}-landscape`, [`template-${id}-landscape`]],
  ]),
);

const TEMPLATE_DEMO_ROUTES: Record<string, readonly string[]> = {
  '/api/template-demos/subject-headline': ['template-subject-headline'],
  '/api/template-demos/subject-planes': ['template-subject-planes'],
  '/api/template-demos/subject-words': ['template-subject-words'],
  '/api/template-demos/image-focus': [
    'template-image-focus-local-portrait',
    'template-image-focus-public-portrait',
    'template-image-focus-demo',
  ],
  '/api/template-demos/pip-motion': [
    'template-pip-motion-local-portrait',
    'template-pip-motion-public-portrait',
    'template-pip-motion-demo',
  ],
  '/api/template-demos/image-focus-landscape': [
    'template-image-focus-local-landscape',
    'template-image-focus-public-landscape',
  ],
  '/api/template-demos/pip-motion-landscape': [
    'template-pip-motion-local-landscape',
    'template-pip-motion-public-landscape',
  ],
  '/api/template-demos/pip-browser-window': ['template-pip-browser-window-portrait'],
  '/api/template-demos/pip-browser-window-landscape': ['template-pip-browser-window-landscape'],
  '/api/template-demos/pip-person-split': ['template-pip-person-split-portrait'],
  '/api/template-demos/pip-person-split-landscape': ['template-pip-person-split-landscape'],
  '/api/template-demos/pip-screen-focus': ['template-pip-screen-focus-portrait'],
  '/api/template-demos/pip-screen-focus-landscape': ['template-pip-screen-focus-landscape'],
  '/api/template-demos/person-card-orbit': ['template-person-card-orbit-portrait'],
  '/api/template-demos/person-card-orbit-landscape': ['template-person-card-orbit-landscape'],
  '/api/template-demos/person-card-fan': ['template-person-card-fan-portrait'],
  '/api/template-demos/person-card-fan-landscape': ['template-person-card-fan-landscape'],
  '/api/template-demos/card-ring-spin': ['template-card-ring-spin-portrait'],
  '/api/template-demos/card-ring-spin-landscape': ['template-card-ring-spin-landscape'],
  '/api/template-demos/card-flip-reveal': ['template-card-flip-reveal-portrait'],
  '/api/template-demos/card-flip-reveal-landscape': ['template-card-flip-reveal-landscape'],
  ...SHOT_DEMO_ROUTES,
};

function resolveDemoBasename(demosDir: string, candidates: readonly string[]): string {
  return (
    candidates.find((basename) => existsSync(path.join(demosDir, `${basename}.mp4`))) ??
    candidates[0]
  );
}

export interface TemplateDemosMiddlewareOptions {
  demosDir: string;
}

/**
 * 为内置模板示例视频（竖版与横版）提供固定只读、同源且支持 Range/HEAD 的本地流式路由。
 * 复用 recordingsApi 的同源校验与 Range 分片读取，不暴露目录列表、不接受动态路径或上传。
 */
export function createTemplateDemosMiddleware(options: TemplateDemosMiddlewareOptions) {
  const recordingsMiddleware = createRecordingsMiddleware({
    recordingsDir: options.demosDir,
  });

  return async function templateDemosMiddleware(
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): Promise<void> {
    const urlPath = (req.url ?? '').split('?')[0];
    if (!Object.prototype.hasOwnProperty.call(TEMPLATE_DEMO_ROUTES, urlPath)) {
      next();
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }

    const originalUrl = req.url;
    const basename = resolveDemoBasename(options.demosDir, TEMPLATE_DEMO_ROUTES[urlPath]);
    req.url = `/api/recordings/${basename}`;
    try {
      await recordingsMiddleware(req, res, next);
    } finally {
      req.url = originalUrl;
    }
  };
}
