import { useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Crosshair, Loader2, Sparkles, Undo2, Video, Wand2 } from 'lucide-react';
import type { AnalysisMode, AssetRole, ProjectState, RoleTranscriptionState, TimelineClip } from '../types';
import { ClipInspector } from './ClipInspector';
import { findMainVoiceOverlaps } from '../engine/localPlanGenerator';
import { evaluateScreenGapCoverage } from '../engine/screenRecording';
import { fmtTime } from '../engine/media';
import { AgentReply } from './AgentReply';
import { AgentHeygenBatch } from './AgentHeygenBatch';
import type { useHeygenChatBatch } from '../engine/useHeygenChatBatch';
import { AgentPreferences } from './AgentPreferences';
import { AgentQuota } from './AgentQuota';
import { hasArrangedTimeline } from '../engine/timelineAdjustment';
import type { WorkbenchAgentModel, WorkbenchGptModel } from '../constants/gptModels';

function getAttachmentFiles(data: DataTransfer): File[] {
  const files=Array.from(data.files);
  if(files.length)return files;
  return Array.from(data.items).flatMap(item=>{
    const file=item.kind==='file'?item.getAsFile():null;
    return file?[file]:[];
  });
}

function isFileDrag(data: DataTransfer) {
  return data.types.includes('Files') || Array.from(data.items).some(item=>item.kind==='file');
}

interface Props {
  state: ProjectState;
  selected: TimelineClip | null;
  analysisMode: AnalysisMode;
  onAnalysisModeChange: (mode: AnalysisMode) => void;
  cameraTranscript: string;
  voiceoverTranscript: string;
  transcriptionState: Record<AssetRole, RoleTranscriptionState>;
  onRetryTranscription: (role: AssetRole) => void;
  onApplyPendingTranscript: (role: AssetRole) => void;
  gptConfigured: boolean | null;
  gptModel: WorkbenchGptModel;
  agentModels: WorkbenchAgentModel[];
  onGptModelChange: (model: WorkbenchGptModel) => void;
  preferencesRevision: number;
  heygenChatBatch: ReturnType<typeof useHeygenChatBatch>;
  isAnalyzing: boolean;
  referenceProgress: string;
  analysisError: string | null;
  referenceUrl: string;
  referenceFileName?:string;
  onReferenceFile:(file:File)=>Promise<void>;
  referenceImage?: {id:string;name:string};
  onReferenceImage:(file:File)=>Promise<void>;
  onClearReferenceImage:()=>void;
  onClearReference:()=>void;
  onAnalyzeGpt: (promptText: string, chatOnly?: boolean) => Promise<boolean | void>;
  onApply: () => void;
  onUndo: () => void;
  onSeek: (t: number) => void;
  onLocateGap: (c: TimelineClip) => void;
  onOpenAgentMedia?: () => void;
  onRecordGap: (c: TimelineClip) => void;
  isRecordingBusy?: boolean;
  onCardChange: (id: string, patch: Partial<NonNullable<TimelineClip['packagingData']>>) => void;
  onClipChange: (id: string, patch: Partial<TimelineClip>) => void;
  onEditImageMotion?: (clip: TimelineClip) => void;
  onEditPipMotion?: (clip: TimelineClip) => void;
  githubPanel?: React.ReactNode;
}

const QUICK = ['按口播节奏粗排，缺操作处标出录屏', '突出核心观点并配现成动效', '做成蓝色风格的实测视频'];

