export const WORKBENCH_GPT_MODELS = {
  'gpt-6.2-sol': 'GPT-6.2 Sol',
  'gpt-6.2-astra': 'GPT-6.2 Astra',
} as const;

export type WorkbenchGptModel = string;

export interface WorkbenchAgentModel {
  id: WorkbenchGptModel;
  label: string;
  provider: 'codex' | 'antigravity';
}
export const DEFAULT_WORKBENCH_GPT_MODEL: WorkbenchGptModel = 'gpt-6.2-sol';

export function isWorkbenchGptModel(value: unknown): value is WorkbenchGptModel {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(WORKBENCH_GPT_MODELS, value);
}
