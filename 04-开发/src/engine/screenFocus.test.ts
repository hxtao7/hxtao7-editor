import { describe, expect, it } from 'vitest';
import { parseProjectJson, serializeProject } from './projectStorage';
import { emptyProject } from './projectState';
import { DEFAULT_SCREEN_FOCUS, evaluateScreenFocus, screenFocusCue } from './screenFocus';
import type { TimelineClip } from '../types';

const focus = { ...DEFAULT_SCREEN_FOCUS, x: .8, y: .2, sourceTime: 3 };
const clip: TimelineClip = {
  id: 'capture', label: '录屏', track: 'screen_gap', start: 10, duration: 4,
  sourceStart: 1, playbackRate: 2, screenRecordingId: 'capture_demo', screenFocus: focus,
};

describe('screen focus', () => {
  it('keeps the cue on the source frame after a move or trim and skips excluded frames', () => {
    expect(screenFocusCue(clip, focus)).toBe(11);
    expect(screenFocusCue({ ...clip, start: 20 }, focus)).toBe(21);
    expect(screenFocusCue({ ...clip, start: 10.5, sourceStart: 2 }, focus)).toBe(11);
    expect(evaluateScreenFocus({ ...clip, sourceStart: 4 }, 11, 16 / 9, 16 / 9)).toBeUndefined();
  });

  it('anchors the click through letterboxing and returns to the original frame', () => {
    expect(evaluateScreenFocus(clip, 10.5, 1, 2)).toBeUndefined();
    const peak = evaluateScreenFocus(clip, 11, 1, 2);
    expect(peak?.x).toBeCloseTo(.8);
    expect(peak?.y).toBeCloseTo(.35);
    expect(peak?.transform).toContain('scale(1.42)');
    expect(peak?.rings).toHaveLength(1);
    expect(evaluateScreenFocus(clip, 12.4, 1, 2)?.rings).toHaveLength(0);
    expect(evaluateScreenFocus(clip, 13, 1, 2)).toBeUndefined();
  });

  it('round-trips multiple focus points on one continuous recording', () => {
    const first = { ...focus, lead: .25, hold: .25, release: .15 };
    const second = { ...first, sourceTime: 6, x: .35 };
    const project = { ...emptyProject(), clips: [{ ...clip, screenFocus: undefined, screenFocusPoints: [second, first] }] };
    const restored = parseProjectJson(serializeProject(project)).clips[0];
    expect(restored.screenFocusPoints).toEqual([first, second]);
    expect(evaluateScreenFocus(restored, 11, 16 / 9, 16 / 9)?.x).toBeCloseTo(.8);
    expect(evaluateScreenFocus(restored, 12, 16 / 9, 16 / 9)).toBeUndefined();
    expect(evaluateScreenFocus(restored, 12.5, 16 / 9, 16 / 9)?.x).toBeCloseTo(.35);
  });

  it('round-trips clip settings through project storage', () => {
    const project = { ...emptyProject(), clips: [clip] };
    expect(parseProjectJson(serializeProject(project)).clips[0].screenFocus).toEqual(focus);
  });
});
