import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Upload } from 'lucide-react';
import { cacheProjectMedia, projectMediaUrl } from '../engine/projectStorage';

interface PersonalMedia {
  id: string;
  name: string;
  addedAt: string;
  kind?: 'audio' | 'video';
}

export function PersonalMediaLibrary({ onInsert, expanded, onToggle }: {
  onInsert: (item: PersonalMedia) => Promise<void>; expanded: boolean; onToggle: () => void;
}) {
  const [items, setItems] = useState<PersonalMedia[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [inserting, setInserting] = useState<string | null>(null);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/api/personal-media', { signal: controller.signal });
        if (!response.ok) throw new Error();
        const library = await response.json() as PersonalMedia[];
        setItems(library);
      } catch {
        if (!controller.signal.aborted) setError('无法读取个人素材库。');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    const refresh = window.setInterval(load, 4000);
    return () => { controller.abort(); window.clearInterval(refresh); };
  }, [expanded]);

  async function upload(file: File) {
    setUploading(true);
    setError('');
    try {
      const id = await cacheProjectMedia(file);
      const response = await fetch('/api/personal-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, name: file.name }),
      });
      const result = await response.json() as PersonalMedia & { error?: string };
      if (!response.ok) throw new Error(result.error || '无法添加个人素材。');
      setItems(current => [result, ...current.filter(item => item.id !== id)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法添加个人素材。');
    } finally {
      setUploading(false);
    }
  }

  return (
    <section data-testid="personal-media-library">
      <button type="button" className="presets-toggle" data-testid="personal-media-toggle" aria-expanded={expanded}
        aria-controls="personal-media-body" onClick={onToggle}>
        <strong>个人素材</strong>
        <span className="presets-toggle-action">{expanded ? '收起' : '展开'} {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
      </button>
      {expanded && <div id="personal-media-body" className="personal-media-body">
        <input type="file" ref={input} hidden accept="video/*,audio/*,.mp4,.mov,.webm,.mkv,.ogv,.avi,.mpeg,.wav,.mp3,.m4a,.aac,.flac,.ogg"
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void upload(file);
          }} />
        <button type="button" className="mini-btn" disabled={uploading} onClick={() => input.current?.click()}>
          <Upload size={14} /> {uploading ? '正在导入…' : '导入个人素材'}
        </button>
        {error && <div className="tr-error-line" role="alert">{error}</div>}
        {loading && <div className="seg-note">正在读取个人素材…</div>}
        {!loading && items.length === 0 && !error && <div className="seg-note">还没有个人素材</div>}
        {items.map(item => <figure key={item.id} className="personal-media-item">
          <figcaption>{item.name}</figcaption>
          <div className="btn-row">
            <button type="button" className="mini-btn" aria-expanded={selected === item.id}
              onClick={() => setSelected(current => current === item.id ? null : item.id)}>
              {selected === item.id ? '收起预览' : item.kind === 'audio' ? '试听音频' : '预览视频'}
            </button>
            <button type="button" className="mini-btn" data-testid="insert-personal-media"
              disabled={inserting!==null} onClick={async () => {
                setInserting(item.id);
                setError('');
                try { await onInsert(item); }
                catch (err) { setError(err instanceof Error ? err.message : '无法插入此素材。'); }
                finally { setInserting(null); }
              }}>
              {inserting===item.id?'读取中…':'插入到游标'}
            </button>
          </div>
           {selected === item.id && (item.kind === 'audio'
            ? <audio style={{ width: '100%' }} src={projectMediaUrl(item.id)} controls preload="metadata" aria-label={item.name} />
            : <video src={projectMediaUrl(item.id)} controls playsInline preload="metadata" aria-label={item.name} />)}
        </figure>)}
      </div>}
    </section>
  );
}
