import { CATEGORY_LABEL, GITHUB_TEMPLATES } from './githubPresets';
import { PRESETS } from './presets';
import { getShotcraftFields, isShotcraftTemplate } from './shotcraftPresets';

const DEFINITIONS: Record<string, { purpose: string; required: string; optional?: string; numeric?: string; list?: string; needs?: string }> = {
  'big-number-card': { purpose:'强调一个有出处的数字', required:'prefix value', optional:'eyebrow unit caption', numeric:'value' },
  'number-counter': { purpose:'数字逐步累加至目标', required:'title targetValue', optional:'prefix suffix note', numeric:'targetValue' },
  'before-after-stat': { purpose:'比较同一指标前后的数值', required:'label beforeLabel beforeValue afterLabel afterValue', optional:'unit conclusion', numeric:'beforeValue afterValue' },
  'bar-chart-grow': { purpose:'对比有标签的多组数值', required:'title labels values', optional:'subtitle', list:'labels values' },
  'line-chart-draw': { purpose:'表现按时间排列的真实趋势', required:'title labels values', optional:'subtitle', list:'labels values' },
  'horizontal-bar-compare': { purpose:'并列对比两个对象的数值', required:'title itemA valueA itemB valueB', optional:'unit caption', numeric:'valueA valueB' },
  'donut-progress': { purpose:'展示 0 到 100 的明确占比或进度', required:'title value', optional:'unit desc note', numeric:'value' },
  'chapter-title': { purpose:'划分章节或段落', required:'title', optional:'sectionNumber subtitle note' },
  'three-step-flow': { purpose:'口播确实包含三个步骤时依次展开', required:'title step1 step2 step3', optional:'desc1 desc2 desc3' },
  'keyword-blast': { purpose:'瞬间强调一个关键词', required:'keyword', optional:'kicker subtitle note' },
  'myth-fact-swap': { purpose:'先摆出误区再给出正确说法', required:'myth fact', optional:'mythLabel factLabel caption' },
  'key-point-marker': { purpose:'标注一句核心观点或关键指令', required:'point', optional:'kicker source' },
  'checklist-pop': { purpose:'逐项核对三个要点', required:'title item1 item2 item3' },
  'timeline-scan': { purpose:'呈现三个阶段或明确的时间节点', required:'title time1 label1 time2 label2 time3 label3' },
  'person-card-orbit': { purpose:'卡片环绕真人主体', required:'title', needs:'已配置的人物抠像素材' },
  'person-card-fan': { purpose:'卡片从真人身后扇形展开', required:'title', needs:'已配置的人物抠像素材' },
  'card-ring-spin': { purpose:'用六张文字卡轮转呈现六个短要点', required:'title card1 card2 card3 card4 card5 card6' },
  'card-flip-reveal': { purpose:'用两张卡做前后对照或观点反转', required:'title card1 card2' },
  'shot-brand-ink': { purpose:'墨印方式呈现品牌或节目名', required:'title', optional:'subtitle' },
  'shot-data-landscape': { purpose:'沿路线依次出现四个节点', required:'title word1 word2 word3 word4', optional:'subtitle' },
  'shot-icon-field': { purpose:'图标矩阵渐变出现', required:'title', needs:'图标图片' },
  'shot-orbit-title': { purpose:'用六张短文字卡环绕中心标题', required:'title word1 word2 word3 word4 word5 word6', optional:'subtitle' },
  'shot-stroke-build': { purpose:'用霓虹笔画拼出短开场标题', required:'title' },
  'shot-word-roll': { purpose:'在固定短句后逐项滚动高亮六个词', required:'title word1 word2 word3 word4 word5 word6' },
  'shot-riso': { purpose:'用双色印刷海报强调短标题', required:'title', optional:'subtitle' },
  'shot-spotlight': { purpose:'聚光灯扫过标题或结尾金句', required:'title', optional:'subtitle' },
  'shot-tilted-page': { purpose:'倾斜滑行展示真实界面', required:'title', needs:'真实界面截图' },
  'shot-grazing-camera': { purpose:'贴面掠过放大界面细节', required:'title', needs:'真实界面截图' },
  chapter: { purpose:'简洁章节分隔', required:'secondaryText', optional:'primaryText eyebrow captionText badgeText' },
  big_number: { purpose:'用简版数字卡突出一条真实数据', required:'primaryText', optional:'secondaryText eyebrow captionText badgeText' },
  duration_cost: { purpose:'突出文稿中明确提到的耗时或成本', required:'primaryText secondaryText', optional:'eyebrow captionText badgeText' },
  'image-motion': { purpose:'在用户图片中切换多个关注点', required:'', needs:'已指定的图片和焦点位置' },
  'pip-motion': { purpose:'把出镜人物缩到角落，露出录屏', required:'', needs:'已选定的出镜、录屏和片段范围' },
};

