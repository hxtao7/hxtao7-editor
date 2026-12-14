import { describe, expect, it } from 'vitest';
import type { MediaAsset, TimelineClip } from '../types';
import { emptyProject, setClipSpeed, splitTimelineClip, trimClipLeft, trimClipRight } from './projectState';
import { findTimelineSnap, mediaTimeAt, motionTimeAt } from './timelineEditing';
import { buildFfmpegArgs, subtractVoiceoverIntervals } from '../server/exportApi';

const camera: TimelineClip = { id: 'cam', track: 'camera', start: 2, duration: 4, sourceStart: 1, label: '出镜' };

describe('manual timeline editing', () => {
  it('retimes the source without changing its in or out point, then splits and trims in source time', () => {
    const project = { ...emptyProject(), clips: [camera] };
    const fast = setClipSpeed(project, camera.id, 2.5);
    expect(fast.clips[0]).toMatchObject({ duration: 1.6, playbackRate: 2.5, sourceStart: 1, origin: 'manual' });
    expect(mediaTimeAt(fast.clips[0], 3)).toBe(3.5);
    expect(setClipSpeed(fast, camera.id, 1).clips[0].duration).toBe(4);
    const split = splitTimelineClip(fast, camera.id, 2.72, 'second');
    expect(split.clips[0].duration).toBeCloseTo(.72);
    expect(split.clips[1]).toMatchObject({ id: 'second', start: 2.72, sourceStart: 2.8, playbackRate: 2.5 });
    expect(trimClipLeft(fast, camera.id, 2.4).clips[0]).toMatchObject({ start: 2.4, duration: 1.2, sourceStart: 2 });
    expect(trimClipLeft(fast, camera.id, 0).clips[0]).toMatchObject({ start: 1.6, duration: 2, sourceStart: 0 });
  });

  it('splits a motion template near its edge, and can restore a trimmed source interval', () => {
    const motion: TimelineClip = {
      id: 'motion', track: 'packaging', start: 41.72, duration: 6.12, label: '3D 终端切换',
      githubMotion: {
        source: 'github-hyperframes', repo: 'nutllwhy/hyperframes-motion-library',
        templateId: 'shot-terminal-sequence', templateName: '3D 终端切换', category: 'shots',
        styleId: 'classic-orange', exportMode: 'mp4', variables: { terminalFadeIn: .36, terminalFadeOut: .36 },
      },
    };
    const project = { ...emptyProject(), clips: [motion] };
    const shortened = trimClipRight(project, motion.id, 5.12);
    expect(shortened.clips[0].duration).toBe(5.12);
    expect(shortened.clips[0].githubMotion?.playbackRange?.end).toBeCloseTo(4.76 / 5.76);
    const restored = trimClipRight(shortened, motion.id, 8);
    expect(restored.clips[0].duration).toBe(6.12);
    expect(restored.clips[0].githubMotion?.playbackRange?.end).toBeCloseTo(1);
    const pieces = splitTimelineClip(project, motion.id, 47.48, 'tail').clips;
    expect(pieces[0]).toMatchObject({ duration: 5.76, githubMotion: { variables: { terminalFadeIn: .36, terminalFadeOut: 0 } } });
    expect(pieces[1]).toMatchObject({ id: 'tail', duration: .36, githubMotion: { variables: { terminalFadeIn: 0, terminalFadeOut: .36 } } });
    expect(motionTimeAt(0, 1, 8.2, pieces[1].githubMotion?.playbackRange)).toBeCloseTo(8.2);
  });

  it('shortens video from the right and extends only to the available original media', () => {
    const asset: MediaAsset = {
      id: 'media', role: 'camera', name: '视频', fileName: 'video.mp4', duration: 6,
      fileSize: 100, mimeType: 'video/mp4', lastModified: 0, waveform: [], relinkStatus: 'ready',
    };
    const project = { ...emptyProject(), clips: [{ ...camera, assetId: 'media' }], assets: [asset] };
    const shorter = trimClipRight(project, camera.id, 1);
    expect(shorter.clips[0]).toMatchObject({ start: 2, sourceStart: 1, duration: 1 });
    expect(trimClipRight(shorter, camera.id, 20).clips[0]).toMatchObject({ start: 2, sourceStart: 1, duration: 5 });
  });

  it('snaps the nearest selected edge using a pixel-sized tolerance', () => {
    expect(findTimelineSnap([3.86, 7.86], [4, 8.01], 45)).toEqual({ target: 4, delta: expect.closeTo(.14) });
    expect(findTimelineSnap([3.86], [4], 100)).toBeNull();
  });

  it('exports the matching source interval and pitch-preserving tempo', () => {
    const source = { ...camera, playbackRate: 2, duration: 2 };
    const voice: TimelineClip = { id: 'voice', track: 'voiceover', start: 2.5, duration: .5, label: '旁白' };
    expect(subtractVoiceoverIntervals([source], [voice]).map(({ start, sourceStart }) => [start, sourceStart])).toEqual([[2,1],[3,3]]);
    const args = buildFfmpegArgs({
      width: 1280, height: 720, fps: 30, durationSec: 4,
      hasMusic: false, musicVolume: 0, cameraHasAudio: true, cameraPath: 'cam.mp4',
      outputPartialPath: 'output.mp4', clips: [source],
    });
    expect(args.join(' ')).toContain('atrim=start=1.000:duration=4.000,asetpts=PTS-STARTPTS,atempo=2');
  });
});
