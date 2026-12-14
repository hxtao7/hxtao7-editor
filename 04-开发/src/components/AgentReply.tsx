import { Fragment, type ReactNode } from 'react';

const FIELD_LABELS: Record<string,string> = {
  primaryText:'主文案', secondaryText:'副文案', captionText:'说明文字', badgeText:'标签文字',
  sectionNumber:'章节编号', title:'标题', subtitle:'副标题', keyword:'关键词', kicker:'引导语',
  point:'重点内容', value:'数字', unit:'单位', beforeLabel:'对比前的标签', afterLabel:'对比后的标签',
  beforeValue:'对比前的数值', afterValue:'对比后的数值', conclusion:'结论', templateId:'模板名称',
  sourceStart:'素材起点', duration:'时长', start:'起始时间', voiceover:'独立旁白',
  step1:'第一步', step2:'第二步', step3:'第三步', item1:'第一项', item2:'第二项', item3:'第三项',
  curtain:'幕布',
};
const knownFields = new RegExp('\\b('+Object.keys(FIELD_LABELS).join('|')+')\\b','g');

function readableText(text: string): string {
  return text.replace(knownFields, name => FIELD_LABELS[name])
    .replace(/\bAPI\b/gi,'接口')
    .replace(/\btokens?\b/gi,'模型用量')
    .replace(/^\s*\*{2}(?!\*)|\*{2}\s*$/g,'');
}

function inline(text: string): ReactNode[] {
  const tokens = /\*\*([^*\n]+)\*\*|`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g;
  const out: ReactNode[] = [];
  let start = 0;
  for(const token of text.matchAll(tokens)){
    const index=token.index ?? 0;
    if(index>start) out.push(readableText(text.slice(start,index)));
    if(token[1]) out.push(<strong key={index}>{readableText(token[1])}</strong>);
    else if(token[2]) out.push(readableText(token[2]));
    else out.push(<a key={index} href={token[4]} target="_blank" rel="noopener noreferrer">{readableText(token[3])}</a>);
    start=index+token[0].length;
  }
  if(start<text.length) out.push(readableText(text.slice(start)));
  return out;
}

function tableCells(line: string): string[] {
  return line.trim().replace(/^\|/,'').replace(/\|$/,'').split(/(?<!\\)\|/).map(cell=>cell.trim().replace(/\\\|/g,'|'));
}
const rule = /^:?-{2,}:?$/;
const heading = /^#{1,6}\s+(.+)$/;
const listItem = /^([-+*]|\d+[.)、])\s+(.+)$/;

export function AgentReply({text}:{text:string}) {
  const content: ReactNode[]=[];
  const lines=text.replace(/\r\n/g,'\n').split('\n');
  const isTable=(i:number)=>Boolean(lines[i+1]?.includes('|') && lines[i].includes('|') && tableCells(lines[i+1]).every(cell=>rule.test(cell)));
  for(let i=0;i<lines.length;){
    const key=i;
    const line=lines[i].trim();
    if(!line){i++;continue;}
    if(isTable(i)){
      const headers=tableCells(line);
      const rows: string[][]=[];
      i+=2;
      while(i<lines.length&&lines[i].trim()&&lines[i].includes('|')){
        rows.push(tableCells(lines[i++]));
      }
      if(rows.length){
        content.push(<div className="reply-table" key={key}>{rows.map((row,index)=>
          <div className="reply-row" key={index}>
            <strong className="reply-row-title">{inline(row[0] ?? '')}</strong>
            <dl>{row.slice(1).map((cell,j)=>cell&&<Fragment key={j}>
              <dt>{inline(headers[j+1] || '')}</dt><dd>{inline(cell)}</dd>
            </Fragment>)}</dl>
          </div>
        )}</div>);
      }
      continue;
    }
    const section=line.match(heading);
    if(section){
      content.push(<h4 key={key}>{inline(section[1])}</h4>);
      i++;
      continue;
    }
    const item=line.match(listItem);
    if(item){
      const numbered=/^\d/.test(item[1]);
      const entries: ReactNode[]=[];
      for(let next=lines[i]?.trim().match(listItem);next&&/^\d/.test(next[1])===numbered;next=lines[i]?.trim().match(listItem)){
        entries.push(<li key={i}>{inline(next[2])}</li>);
        i++;
      }
      content.push(numbered?<ol key={key}>{entries}</ol>:<ul key={key}>{entries}</ul>);
      continue;
    }
    const paragraph=[line];
    i++;
    while(i<lines.length && lines[i].trim() && !heading.test(lines[i].trim()) && !listItem.test(lines[i].trim()) && !isTable(i)) {
      paragraph.push(lines[i++].trim());
    }
    content.push(<p key={key}>{inline(paragraph.join('\n'))}</p>);
  }
  return <div className="agent-reply">{content}</div>;
}
