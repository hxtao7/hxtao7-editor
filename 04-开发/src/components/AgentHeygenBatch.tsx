import type { HeygenBatch } from '../engine/heygenBatch';
import type { useHeygenChatBatch } from '../engine/useHeygenChatBatch';
import { fmtTime } from '../engine/media';

export function AgentHeygenBatch({batch,setup,onRefresh,busy}:{batch:HeygenBatch;setup:ReturnType<typeof useHeygenChatBatch>;onRefresh:()=>void;busy:boolean}) {
  return <section className="agent-heygen-batch" data-testid="agent-heygen-batch" data-status={batch.status}>
    <strong>HeyGen 生成清单</strong>
    {batch.status==='stale'?<>
      <p role="status">{batch.note}</p>
      <button type="button" className="mini-btn" data-testid="refresh-heygen-batch" disabled={busy} onClick={onRefresh}>按最新版更新清单</button>
    </>:batch.status==='ready'?<>
      <ol>{batch.parts.map((part,index)=><li key={index}>
        <b>{fmtTime(part.start)}–{fmtTime(part.start+part.duration)} · {part.kind==='avatar'?'数字人':'独立旁白'}</b>
        <div>{part.script}</div>
      </li>)}</ol>
      {setup.loaded?<div className="agent-heygen-selection">
        <label>形象<select aria-label="数字人形象" value={setup.avatar} onChange={e=>setup.setAvatar(e.currentTarget.value)}>
          <option value="">请选择</option>{setup.choices.avatarChoices.map(option=><option key={option.id} value={option.id}>{option.name}</option>)}
        </select></label>
        <label>统一声音<select aria-label="统一声音" value={setup.voice} onChange={e=>setup.setVoice(e.currentTarget.value)}>
          <option value="">请选择</option>{setup.choices.voiceChoices.map(option=><option key={option.id} value={option.id}>{option.name}</option>)}
        </select></label>
      </div>: <div>{setup.choiceError||'正在读取 HeyGen 形象和声音…'}</div>}
      <p>时间为预排，按实际生成时长放入时间轴。发送「确认」会使用当前 HeyGen 额度。</p>
    </>:<p role="status">{batch.status==='done'?'已回填 '+batch.completed+' 段':
      batch.status==='failed'?'已回填 '+batch.completed+' 段。'+(batch.note??'部分任务未完成。'):
      '已回填 '+batch.completed+' / '+batch.parts.length+' 段。重开项目后可发送「确认」继续等待已提交的任务。'}</p>}
  </section>;
}
