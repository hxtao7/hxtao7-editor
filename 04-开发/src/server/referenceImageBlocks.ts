import type { ReferenceFrames } from './referenceVideo';

export function referenceImageBlocks(reference: ReferenceFrames, title: string) {
  return reference.frames.flatMap(frame=>{
    const description = frame.grid
      ? title+'｜从 '+frame.time+' 秒开始，'+frame.grid.count+' 格，每格 1 秒。按每行从左到右、每列从上到下读，'+frame.grid.columns+' 列，忽略最后空格。'
      : title+'｜'+frame.time.toFixed(2)+' 秒。';
    return [{type:'input_text' as const,text:description},{type:'input_image' as const,image_url:frame.dataUrl,detail:'low' as const}];
  });
}
