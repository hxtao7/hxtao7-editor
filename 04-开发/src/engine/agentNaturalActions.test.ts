import { describe, expect, it } from 'vitest';
import { emptyProject } from './projectState';
import { allowedRecordingAddress, readNaturalAction, removeNaturalTarget } from './agentNaturalActions';
import type { ScreenRecording } from '../types';

const recording = (id:string, name:string):ScreenRecording =>
  ({id,name,fileName:id+'.mp4',mimeType:'video/mp4',fileSize:20,duration:3,createdAt:'2026-12-05'});
describe('natural project actions',()=>{
  it('uses only allowed operations and requires a real target or HTTPS recording address',()=>{
    expect(readNaturalAction({kind:'run',targetId:'selection'})).toBeNull();
    expect(readNaturalAction({kind:'remove',targetId:''})).toBeNull();
    expect(readNaturalAction({kind:'record',targetId:'',url:'http://example.com/',duration:0,steps:[]})).toBeNull();
    expect(readNaturalAction({kind:'record',targetId:'gap',url:'',duration:0,steps:[{action:'shell'}]})).toBeNull();
    expect(readNaturalAction({kind:'record',targetId:'gap',url:'https://example.com',duration:3,steps:[]}))
      .toEqual({kind:'record',targetId:'gap',url:'https://example.com/',duration:3,steps:[]});
    expect(allowedRecordingAddress('录 https://example.com，三秒。','https://example.com/')).toBe(true);
    expect(allowedRecordingAddress('录 https://example.com，三秒。','https://unknown.test/')).toBe(false);
  });
  it('removes only the identified recording and keeps the original time slot',()=>{
    const a=recording('rec_aaaaaaaa','旧设置');
    const b=recording('rec_bbbbbbbb','首页');
    const project={...emptyProject(),screenRecordings:[a,b],clips:[{
      id:'gap',track:'screen_gap' as const,start:4,duration:3,label:'旧设置',screenRecordingId:a.id,
    }]};
    expect(removeNaturalTarget(project,'missing').state).toBe(project);
    const result=removeNaturalTarget(project,a.id);
    expect(result.state.screenRecordings).toEqual([b]);
    expect(result.state.clips).toEqual([{...project.clips[0],screenRecordingId:undefined,sourceStart:undefined}]);
  });
});
