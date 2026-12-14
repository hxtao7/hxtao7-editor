import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRecordingsMiddleware } from './recordingsApi';

const CARD_DEMO_ASSET_ROUTES: Record<string, string> = {
  '/api/card-demo-assets/foreground-portrait': 'card-scene-foreground-portrait',
  '/api/card-demo-assets/foreground-landscape': 'card-scene-foreground-landscape',
  '/api/card-demo-assets/background-portrait': 'card-scene-background-portrait',
  '/api/card-demo-assets/background-landscape': 'card-scene-background-landscape',
};

export interface CardDemoAssetsMiddlewareOptions {
  assetsDir: string;
}

/**
 * 为卡片场景示例素材（前景透明 WebM 与背景 MP4）提供固定只读、同源且支持 Range/HEAD 的本地流式路由。
 * 复用 recordingsApi 的同源校验、.webm/.mp4 自动查找与 Range 分片读取，无写接口。
 */
export function createCardDemoAssetsMiddleware(options: CardDemoAssetsMiddlewareOptions) {
  const recordingsMiddleware = createRecordingsMiddleware({
    recordingsDir: options.assetsDir,
  });

  return async function cardDemoAssetsMiddleware(
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): Promise<void> {
    const urlPath = (req.url ?? '').split('?')[0];
    if (!Object.prototype.hasOwnProperty.call(CARD_DEMO_ASSET_ROUTES, urlPath)) {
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
    req.url = `/api/recordings/${CARD_DEMO_ASSET_ROUTES[urlPath]}`;
    try {
      await recordingsMiddleware(req, res, next);
    } finally {
      req.url = originalUrl;
    }
  };
}
