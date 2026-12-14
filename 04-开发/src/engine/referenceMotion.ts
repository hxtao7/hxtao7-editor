const shapes = ['text','panel','frame','line'] as const;
const animations = ['fade','slide-up','slide-left','pop','draw','pulse'] as const;
type Shape = typeof shapes[number];
type Animation = typeof animations[number];
interface Layer {
  shape: Shape;
  animation: Animation;
  text: string;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  size: number;
  delay: number;
}
export interface ReferenceMotion { name: string; layers: Layer[] }
const color = /^#[0-9a-f]{6}$/i;
const bounded = (value: unknown,min:number,max:number) => typeof value === 'number' && Number.isFinite(value) && value>=min && value<=max;
export function readReferenceMotion(input: unknown): ReferenceMotion | undefined {
  if (!input || typeof input !== 'object') return;
  const motion = input as ReferenceMotion;
  if (typeof motion.name !== 'string' || !motion.name.trim() || !Array.isArray(motion.layers) ||
      !motion.layers.length || motion.layers.length > 6) return;
  const layers: Layer[] = [];
  for (const layer of motion.layers) {
    if (!layer || !shapes.includes(layer.shape) || !animations.includes(layer.animation) ||
        typeof layer.text !== 'string' || typeof layer.color !== 'string' || !color.test(layer.color) ||
        !bounded(layer.x,0,96) || !bounded(layer.y,0,96) ||
        !bounded(layer.width,1,100-layer.x) || !bounded(layer.height,1,100-layer.y) ||
        !bounded(layer.opacity,.05,1) || !bounded(layer.size,1,14) || !bounded(layer.delay,0,.75) ||
        (layer.shape==='text' && !layer.text.trim())) return;
    const {shape,animation,x,y,width,height,opacity,size,delay}=layer;
    layers.push({shape,animation,x,y,width,height,opacity,size,delay,text:layer.text.trim().slice(0,75),color:layer.color});
  }
  return {name:motion.name.trim().slice(0,48),layers};
}

const number = { type:'number' };
export const REFERENCE_MOTION_SCHEMA = {
  type:'object',additionalProperties:false,required:['name','layers'],
  properties:{name:{type:'string'},layers:{type:'array',items:{
    type:'object',additionalProperties:false,
    required:['shape','animation','text','color','x','y','width','height','opacity','size','delay'],
    properties:{ shape:{type:'string',enum:shapes},animation:{type:'string',enum:animations},
      text:{type:'string'},color:{type:'string'},x:number,y:number,width:number,height:number,opacity:number,size:number,delay:number },
  }}},
};

const progress = (n:number) => Math.max(0,Math.min(1,n));
export function referenceLayerFrame(layer:Layer, localTime:number, duration:number) {
  const phase=localTime/Math.max(.01,duration);
  const incoming=1-Math.pow(1-progress((phase-layer.delay)/.18),3);
  const fade=progress((1-phase)/.16);
  let transform:string|undefined;
  if(layer.animation==='slide-up')transform='translateY('+((1-incoming)*34)+'%)';
  if(layer.animation==='slide-left')transform='translateX('+((1-incoming)*45)+'%)';
  if(layer.animation==='pop')transform='scale('+(0.72+0.28*incoming)+')';
  if(layer.animation==='draw')transform='scaleX('+incoming+')';
  if(layer.animation==='pulse')transform='scale('+(1+Math.sin(phase*Math.PI*6)*.025*incoming)+')';
  return {opacity:layer.opacity*incoming*fade,transform};
}
