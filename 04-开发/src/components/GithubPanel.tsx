import { useEffect, useRef, useState } from 'react';
import { Film, Loader2, Plus, Sparkles, Trash2, Upload } from 'lucide-react';
import type { CompositionVariableField, GithubExportMode, GithubStyleId, GithubTemplateId, MediaAsset, ScreenRecording } from '../types';
import { GITHUB_STYLES, GITHUB_TEMPLATES, supportsTemplateStyle, templateDef } from '../constants/githubPresets';

export interface GhFormValue {
  templateId: GithubTemplateId;
  styleId: GithubStyleId;
  exportMode: GithubExportMode;
  variables: Record<string, string | number>;
}

interface Props {
  value: GhFormValue;
  schema: CompositionVariableField[] | null;
  cameraAsset?: MediaAsset | null;
  screenRecordings?: ScreenRecording[];
  onChange: (patch: { styleId?: GithubStyleId; exportMode?: GithubExportMode; variables?: Record<string, string | number>; removeVariables?: string[] }) => void;
  title: string;
  onInsert?: () => void;
}

type MediaControlType = NonNullable<CompositionVariableField['control']>;

const PERSON_CARD_TEMPLATES = new Set<GithubTemplateId>(['person-card-orbit', 'person-card-fan']);
const RECORDING_URL_RE = /^\/api\/recordings\/([A-Za-z0-9_-]{8,64})$/;

function inferMediaMime(file: File, control: MediaControlType): string {
  if (file.type) return file.type;
  const lower = file.name.toLowerCase();
  if (control === 'image') {
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.webp')) return 'image/webp';
    return 'image/jpeg';
  }
  if (lower.endsWith('.mp4')) return 'video/mp4';
  return 'video/webm';
}

function controlAccept(control: MediaControlType): string {
  if (control === 'image') return 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
  if (control === 'alpha-video') return 'video/webm,.webm';
  return 'video/mp4,video/webm,.mp4,.webm';
}

function controlLabel(control: MediaControlType): string {
  if (control === 'image') return 'JPG/PNG/WebP';
  if (control === 'alpha-video') return '透明 WebM';
  return 'MP4/WebM';
}

async function readResponseError(res: Response, fallback: string): Promise<string> {
  try {
    const text = (await res.text()).trim();
    if (!text) return `${fallback}（HTTP ${res.status}）`;
    try {
      const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim()) return parsed.error.trim();
      if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message.trim();
    } catch {
      // 非 JSON 响应直接展示原文
    }
    return `${text.slice(0, 160)}（HTTP ${res.status}）`;
  } catch {
    return `${fallback}（HTTP ${res.status}）`;
  }
}

function personHintText(fieldId: string): string | null {
  if (fieldId === 'background') {
    return '可上传原片（MP4/WebM）或点击「使用已导入的出镜视频」（默认取视频开头），并与前景共用同一段原片后点击「一键抠像」；也可直接使用透明 WebM。';
  }
  if (fieldId === 'foreground') {
    return '需透明背景 WebM：可用同一段原片通过「一键抠像」生成，或直接上传透明 WebM。';
  }
  return null;
}

