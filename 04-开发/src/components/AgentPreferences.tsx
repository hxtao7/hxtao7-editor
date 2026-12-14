import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { EditingPreference } from '../server/editingPreferences';

function habitTitle(text: string) {
  const heading = text.match(/^\s*\*\*(.+?)\*\*/)?.[1];
  return (heading ?? text.replace(/\*\*/g, '').split(/[。！？；\n]/u, 1)[0]).trim() || '剪辑习惯';
}

export function AgentPreferences({revision}:{revision:number}) {
  const [entries,setEntries]=useState<EditingPreference[]>([]);
  const [error,setError]=useState('');
  const [working,setWorking]=useState('');
  const [open,setOpen]=useState(false);
  const [text,setText]=useState('');
  const [editing,setEditing]=useState<string>();
  const [formOpen,setFormOpen]=useState(false);
  const [saved,setSaved]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    fetch('/api/editing-preferences',{signal:controller.signal})
      .then(async response=>{
        if(!response.ok)throw new Error();
        const result=await response.json() as {entries:EditingPreference[]};
        if(!controller.signal.aborted){setEntries(result.entries);setError('');}
      })
      .catch(()=>{if(!controller.signal.aborted)setError('暂时无法读取剪辑偏好。');});
    return ()=>controller.abort();
  },[revision,open]);

  async function remove(id:string) {
    setWorking(id);
    setError('');
    try{
      const result=await fetch('/api/editing-preferences/'+id,{method:'DELETE'});
      if(!result.ok)throw new Error();
      setEntries(current=>current.filter(entry=>entry.id!==id));
      if(editing===id){setEditing(undefined);setText('');setFormOpen(false);}
    }catch{setError('暂时无法删除剪辑偏好。');}
    finally{setWorking('');}
  }

  async function save() {
    setWorking('save');
    setError('');
    setSaved(false);
    try {
      const response = await fetch('/api/editing-preferences', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({text, replaceId:editing}) });
      const {entry,error:message}=await response.json() as {entry?:EditingPreference;error?:string};
      if(!response.ok || !entry)throw new Error(message || '暂时无法保存剪辑习惯。');
      setEntries(current=>[entry,...current.filter(item=>item.id!==entry.id && item.text!==entry.text)]);
      setEditing(undefined);
      setText('');
      setFormOpen(false);
      setSaved(true);
    } catch(cause){setError(cause instanceof Error ? cause.message : '暂时无法保存剪辑习惯。');}
    finally{setWorking('');}
  }

  return <section className="subtitle-style-section" data-testid="agent-preferences">
    <h3 className="presets-heading">
      <button className="presets-toggle caption-library-heading" type="button" onClick={()=>setOpen(!open)}
        aria-controls="editing-habits" aria-expanded={open}>
        <span>剪辑习惯</span>
        <span className="presets-toggle-action">{open ? '收起' : entries.length + ' 条'} {open ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}</span>
      </button>
    </h3>
    {open && <div id="editing-habits" className="agent-preferences">
      {error && <p role="alert">{error}</p>}
      {saved && <p role="status">已保存。</p>}
      {formOpen ? (
        <form onSubmit={event=>{event.preventDefault();void save();}}>
          <textarea aria-label="剪辑习惯内容" rows={3} maxLength={400} value={text} onChange={event=>setText(event.target.value)}
            placeholder="写下希望下次沿用的做法" />
          <div className="btn-row">
            <button className="mini-btn" disabled={Boolean(working) || text.trim().length<2}>保存</button>
            <button type="button" className="mini-btn" disabled={Boolean(working)}
              onClick={()=>{setEditing(undefined);setText('');setFormOpen(false);}}>取消</button>
          </div>
        </form>
      ) : (
        <button type="button" className="mini-btn" onClick={()=>{setSaved(false);setFormOpen(true);}}>＋ 新增习惯</button>
      )}
      {entries.length>0 && <ul>{entries.map(entry=>(
        <li key={entry.id}>
          <details className="habit-entry">
            <summary><span>{habitTitle(entry.text)}</span><ChevronRight size={14} aria-hidden="true" /></summary>
            <p className="habit-text">{entry.text.replace(/\*\*/g, '')}</p>
            <div className="btn-row">
              <button type="button" className="mini-btn" disabled={Boolean(working)} onClick={()=>{
                setSaved(false);setEditing(entry.id);setText(entry.text);setFormOpen(true);
              }}>编辑</button>
              <button type="button" className="mini-btn" disabled={Boolean(working)} onClick={()=>void remove(entry.id)}>删除</button>
            </div>
          </details>
        </li>
      ))}</ul>}
    </div>}
  </section>;
}
