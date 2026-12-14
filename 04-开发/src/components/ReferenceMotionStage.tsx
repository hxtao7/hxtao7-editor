import type { CSSProperties } from 'react';
import { referenceLayerFrame, type ReferenceMotion } from '../engine/referenceMotion';

export function ReferenceMotionStage({motion,time,duration}:{motion:ReferenceMotion;time:number;duration:number}) {
  return <div data-testid="reference-motion-stage" aria-label={motion.name}
    style={{position:'absolute',inset:0,zIndex:4,pointerEvents:'none',containerType:'size',overflow:'hidden'}}>
    {motion.layers.map((layer,index)=>{
      const frame=referenceLayerFrame(layer,time,duration);
      const box:CSSProperties={position:'absolute',boxSizing:'border-box',left:layer.x+'%',top:layer.y+'%',
        width:layer.width+'%',height:layer.height+'%',transformOrigin:layer.animation==='draw'?'left center':'center',
        ...frame,color:layer.color};
      if(layer.shape==='text') Object.assign(box,{display:'flex',alignItems:'center',fontWeight:800,letterSpacing:'.015em',
        lineHeight:1.12,fontSize:'min('+layer.size+'cqw,'+layer.size*1.6+'cqh)',overflow:'hidden',overflowWrap:'anywhere',textShadow:'0 .05em .25em #101016'});
      if(layer.shape==='panel'||layer.shape==='line') box.backgroundColor=layer.color;
      if(layer.shape==='panel'||layer.shape==='frame') box.borderRadius='min(1.4cqw,2cqh)';
      if(layer.shape==='frame') box.border='max(1px, .25cqw) solid '+layer.color;
      return <div key={index} data-overlay-part style={box}>{layer.shape==='text'?layer.text:null}</div>;
    })}
  </div>;
}