const entries = [
  ...GITHUB_TEMPLATES.map(t => ({ id:t.id, name:t.name, category:CATEGORY_LABEL[t.category], duration:t.duration, landscapeOnly:t.category==='shots' })),
  ...PRESETS.map(t => ({ id:t.type, name:t.name, category:CATEGORY_LABEL[t.category], duration:t.defaultDuration, landscapeOnly:false })),
  { id:'image-motion', name:'单图多焦点', category:'图片动效', duration:0, landscapeOnly:false },
  { id:'pip-motion', name:'出镜缩到角落', category:'画中画运镜', duration:0, landscapeOnly:false },
];
export const AGENT_TEMPLATES = entries.flatMap(entry => {
  const definition = DEFINITIONS[entry.id];
  return definition ? [{...entry,...definition}] : [];
});
type AgentTemplate = typeof AGENT_TEMPLATES[number];
const byId = new Map(AGENT_TEMPLATES.map(entry => [entry.id,entry]));
const keys = (value?: string) => value ? value.split(' ') : [];
export function autoAgentTemplate(id: string, aspectRatio: unknown): AgentTemplate | undefined {
  const item = byId.get(id);
  return item && !item.needs && (!item.landscapeOnly || aspectRatio==='16:9') ? item : undefined;
}

export function agentTemplateGuide(aspectRatio: unknown, allowed?: readonly string[]): string {
  const catalog = AGENT_TEMPLATES.filter(t => (!t.landscapeOnly || aspectRatio==='16:9') && (!allowed || allowed.includes(t.id)));
  return catalog.map(t => {
    const availability = t.needs ? '手动补素材：' + t.needs : '必填 ' + t.required + (t.optional ? '；选填 ' + t.optional : '');
    return t.id+' '+t.name+'（'+t.category+'）：'+t.purpose+'；'+availability+(t.list?'；labels 和 values 用英文逗号分隔，两列等长':'');
  }).join('\n');
}

export function buildAgentTemplateFields(template: AgentTemplate, input: unknown, groundedText?: string): Record<string, string | number> | null {
  if (!Array.isArray(input)) return null;
  const required = keys(template.required);
  const optional = keys(template.optional);
  const numeric = new Set(keys(template.numeric));
  const accepts = new Set([...required,...optional]);
  const output: Record<string, string | number> = Object.fromEntries(optional.map(key => [key,'']));
  const sourceNumbers = new Set((groundedText ?? '').replace(/(?<=\d)[,，](?=\d{3}(?:\D|$))/g,'').match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? []);
  const checkNumber = (value: string) => /^-?\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value)) &&
    (groundedText === undefined || sourceNumbers.has(Number(value)));
  for (const item of input.slice(0,32)) {
    if (!item || typeof item.key!=='string' || !accepts.has(item.key) || typeof item.value!=='string') continue;
    const value = item.value.trim().slice(0,240);
    if (!value) continue;
    if (numeric.has(item.key)) {
      if (checkNumber(value)) output[item.key] = Number(value);
    } else {
      output[item.key] = value;
    }
  }
  if (required.some(key => output[key] === undefined || output[key] === '')) return null;
  if (template.list) {
    const labels = String(output.labels).split(/[,，]/).map(label=>label.trim());
    const values = String(output.values).split(/[,，]/).map(value=>value.trim());
    if (labels.length<2 || labels.length>12 || labels.length!==values.length || labels.some(label=>!label) || !values.every(checkNumber)) return null;
    output.labels = labels.join(',');
    output.values = values.join(',');
  }
  if (template.id==='donut-progress' && (Number(output.value)<0 || Number(output.value)>100)) return null;
  if (['big_number','duration_cost'].includes(template.id)) {
    const numbers = String(output.primaryText).match(/-?\d+(?:\.\d+)?/g);
    if (!numbers?.length || !numbers.every(checkNumber)) return null;
  }
  if (isShotcraftTemplate(template.id)) {
    for (const field of getShotcraftFields(template.id)) {
      if (field.control==='image') output[field.id]='';
    }
  }
  return output;
}