/** 根据模板 HTML 的 data-composition-variables 动态生成属性表单 */
export function GithubPanel({ value, schema, screenRecordings = [], cameraAsset, onChange, title, onInsert }: Props) {
  const def = templateDef(value.templateId);
  const fields = (schema ?? []).filter((f) => !f.hidden && f.type !== 'enum');
  const supportsStyle = supportsTemplateStyle(value.templateId);
  const style = GITHUB_STYLES.find((s) => s.id === value.styleId)!;
  const isPersonCard = PERSON_CARD_TEMPLATES.has(value.templateId);

  const [busyField, setBusyField] = useState<Record<string, 'upload' | 'matte'>>({});
  const [fieldError, setFieldError] = useState<Record<string, string>>({});
  const fileInputsRef = useRef<Record<string, HTMLInputElement | null>>({});
  const activeTemplateRef = useRef(value.templateId);
  activeTemplateRef.current = value.templateId;

  useEffect(() => {
    setBusyField({});
    setFieldError({});
  }, [value.templateId]);

  const handleMediaUpload = async (field: CompositionVariableField, source: File | (() => Promise<File>)) => {
    const control = field.control;
    if (!control || busyField[field.id]) return;

    const targetTemplate = value.templateId;
    setBusyField((prev) => ({ ...prev, [field.id]: 'upload' }));
    setFieldError((prev) => {
      const next = { ...prev };
      delete next[field.id];
      return next;
    });

    try {
      const file = typeof source === 'function' ? await source() : source;
      const endpoint = control === 'image' ? '/api/images' : '/api/recordings';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': inferMediaMime(file, control) },
        body: file,
      });
      if (!res.ok) {
        throw new Error(await readResponseError(res, '上传失败'));
      }

      const data = (await res.json()) as { id?: unknown; url?: unknown };
      let nextUrl = '';
      if (control === 'image') {
        if (typeof data.id === 'string' && data.id.trim()) {
          nextUrl = `/api/images/${data.id.trim()}`;
        }
      } else if (typeof data.url === 'string' && data.url.trim()) {
        nextUrl = data.url.trim();
      }

      if (!nextUrl) {
        throw new Error(control === 'image' ? '上传成功但未返回图片 ID' : '上传成功但未返回视频地址');
      }
      if (activeTemplateRef.current !== targetTemplate) return;
      const resetPairedForeground = PERSON_CARD_TEMPLATES.has(targetTemplate) && field.id === 'background';
      if (resetPairedForeground) {
        setFieldError((prev) => {
          if (!prev.foreground) return prev;
          const next = { ...prev };
          delete next.foreground;
          return next;
        });
      }
      onChange({
        variables: resetPairedForeground
          ? { [field.id]: nextUrl, foreground: '' }
          : { [field.id]: nextUrl },
      });
    } catch (err) {
      if (activeTemplateRef.current !== targetTemplate) return;
      const message = err instanceof Error ? err.message : '上传失败';
      setFieldError((prev) => ({ ...prev, [field.id]: message }));
    } finally {
      setBusyField((prev) => {
        if (activeTemplateRef.current !== targetTemplate && !prev[field.id]) return prev;
        const next = { ...prev };
        delete next[field.id];
        return next;
      });
    }
  };

  const handleUseCameraVideo = async (field: CompositionVariableField) => {
    if (!field.control || busyField[field.id]) return;
    if (!cameraAsset?.objectUrl) {
      setFieldError((prev) => ({
        ...prev,
        [field.id]: '当前项目未导入或未关联出镜视频，请先在左侧导入/关联出镜视频，或直接上传文件。',
      }));
      return;
    }

    const assetUrl = cameraAsset.objectUrl;
    const fileName = cameraAsset.fileName || cameraAsset.name || 'camera.mp4';
    const assetMime = cameraAsset.mimeType;

    await handleMediaUpload(field, async () => {
      let res: Response;
      try {
        res = await fetch(assetUrl);
      } catch {
        throw new Error('读取已导入的出镜视频失败，请重新关联本地文件或手动上传。');
      }
      if (!res.ok) {
        throw new Error('读取已导入的出镜视频失败，请重新关联本地文件或手动上传。');
      }
      const blob = await res.blob();
      if (!blob.size) {
        throw new Error('出镜视频文件为空，请重新导入或手动上传。');
      }
      const mimeType =
        assetMime ||
        blob.type ||
        (fileName.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4');
      return new File([blob], fileName, { type: mimeType });
    });
  };

  const handleCardMatte = async (recordingId: string) => {
    if (busyField.foreground) return;

    const targetTemplate = value.templateId;
    setBusyField((prev) => ({ ...prev, foreground: 'matte' }));
    setFieldError((prev) => {
      const next = { ...prev };
      delete next.foreground;
      return next;
    });

    try {
      const res = await fetch(`/api/card-matte/${encodeURIComponent(recordingId)}`, {
        method: 'POST',
      });
      if (!res.ok) {
        throw new Error(await readResponseError(res, '一键抠像失败'));
      }
      const data = (await res.json()) as { url?: unknown };
      if (typeof data.url !== 'string' || !data.url.trim()) {
        throw new Error('抠像接口未返回有效 url');
      }
      if (activeTemplateRef.current !== targetTemplate) return;
      onChange({ variables: { foreground: data.url.trim() } });
    } catch (err) {
      if (activeTemplateRef.current !== targetTemplate) return;
      const message = err instanceof Error ? err.message : '一键抠像失败';
      setFieldError((prev) => ({ ...prev, foreground: message }));
    } finally {
      setBusyField((prev) => {
        if (activeTemplateRef.current !== targetTemplate && !prev.foreground) return prev;
        const next = { ...prev };
        delete next.foreground;
        return next;
      });
    }
  };

  const bgValue = typeof value.variables.background === 'string' ? value.variables.background : '';
  const bgRecordingMatch = RECORDING_URL_RE.exec(bgValue);
  const bgRecordingId = bgRecordingMatch?.[1] ?? null;

  return (
    <div className="props gh-panel" data-testid="gh-panel">
      <strong>{title}</strong>
      <div className="seg-note" data-testid="gh-template-name">{def.name}</div>
      {supportsStyle && <label>画面风格
        <select value={value.styleId} data-testid="gh-style" onChange={(e) => onChange({ styleId: e.target.value as GithubStyleId })}>
          {GITHUB_STYLES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>}
      {(supportsStyle || def.category === 'cards') && <label>背景模式
        <select value={value.exportMode} onChange={(e) => onChange({ exportMode: e.target.value as GithubExportMode })}>
          <option value="mp4">带模板底色</option>
          <option value="transparent">透明叠加</option>
        </select>
      </label>}
      {!schema && <div className="seg-note">正在读取模板变量…</div>}
      {fields.map((f) => {
        const cur = value.variables[f.id];
        if (f.control) {
          const mediaUrl = typeof cur === 'string' ? cur : String(f.default ?? '');
          const isLinked = mediaUrl.length > 0;
          const busy = busyField[f.id];
          const err = fieldError[f.id];
          const hint = isPersonCard ? personHintText(f.id) : null;
          const showMatteBtn = isPersonCard && f.id === 'foreground';
          const linkedShortId = isLinked ? (mediaUrl.split('/').pop() ?? mediaUrl) : '';

          return (
            <div
              key={f.id}
              data-testid={'gh-var-' + f.id}
              style={{ display: 'flex', flexDirection: 'column', gap: 5, padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--bg)' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: 'var(--dim)' }}>{f.label}</span>
                <span style={{ fontSize: 11, color: isLinked ? '#6fe0a0' : 'var(--dim)' }}>
                  {busy === 'upload'
                    ? '上传中…'
                    : busy === 'matte'
                      ? '抠像中…'
                      : isLinked
                        ? `文件已关联（${linkedShortId}）`
                        : `未关联（${controlLabel(f.control)}）`}
                </span>
              </div>

              <input
                ref={(el) => { fileInputsRef.current[f.id] = el; }}
                type="file"
                accept={controlAccept(f.control)}
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleMediaUpload(f, file);
                }}
              />

              <div className="btn-row" style={{ flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="mini-btn"
                  disabled={Boolean(busy)}
                  onClick={() => fileInputsRef.current[f.id]?.click()}
                >
                  {busy === 'upload' ? <Loader2 size={13} className="spin" /> : <Upload size={13} />}
                  {isLinked ? '替换文件' : `选择${controlLabel(f.control)}`}
                </button>

                {isPersonCard && f.id === 'background' && (
                  <button
                    type="button"
                    className="mini-btn"
                    data-testid="gh-use-camera-video"
                    disabled={Boolean(busy)}
                    title={
                      cameraAsset?.objectUrl
                        ? `使用项目出镜视频「${cameraAsset.fileName || cameraAsset.name}」（默认取视频开头）`
                        : '当前项目暂无可用的已关联出镜视频'
                    }
                    onClick={() => void handleUseCameraVideo(f)}
                  >
                    <Film size={13} />
                    使用已导入的出镜视频
                  </button>
                )}

                {showMatteBtn && (
                  <button
                    type="button"
                    className="mini-btn primary"
                    disabled={Boolean(busy) || !bgRecordingId}
                    title={bgRecordingId ? '使用背景原片进行一键抠像' : '请先在背景字段上传原片'}
                    onClick={() => {
                      if (bgRecordingId) void handleCardMatte(bgRecordingId);
                    }}
                  >
                    {busy === 'matte' ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
                    一键抠像
                  </button>
                )}

                {isLinked && (
                  <button
                    type="button"
                    className="mini-btn"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      setFieldError((prev) => {
                        const next = { ...prev };
                        delete next[f.id];
                        return next;
                      });
                      onChange({ variables: { [f.id]: '' } });
                    }}
                  >
                    <Trash2 size={13} />
                    移除
                  </button>
                )}
              </div>

              {f.id === 'recording' && screenRecordings.length > 0 && (
                <label>
                  <span>使用项目录屏</span>
                  <select
                    value={screenRecordings.find((item) => mediaUrl === '/api/recordings/' + item.id)?.id ?? ''}
                    onChange={(e) => onChange({ variables: { [f.id]: e.target.value ? '/api/recordings/' + e.target.value : '' } })}
                    disabled={Boolean(busy)}
                  >
                    <option value="">选择一段录屏</option>
                    {screenRecordings.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </label>
              )}
              {hint && <div className="seg-note" style={{ fontSize: 11, lineHeight: 1.4 }}>{hint}</div>}
              {err && <div style={{ fontSize: 11, color: '#fca5a5', lineHeight: 1.4 }}>{err}</div>}
            </div>
          );
        }
        if (f.type === 'color') {
          const tokenKey = f.id === 'bg' ? 'background' : f.id;
          const styleColor = !supportsStyle ? undefined : (style.tokens as Record<string, string>)[tokenKey];
          const effective = (cur as string) ?? styleColor ?? String(f.default);
          return (
            <label key={f.id}>{f.label}
              <span className="color-row">
                <input type="color" value={String(effective).slice(0, 7)} onChange={(e) => onChange({ variables: { [f.id]: e.target.value } })} />
                <button className="mini-btn" disabled={cur === undefined} onClick={() => onChange({ removeVariables: [f.id] })}>{!supportsStyle ? '恢复默认' : '随风格'}</button>
              </span>
            </label>
          );
        }
        if (f.type === 'number') {
          return (
            <label key={f.id}>{f.label}
              <input type="number" data-testid={'gh-var-' + f.id} value={String(cur ?? f.default)} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) onChange({ variables: { [f.id]: n } }); }} />
            </label>
          );
        }
        return (
          <label key={f.id}>{f.label}
            <input data-testid={'gh-var-' + f.id} value={String(cur ?? f.default)} onChange={(e) => onChange({ variables: { [f.id]: e.target.value } })} />
          </label>
        );
      })}
      {onInsert && <button className="big-btn" onClick={onInsert} data-testid="gh-insert-preview"><Plus size={16} /> 以当前参数插入到游标</button>}
    </div>
  );
}

export const GH_TEMPLATE_COUNT = GITHUB_TEMPLATES.length;
