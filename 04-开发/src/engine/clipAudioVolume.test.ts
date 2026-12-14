import { expect, it } from 'vitest';
import type { TimelineClip } from '../types';
import { clipAudioGain } from './timelineEditing';
import { emptyProject, updateClip } from './projectState';
import { parseProjectJson, serializeProject } from './projectStorage';
import { buildFfmpegArgs } from '../server/exportApi';

const cam: TimelineClip = { id: 'camera', track: 'camera', start: 0, duration: 1, label: '出镜' };
const voi: TimelineClip = { id: 'voice', track: 'voiceover', start: 1, duration: 1, label: '旁白' };
const rec: TimelineClip = { id: 'screen', track: 'screen_gap', start: 1, duration: 1, label: '录屏', screenRecordingId: 'rec_0123456789abcdef' };

it('uses original speech levels and keeps existing recordings muted by default', () => {
  expect([cam, voi, rec].map(clipAudioGain)).toEqual([1, 1, 0]);
  const project = { ...emptyProject(), clips: [cam, rec] };
  const changed = updateClip(project, cam.id, { audioVolume: 250 });
  expect(clipAudioGain(parseProjectJson(serializeProject(changed)).clips[0])).toBe(2);
  expect(clipAudioGain({ ...rec, audioVolume: 35 })).toBe(.35);
});

it('applies independent volume to camera, voiceover and opted-in screen recordings', () => {
  const args = buildFfmpegArgs({
    width: 1280, height: 720, fps: 30, durationSec: 2,
    hasMusic: false, musicVolume: 0, cameraHasAudio: true, cameraPath: 'cam.mp4', voiceoverPath: 'voice.wav',
    recordingSources: new Map([[rec.screenRecordingId!, { path: 'screen.mp4', hasAudio: true }]]),
    outputPartialPath: 'output.mp4',
    clips: [{ ...cam, audioVolume: 40 }, { ...voi, audioVolume: 160 }, { ...rec, audioVolume: 25 }],
  });
  const filter = args[args.indexOf('-filter_complex') + 1];
  expect(filter).toContain('volume=0.400');
  expect(filter).toContain('volume=1.600');
  expect(filter).toContain('volume=0.250');
  expect(args).toContain('screen.mp4');
});
