import type { WorkbenchAgentModel } from './gptModels';

export type UsageWindow = {
  minutes: number;
  remainingPercent: number;
  resetsAt: string | null;
};

export type UsageGroup = {
  provider: WorkbenchAgentModel['provider'];
  id: string;
  label: string;
  modelSlug?: string;
  windows: UsageWindow[];
};

export function usageGroupForModel(model: WorkbenchAgentModel, groups: UsageGroup[]) {
  if (model.provider === 'codex') {
    return groups.find(group => group.provider === 'codex' && group.modelSlug === model.id) ??
      groups.find(group => group.provider === 'codex' && group.id === 'codex');
  }
  const groupId = model.id.startsWith('gemini-') ? 'gemini' : model.id.startsWith('claude-') || model.id.startsWith('gpt-') ? '3p' : '';
  return groups.find(group => group.provider === 'antigravity' && group.id === groupId);
}