export function AgentPanel(p: Props) {
  const [text, setText] = useState('');
  const panelRef = useRef<HTMLElement>(null);
  const [uploading,setUploading]=useState(false);
  const [draggingAttachment,setDraggingAttachment]=useState(false);
  const [attachmentNotice,setAttachmentNotice]=useState('');
  const attachmentUpload=useRef(false);
  const plan = p.state.plan?.isLocalDemo ? null : p.state.plan;
  const visibleMessages = p.state.messages.filter((m, idx, arr) => {
    if (m.role === 'agent' && m.text.startsWith('【本地演示】')) return false;
    const next = arr[idx + 1];
    if (m.role === 'user' && next?.role === 'agent' && next.text.startsWith('【本地演示】')) return false;
    return true;
  });
  const applied = plan?.status === 'applied';
  const canUndo = applied && p.state.preApplyClips !== null;
  const overlaps = plan ? findMainVoiceOverlaps(applied ? p.state.clips : plan.clips).length : 0;
  const displayedSegments = plan
    ? applied
      ? p.state.clips
          .filter((c): c is TimelineClip & { track: 'camera' | 'voiceover' } =>
            c.track === 'camera' || c.track === 'voiceover',
          )
          .sort((a, b) => a.start - b.start)
          .map((c) => ({
            clipId: c.id,
            kind: c.track,
            start: c.start,
            duration: c.duration,
            note: plan.segments.find((s) => s.clipId === c.id)?.note || c.label,
          }))
      : plan.segments
    : [];
  const displayedGaps = plan
    ? applied
      ? p.state.clips
          .filter((c) => c.track === 'screen_gap' && Boolean(c.gapInfo))
          .sort((a, b) => a.start - b.start)
      : plan.missingScreens
    : [];
  const hasTranscript = Boolean(p.cameraTranscript.trim() || p.voiceoverTranscript.trim() || p.state.assets.some(asset=>asset.sourceTranscript?.trim()));
  const transcribing =
    p.transcriptionState.camera.status === 'loading' ||
    p.transcriptionState.voiceover.status === 'loading';
  const canSend = !p.isAnalyzing && !uploading && Boolean(text.trim() || p.referenceImage || p.referenceFileName);
  const canAnalyze = !p.isAnalyzing && !uploading && (hasArrangedTimeline(p.state) || Boolean(text.trim()) || (!transcribing && (hasTranscript || visibleMessages.some(message => message.role === 'user'))));

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (panel && (visibleMessages.length || p.isAnalyzing || p.analysisError)) panel.scrollTop = panel.scrollHeight;
  }, [visibleMessages.length, p.isAnalyzing, p.analysisError]);

  const attach = async (files: File[]) => {
    if(!files.length)return;
    if(p.isAnalyzing || attachmentUpload.current){
      setAttachmentNotice('请等当前操作完成后再添加附件。');
      return;
    }
    const images=files.filter(file=>/^image\/(?:png|jpeg|webp)$/.test(file.type) || (!file.type && /\.(png|jpe?g|webp)$/i.test(file.name)));
    const videos=files.filter(file=>/\.(mp4|webm|mov|m4v|mkv|ogv)$/i.test(file.name));
    const image=images[0];
    const video=videos[0];
    if(!image&&!video){
      setAttachmentNotice('支持 PNG、JPG、WebP 图片，以及 MP4、MOV、WebM 等视频。');
      return;
    }
    setAttachmentNotice(files.length>Number(Boolean(image))+Number(Boolean(video))?'一次可以添加一张图片和一个参考视频。':'');
    attachmentUpload.current=true;
    setUploading(true);
    try{
      const uploads: Promise<void>[]=[];
      if(image){
        const ext=image.name.split('.').at(-1)?.toLowerCase();
        const mime=image.type || (ext==='jpg'||ext==='jpeg'?'image/jpeg':'image/'+ext);
        uploads.push(p.onReferenceImage(image.type?image:new File([image],image.name,{type:mime,lastModified:image.lastModified})));
      }
      if(video)uploads.push(p.onReferenceFile(video));
      await Promise.all(uploads);
    }finally{
      attachmentUpload.current=false;
      setUploading(false);
    }
  };

  const submit = (chatOnly: boolean) => {
    if (!(chatOnly ? canSend : canAnalyze)) return;
    void p.onAnalyzeGpt(text.trim(), chatOnly).then(ok => {
      if (ok) setText(value => value === text ? '' : value);
    });
  };

  const modelGroups = [
    { label: 'Codex', models: p.agentModels.filter(model => model.provider === 'codex') },
    { label: '谷歌反重力', models: p.agentModels.filter(model => model.provider === 'antigravity') },
  ];
  const selectedModel = p.agentModels.find(model => model.id === p.gptModel);
  const modelLabel = selectedModel?.label ?? p.gptModel;
  const planOriginBadge = plan
    ? plan.analysisMode === 'skill'
      ? '口播 Skill'
      : '标准分析'
    : '';

  return (
    <aside className="right" ref={panelRef}>
      <div className="agent-model-header" data-testid="agent-model-header">
        <div className="agent-head">
          <h3>剪辑 Agent</h3>
          <span
            className={'config-badge ' + (p.gptConfigured ? 'ready' : 'unconfigured')}
            data-testid="gpt-config-badge"
          >
            {p.gptConfigured === null ? '检查配置中…' : p.gptConfigured ? '本机 Agent 可用' : '本机 Agent 未连接'}
          </span>
        </div>

        <label className="agent-model-choice">
          <span>模型</span>
          <select data-testid="agent-gpt-model" value={p.agentModels.length ? p.gptModel : ""} disabled={p.isAnalyzing || !p.agentModels.length}
            onChange={event => p.onGptModelChange(event.currentTarget.value)}>
            {!p.agentModels.length && <option value="">暂无可用模型</option>}
            {modelGroups.filter(group => group.models.length).map(group => (
              <optgroup key={group.label} label={group.label}>
                {group.models.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        {selectedModel && <AgentQuota model={selectedModel} />}
      </div>

      <AgentPreferences revision={p.preferencesRevision} />

      <div className="mode-box" data-testid="analysis-mode-box">
        <div className="seg-tabs" role="group" aria-label="分析模式开关" data-testid="analysis-mode-switch">
          <button
            type="button"
            className={p.analysisMode === 'standard' ? 'on' : ''}
            disabled={p.isAnalyzing}
            data-testid="mode-standard"
            onClick={() => p.onAnalysisModeChange('standard')}
          >
            标准分析
          </button>
          <button
            type="button"
            className={p.analysisMode === 'skill' ? 'on' : ''}
            disabled={p.isAnalyzing}
            data-testid="mode-skill"
            onClick={() => p.onAnalysisModeChange('skill')}
          >
            口播 Skill 分析
          </button>
        </div>
        <div className="mode-desc" data-testid="mode-desc">
          {p.analysisMode === 'standard'
            ? '标准分析：使用当前选择的本机 Agent 生成基础分轨与粗排建议。'
            : '口播 Skill 分析：附加口播语义分段、优先真实录屏与录制重点、按句匹配允许动效、禁无出处数字与人声重叠。'}
        </div>
      </div>


      {plan && (
        <div className="plan" data-testid="plan">
          <div className="plan-head">
            <strong>分析方案</strong>
            <span className="demo-badge small gpt" data-testid="plan-origin-badge">
              {planOriginBadge}
            </span>
            <span className={'status ' + plan.status} data-testid="plan-status">{applied ? '已应用' : '待应用'}</span>
          </div>
          {plan.timingNote && (
            <div className="timing-note" data-testid="rough-cut-note">
              {plan.timingNote}
            </div>
          )}
          <div className="plan-sum"><AgentReply text={plan.summary} /></div>
          {plan.reference && <div className="timing-note" data-testid="reference-analysis-result">
            参考视频 · 已分析 {plan.reference.frameCount} 帧 / {plan.reference.duration.toFixed(1)} 秒
            {plan.reference.notes && <AgentReply text={plan.reference.notes} />}
          </div>}
          {applied && p.onOpenAgentMedia && <button type="button" className="mini-btn primary" data-testid="open-agent-media" onClick={p.onOpenAgentMedia}>按时间轴补素材</button>}
          {plan.validationWarnings && plan.validationWarnings.length > 0 && (
            <ul className="plan-warnings" data-testid="plan-warnings">
              {plan.validationWarnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
          <div className={'overlap ' + (overlaps ? 'bad' : 'ok')}>
            <CheckCircle2 size={14} /> {overlaps ? `出镜与旁白重叠 ${overlaps} 处` : '校验通过：出镜原声与独立旁白无重叠'}
          </div>
          <ul className="segs">
            {displayedSegments.map((s) => (
              <li key={s.clipId} onClick={() => applied && p.onSeek(s.start)} className={applied ? 'clickable' : ''}>
                <span className={'dot ' + s.kind} />
                <b>{s.kind === 'camera' ? '出镜原声' : '另录旁白'}</b> {fmtTime(s.start)}–{fmtTime(s.start + s.duration)}
                <div className="seg-note">{s.note}</div>
              </li>
            ))}
          </ul>
          <div className="gaps-title">待补素材（缺录屏）</div>
          {displayedGaps.length === 0 && <div className="seg-note">本方案暂无待补录屏占位。</div>}
          {displayedGaps.map((g) => {
            const liveGap = applied ? g : (p.state.clips.find((c) => c.id === g.id && c.track === 'screen_gap') ?? g);
            const cov = evaluateScreenGapCoverage(liveGap, p.state.screenRecordings ?? []);
            const gapExistsInTimeline = applied || p.state.clips.some((c) => c.id === g.id && c.track === 'screen_gap');
            return (
              <div key={g.id} className="gap-item" data-testid="gap-item">
                <div>
                  <div className="gap-name">
                    {liveGap.label}
                    {cov.status === 'full' && <span className="gap-state-tag ok">已回填</span>}
                    {cov.status === 'short' && (
                      <span className="gap-state-tag warn">
                        不足（{cov.coveredSeconds.toFixed(1)}s/{liveGap.duration.toFixed(1)}s）
                      </span>
                    )}
                    {cov.status === 'missing_ref' && <span className="gap-state-tag bad">关联失效</span>}
                  </div>
                  <div className="seg-note">
                    {liveGap.gapInfo?.what ?? g.gapInfo?.what} · 重点：{liveGap.gapInfo?.focus ?? g.gapInfo?.focus} · 约 {Math.round(liveGap.duration)} 秒 · {fmtTime(liveGap.start)} 起
                  </div>
                </div>
                <div className="gap-actions">
                  <button
                    className="mini-btn"
                    disabled={!applied || !gapExistsInTimeline}
                    title={applied ? '' : '应用方案后可定位'}
                    onClick={() => p.onLocateGap(liveGap)}
                    data-testid="locate-gap"
                  >
                    <Crosshair size={13} /> 定位缺口
                  </button>
                  <button
                    className="mini-btn primary"
                    disabled={!applied || !gapExistsInTimeline || p.isRecordingBusy}
                    title={!applied ? '应用方案后可录制此段' : '录制屏幕并自动回填到该缺口'}
                    onClick={() => p.onRecordGap(liveGap)}
                    data-testid="record-gap"
                  >
                    <Video size={13} /> {cov.status === 'empty' ? '录制此段' : '重录此段'}
                  </button>
                </div>
              </div>
            );
          })}
          {applied ? (
            <button
              className="big-btn ghost"
              disabled={!canUndo}
              onClick={p.onUndo}
              data-testid="undo-btn"
              title={canUndo ? '撤销本轮应用' : '本轮应用后已做人工调整，为保护手工改动已失效撤销'}
            >
              <Undo2 size={16} /> {canUndo ? '撤销应用' : '已手工调整（撤销已锁定）'}
            </button>
          ) : (
            <button className="big-btn" onClick={p.onApply} data-testid="apply-btn"><Wand2 size={16} /> 应用方案</button>
          )}
        </div>
      )}

      <ClipInspector {...p} />

      <div className="chat" role="log" aria-label="剪辑对话">
        {visibleMessages.length === 0 && (
          <div className="msg agent">
            把口播稿、参考视频或剪辑要求发在这里。
          </div>
        )}
        {visibleMessages.map((m) => (
          <div key={m.id} className={'msg ' + m.role}>{m.role==='agent' ? <AgentReply text={m.text} /> : m.text}</div>
        ))}
        {p.onOpenAgentMedia && visibleMessages.some(m=>m.role==='user' && /数字人|heygen/i.test(m.text)) &&
          p.state.clips.some(clip=>(clip.track==='camera'||clip.track==='voiceover')&&!clip.assetId&&clip.speechText?.trim()) &&
          <button type="button" className="mini-btn" data-testid="agent-open-avatar-task" onClick={p.onOpenAgentMedia}>生成数字人</button>}
      </div>


      {p.state.heygenBatch && p.state.heygenBatch.status!=='cancelled' && <AgentHeygenBatch batch={p.state.heygenBatch} setup={p.heygenChatBatch}
        onRefresh={()=>void p.onAnalyzeGpt('按最新版更新生成清单',true)} busy={p.isAnalyzing} />}

      <div className="quick">
        {QUICK.map((q) => (
          <button key={q} className="chip" disabled={p.isAnalyzing} onClick={() => setText(value=>value.trim()?value.trimEnd()+'\n剪辑要求：'+q:'剪辑要求：'+q)}>{q}</button>
        ))}
      </div>
      <div className="agent-compose-area">
      {p.isAnalyzing && (
        <div className="analysis-state loading" data-testid="analysis-loading">
          <Loader2 size={14} className="spin" />
          <span>{p.referenceProgress || '正在等待 '+modelLabel+' 回复…'}</span>
        </div>
      )}

      {p.analysisError && (
        <div className="analysis-state error" data-testid="analysis-error">
          <AlertCircle size={14} />
          <span>{p.analysisError}</span>
        </div>
      )}


        {transcribing && <div className="transcript-hint" data-testid="analysis-readiness">素材正在转写，也可以直接发送已有口播稿。</div>}
        {p.referenceFileName || p.referenceUrl ? <div className="agent-reference-chip" data-testid="agent-reference-chip">
          <span title={p.referenceFileName || p.referenceUrl}>参考 · {p.referenceFileName || p.referenceUrl}</span>
          <button type="button" className="mini-btn" disabled={p.isAnalyzing} onClick={p.onClearReference}>移除</button>
        </div> : null}
        {(['camera','voiceover'] as const).filter(role=>p.transcriptionState[role].preservedManual&&p.transcriptionState[role].pendingTranscript).map(role=>
          <button key={role} type="button" className="mini-btn" disabled={p.isAnalyzing} onClick={()=>p.onApplyPendingTranscript(role)}>采用新{role==='camera'?'出镜':'旁白'}转写</button>
        )}
        {p.referenceImage && <div className="agent-reference-chip" data-testid="agent-image-chip">
          <img src={'/api/images/'+encodeURIComponent(p.referenceImage.id)} alt="" />
          <span title={p.referenceImage.name}>参考图片 · {p.referenceImage.name}</span>
          <button type="button" className="mini-btn" disabled={p.isAnalyzing || uploading} onClick={p.onClearReferenceImage}>移除图片</button>
        </div>}
        {uploading&&<div className="seg-note" role="status">正在上传附件…</div>}
        {attachmentNotice&&<div className="seg-note" role="status">{attachmentNotice}</div>}
      <div className={'composer'+(draggingAttachment?' is-dragging-attachment':'')} data-testid="agent-composer"
        onDragOver={event=>{
          if(!isFileDrag(event.dataTransfer))return;
          event.preventDefault();
          event.dataTransfer.dropEffect=p.isAnalyzing||attachmentUpload.current?'none':'copy';
          setDraggingAttachment(!p.isAnalyzing&&!attachmentUpload.current);
        }}
        onDragLeave={event=>{
          if(!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget))setDraggingAttachment(false);
        }}
        onDrop={event=>{
          setDraggingAttachment(false);
          const files=getAttachmentFiles(event.dataTransfer);
          if(!files.length&&!isFileDrag(event.dataTransfer))return;
          event.preventDefault();
          void attach(files);
        }}
        onPaste={event=>{
          const files=getAttachmentFiles(event.clipboardData);
          if(!files.length)return;
          if(!event.clipboardData.getData('text/plain'))event.preventDefault();
          void attach(files);
        }}>
        <textarea aria-label="口播稿、参考链接或剪辑要求"
          value={text}
          disabled={p.isAnalyzing}
          placeholder="输入口播稿或剪辑要求，可拖入或粘贴图片、视频"
          data-testid="prompt"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit(true);
            }
          }}
        />
        <div className="composer-actions">
          <button type="button" className="mini-btn" disabled={!canAnalyze}
            onClick={() => submit(false)} data-testid="gpt-analyze">
            <Sparkles size={14} /> 剪辑
          </button>
          <button type="button" className="mini-btn primary" disabled={!canSend}
            onClick={() => submit(true)} data-testid="agent-chat-send">发送</button>
        </div>
      </div>
      </div>
    </aside>
  );
}
