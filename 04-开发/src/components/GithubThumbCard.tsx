import { useEffect, useState } from 'react';
import type { CompositionVariableField, GithubStyleId, GithubTemplateId } from '../types';
import { GITHUB_STYLES, fetchTemplateSchema, templateDef } from '../constants/githubPresets';

export function useTemplateSchema(id: GithubTemplateId | null): CompositionVariableField[] | null {
  const [schema, setSchema] = useState<CompositionVariableField[] | null>(null);
  useEffect(() => {
    setSchema(null);
    if (!id) return;
    let alive = true;
    fetchTemplateSchema(id).then((s) => { if (alive) setSchema(s); }).catch(() => undefined);
    return () => { alive = false; };
  }, [id]);
  return schema;
}

/** 左栏轻量预览：用上游真实默认文案和风格 token 渲染，不挂载 iframe */
export function GithubThumbCard({ id, styleId }: { id: GithubTemplateId; styleId: GithubStyleId }) {
  const t = templateDef(id);
  const st = GITHUB_STYLES.find((s) => s.id === styleId)!;
  const x = t.thumb;
  const css = {
    '--bg': st.tokens.background, '--sf': st.tokens.surface, '--fg': st.tokens.foreground,
    '--mu': st.tokens.muted, '--ac': st.tokens.accent, '--ln': st.tokens.line,
  } as React.CSSProperties;
  let body: React.ReactNode;
  switch (id) {
    case 'big-number-card':
      body = (<><div className="g-mu">{x.eyebrow}</div><div className="g-h">{x.prefix}</div><div className="g-row"><span className="g-big g-ac">{x.value}</span><span className="g-unit g-ac">{x.unit}</span></div><div className="g-mu g-sm">{x.caption}</div></>);
      break;
    case 'number-counter':
      body = (<><div className="g-h">{x.title}</div><div className="g-row"><span className="g-big g-ac">{x.value}</span><span className="g-unit g-ac">{x.unit}</span></div><div className="g-mu g-sm">{x.caption}</div></>);
      break;
    case 'before-after-stat':
      body = (<><div className="g-h">{x.title}</div><div className="g-row g-cmp"><span className="g-mu g-mid">{x.a}</span><span className="g-mu">→</span><span className="g-ac g-mid">{x.b}</span><span className="g-mu g-sm">{x.unit}</span></div><div className="g-mu g-sm">{x.caption}</div></>);
      break;
    case 'chapter-title':
      body = (<div className="g-row g-chap"><span className="g-big g-ac">{x.value}</span><div><div className="g-h">{x.title}</div><div className="g-mu g-sm">{x.caption}</div></div></div>);
      break;
    case 'three-step-flow':
      body = (<><div className="g-h">{x.title}</div><div className="g-steps"><span><i className="g-ac">01</i>{x.s1}</span><span><i className="g-ac">02</i>{x.s2}</span><span><i className="g-ac">03</i>{x.s3}</span></div></>);
      break;
    case 'bar-chart-grow': {
      const vals = (x.values ?? '').split(',').map((v) => Number(v) || 0);
      const labels = (x.labels ?? '').split(',');
      const max = Math.max(1, ...vals);
      body = (
        <>
          <div className="g-h">{x.title}</div>
          <div className="g-mu g-sm">{x.subtitle}</div>
          <div className="g-bars">
            {vals.map((v, i) => (
              <div key={i} className="g-bar-col">
                <div className={'g-bar-rect' + (i === 3 ? ' ac' : '')} style={{ height: `${Math.round((v / max) * 100)}%` }} />
                <span>{labels[i] ?? ''}</span>
              </div>
            ))}
          </div>
        </>
      );
      break;
    }
    case 'line-chart-draw': {
      const vals = (x.values ?? '').split(',').map((v) => Number(v) || 0);
      const max = Math.max(1, ...vals);
      const min = Math.min(...vals);
      const span = Math.max(1, max - min);
      const pts = vals.map((v, i) => `${Math.round((i / Math.max(1, vals.length - 1)) * 100)},${Math.round(36 - ((v - min) / span) * 30)}`).join(' ');
      body = (
        <>
          <div className="g-h">{x.title}</div>
          <div className="g-mu g-sm">{x.subtitle}</div>
          <svg className="g-line-svg" viewBox="0 0 100 40" preserveAspectRatio="none">
            <polyline fill="none" stroke="var(--ac)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" points={pts} />
          </svg>
        </>
      );
      break;
    }
    case 'horizontal-bar-compare': {
      const a = Number(x.valueA) || 0;
      const b = Number(x.valueB) || 0;
      const max = Math.max(1, a, b);
      body = (
        <>
          <div className="g-h">{x.title}</div>
          <div className="g-hbar">
            <div className="g-hbar-row"><span>{x.itemA}</span><div className="g-track"><i style={{ width: `${Math.round((a / max) * 100)}%` }} /></div><b>{x.valueA}{x.unit}</b></div>
            <div className="g-hbar-row"><span className="g-fg">{x.itemB}</span><div className="g-track"><i className="ac" style={{ width: `${Math.round((b / max) * 100)}%` }} /></div><b className="g-ac">{x.valueB}{x.unit}</b></div>
          </div>
        </>
      );
      break;
    }
    case 'donut-progress': {
      const pct = Math.max(0, Math.min(100, Number(x.value) || 0));
      const c = 100.53;
      body = (
        <>
          <div className="g-h">{x.title}</div>
          <div className="g-row g-donut-row">
            <div className="g-donut">
              <svg viewBox="0 0 40 40">
                <circle cx="20" cy="20" r="16" fill="none" stroke="var(--ln)" strokeWidth="4" />
                <circle cx="20" cy="20" r="16" fill="none" stroke="var(--ac)" strokeWidth="4" strokeDasharray={`${(c * pct) / 100} ${c}`} transform="rotate(-90 20 20)" />
              </svg>
              <span className="g-ac">{x.value}{x.unit}</span>
            </div>
            <div className="g-donut-desc">{x.desc}</div>
          </div>
        </>
      );
      break;
    }
    case 'myth-fact-swap':
      body = (
        <div className="g-swap">
          <div><div className="g-mu g-sm">{x.mythLabel}</div><div className="g-myth">{x.myth}</div></div>
          <span className="g-ac g-mid">→</span>
          <div className="g-fact-box"><div className="g-ac g-sm">{x.factLabel}</div><div className="g-fact">{x.fact}</div></div>
        </div>
      );
      break;
    case 'key-point-marker':
      body = (<div className="g-marker"><div className="g-mu g-sm">{x.kicker}</div><div className="g-bar-left" /><div className="g-h">{x.point}</div></div>);
      break;
    case 'checklist-pop':
      body = (
        <>
          <div className="g-h">{x.title}</div>
          <div className="g-checks">
            <div><i className="g-ac">✓</i><span>{x.item1}</span></div>
            <div><i className="g-ac">✓</i><span>{x.item2}</span></div>
            <div><i className="g-ac">✓</i><span>{x.item3}</span></div>
          </div>
        </>
      );
      break;
    case 'timeline-scan':
      body = (
        <>
          <div className="g-h">{x.title}</div>
          <div className="g-steps">
            <span><i className="g-ac">{x.time1}</i>{x.label1}</span>
            <span><i className="g-ac">{x.time2}</i>{x.label2}</span>
            <span><i className="g-ac">{x.time3}</i>{x.label3}</span>
          </div>
        </>
      );
      break;
    default:
      body = (<div className="g-center"><div className="g-mu g-sm">{x.kicker}</div><div className="g-kw">{x.title}</div><div className="g-bar" /><div className="g-mu g-sm">{x.caption}</div></div>);
  }
  return (
    <div className={'gh-thumb gh-' + styleId} style={css} data-testid={'gh-thumb-' + id}>
      <div className="gh-inner">{body}</div>
    </div>
  );
}
