import { expect, it } from 'vitest';
import { emptyProject, updateClip } from './projectState';
import { getTimelineLane, clampLaneMove } from './timelineEditing';
import { parseProjectJson, serializeProject } from './projectStorage';

it('saves a new row independently of the material type and clamps group moves', () => {
  const clip = { id: 'voice', track: 'voiceover' as const, label: '旁白', start: 4, duration: 2 };
  expect(getTimelineLane(clip)).toBe(5);
  const moved = updateClip({ ...emptyProject(), clips: [clip] }, clip.id, { lane: 4 });
  const reopened = parseProjectJson(serializeProject(moved)).clips[0];
  expect(getTimelineLane(reopened)).toBe(4);
  expect(reopened).toMatchObject({ track: 'voiceover', start: 4 });
  expect(clampLaneMove([1, 4], -3, 6)).toBe(-1);
  expect(clampLaneMove([1, 4], 3, 6)).toBe(2);
});
