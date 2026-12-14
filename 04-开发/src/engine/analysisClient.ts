import type { AnalysisMode, MediaAsset, ScreenRecording } from '../types';
import type { RawModelPlan } from '../server/analysisApi';
import type { WorkbenchAgentModel, WorkbenchGptModel } from '../constants/gptModels';

export interface AnalysisStatusResponse {
  configured: boolean;
  models: WorkbenchAgentModel[];
  defaultModel?: string;
}

export interface RemoteAnalysisParams {
  mode: AnalysisMode;
  model?: WorkbenchGptModel;
  prompt: string;
  cameraTranscript: string;
  voiceoverTranscript: string;
  assets: MediaAsset[];
  referenceUrl?: string;
  referenceMediaId?: string;
  referenceImageId?: string;
  aspectRatio?: '16:9' | '9:16';
  screenRecordings?: ScreenRecording[];
}

export interface RemoteAnalysisSuccess {
  mode: AnalysisMode;
  hasTimestamps: boolean;
  plan: RawModelPlan;
  reference?: {duration:number;frameCount:number};
}

export async function fetchAnalysisStatus(signal?: AbortSignal): Promise<AnalysisStatusResponse> {
  const res = await fetch('/api/analysis/status', { method: 'GET', signal });
  if (!res.ok) {
    throw new Error(`无法获取分析配置状态（HTTP ${res.status}）`);
  }
  const data = (await res.json()) as Partial<AnalysisStatusResponse>;
  return { configured: Boolean(data.configured), models: data.models ?? [], defaultModel: data.defaultModel };
}

export async function requestRemoteAnalysis(
  params: RemoteAnalysisParams,
  signal?: AbortSignal,
): Promise<RemoteAnalysisSuccess> {
  // 完整媒体留在本机，剪辑 Agent 收到文稿、素材摘要和后台抽样画面。
  const videoSamples = new Set(params.assets.filter(asset =>
    asset.sourceKind === 'timeline-import' && asset.role === 'camera' && asset.localMediaId
  ).slice(0, 4).map(asset => asset.id));
  const body = {
    mode: params.mode,
    model: params.model,
    prompt: params.prompt.trim(),
    cameraTranscript: params.cameraTranscript.trim(),
    voiceoverTranscript: params.voiceoverTranscript.trim(),
    assets: params.assets.map(a => ({
      role: a.role, duration: a.duration, sourceId: a.id,
      ...(a.sourceKind === 'timeline-import' ? {
        sourceName: a.name.slice(0, 80), sourceTranscript: a.sourceTranscript,
        ...(videoSamples.has(a.id) ? { projectVideoId: a.localMediaId } : {}),
      } : {}),
    })),
    aspectRatio: params.aspectRatio,
    referenceImageId: params.referenceImageId,
    ...((params.referenceUrl || params.referenceMediaId) ? {referenceUrl:params.referenceUrl,referenceMediaId:params.referenceMediaId,libraryRecordings:(params.screenRecordings??[]).map(({id,name,duration})=>({id,name,duration}))} : {}),
  };

  const json = JSON.stringify(body);
  if (new TextEncoder().encode(json).length > 128 * 1024 && params.assets.some(asset => asset.sourceTranscript)) {
    throw new Error('这些素材的转写内容太长，单次分析装不下。素材仍在时间轴上，请拆成短一些的项目分开粗排。');
  }

  const res = await fetch('/api/analysis', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: json,
    signal,
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    mode?: AnalysisMode;
    hasTimestamps?: boolean;
    plan?: RawModelPlan;
    reference?: RemoteAnalysisSuccess['reference'];
  };

  if (!res.ok) {
    throw new Error(data.error || `分析请求失败（HTTP ${res.status}）`);
  }
  if (!data.plan || (data.mode !== 'standard' && data.mode !== 'skill')) {
    throw new Error('服务端返回的分析结果格式无效');
  }

  return {
    mode: data.mode,
    hasTimestamps: Boolean(data.hasTimestamps),
    plan: data.plan,
    ...(data.reference?{reference:data.reference}:{}),
  };
}
