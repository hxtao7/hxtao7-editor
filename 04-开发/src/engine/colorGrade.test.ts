import { expect, it } from 'vitest';
import { buildColorGradeFilter, normalizeColorGrade, sampleColorCurve } from './colorGrade';
import { emptyProject, updateClip } from './projectState';
import { parseProjectJson, serializeProject } from './projectStorage';

it('keeps neutral clips unfiltered and clamps malformed saved values', () => {
  expect(buildColorGradeFilter()).toBeNull();
  const grade = normalizeColorGrade({ saturation: 999, contrast: -500, temperature: NaN });
  expect(grade).toMatchObject({ saturation: 100, contrast: -75, temperature: 0 });
});

it('anchors a smooth curve at user points without crossing adjacent output values', () => {
  const points = [[0,0],[.25,.12],[.74,.91],[1,1]] as const;
  const samples = sampleColorCurve(points, 101);
  expect(samples[25]).toBeCloseTo(.12);
  expect(samples[74]).toBeCloseTo(.91);
  expect(samples.every((value,index)=>index===0||value>=samples[index-1])).toBe(true);
  expect(samples.at(-1)).toBe(1);
});

it('applies a per-channel curve without changing the other channel tables and saves it with the clip', () => {
  const adjusted = normalizeColorGrade({ curves:{ red:[[0,0],[.5,.81],[1,1]] } });
  const filter = buildColorGradeFilter(adjusted);
  expect(filter?.tables[0]).not.toEqual(filter?.tables[1]);
  expect(filter?.tables[1]).toEqual(filter?.tables[2]);
  const state={...emptyProject(), clips:[{id:'a',track:'camera' as const,start:0,duration:3,label:'测试视频'}]};
  const changed=updateClip(state,'a',{colorGrade:adjusted});
  expect(parseProjectJson(serializeProject(changed)).clips[0].colorGrade?.curves.red).toEqual(adjusted.curves.red);
});
