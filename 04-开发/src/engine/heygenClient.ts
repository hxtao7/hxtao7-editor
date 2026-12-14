import type { HeygenAvatarsResponse } from '../server/heygenApi';

export type { HeygenAvatarItem, HeygenAvatarsResponse } from '../server/heygenApi';

export async function fetchHeygenAvatars(signal?: AbortSignal): Promise<HeygenAvatarsResponse> {
  const res = await fetch('/api/heygen/avatars', { method: 'GET', signal });
  const data = (await res.json().catch(() => ({}))) as {
    error?: unknown;
    avatars?: unknown;
    hasMore?: unknown;
  };

  if (!res.ok) {
    const msg = typeof data.error === 'string' && data.error.trim() ? data.error : `获取数字人形象失败（HTTP ${res.status}）`;
    throw new Error(msg);
  }

  if (!Array.isArray(data.avatars)) {
    throw new Error('服务端返回的 HeyGen 形象列表格式无效');
  }

  return {
    avatars: data.avatars.map((item) => {
      const a = item as { id?: unknown; name?: unknown; status?: unknown; looksCount?: unknown };
      return {
        id: typeof a.id === 'string' ? a.id : '',
        name: typeof a.name === 'string' ? a.name : '',
        status: typeof a.status === 'string' ? a.status : 'unknown',
        looksCount: typeof a.looksCount === 'number' && Number.isFinite(a.looksCount) ? a.looksCount : 0,
      };
    }),
    hasMore: Boolean(data.hasMore),
  };
}
