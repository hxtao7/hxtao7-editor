import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { usageGroupForModel, type UsageGroup } from '../constants/agentQuota';
import type { WorkbenchAgentModel } from '../constants/gptModels';

const resetTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const percent = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });

export function AgentQuota({ model }: { model: WorkbenchAgentModel }) {
  const [groups, setGroups] = useState<UsageGroup[] | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;
    async function load() {
      if (inFlight || document.hidden) return;
      inFlight = true;
      setBusy(true);
      try {
        const response = await fetch('/api/analysis/quotas', { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error('Quota request failed');
        const data = await response.json() as { groups: UsageGroup[] };
        if (!controller.signal.aborted) setGroups(data.groups);
      } catch {
        if (!controller.signal.aborted) setGroups([]);
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
    void load();
    const timer = window.setInterval(load, 60000);
    document.addEventListener('visibilitychange', load);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [refresh]);
  const group = usageGroupForModel(model, groups ?? []);
  return (
    <section className="agent-quota" aria-label="模型共享额度" data-testid="agent-quota">
      <div className="agent-quota-head">
        <strong>{group?.label ?? '模型额度'}</strong>
        <button type="button" className="mini-btn" disabled={busy} onClick={() => setRefresh(value => value + 1)}>
          <RefreshCw size={12} aria-hidden="true" /> 刷新
        </button>
      </div>
      {!group ? <div>{groups === null || busy ? '正在查询额度…' : '暂时无法读取这组额度'}</div> :
        <ul>{group.windows.map(window => (
          <li key={window.minutes}>
            <span>{window.minutes === 300 ? '5 小时' : window.minutes === 10080 ? '每周' : window.minutes + ' 分钟'}</span>
            <strong>剩余 {window.remainingPercent > 0 && window.remainingPercent < 0.1 ? '<0.1' : percent.format(window.remainingPercent)}%</strong>
            <span>{window.resetsAt ? resetTime.format(new Date(window.resetsAt)) + ' 重置' : '重置时间未提供'}</span>
          </li>
        ))}</ul>}
    </section>
  );
}
