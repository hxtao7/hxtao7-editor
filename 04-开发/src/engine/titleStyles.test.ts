import { describe, expect, it } from 'vitest';
import { activeClip, emptyProject, insertTitleClip } from './projectState';
import { activeTitleClips, titlePreset, TITLE_STYLES } from './titleStyles';
import { parseProjectJson, serializeProject } from './projectStorage';
import { sanitizeProjectForExport } from './exportClient';

describe('title overlays', () => {
  it('keeps titles independently editable and preserves overlapping packaging and subtitles', () => {
    const project = emptyProject();
    const template = { id: 'template', track: 'packaging', lane: 5, start: 0, duration: 5, label: '动效' } as const;
    const subtitle = { id: 'caption', track: 'subtitle', start: 0, duration: 5, label: '字幕' } as const;
    project.clips = [template, subtitle];
    const inserted = TITLE_STYLES.reduce((state, preset) => insertTitleClip(state, preset.id,
      { ...titlePreset(preset.id), position: 'right' }, 1, preset.duration), project);
    const saved = parseProjectJson(serializeProject(inserted));

    expect(activeClip(saved.clips, 'packaging', 1)).toEqual(template);
    expect(activeClip(saved.clips, 'subtitle', 1)).toEqual(subtitle);
    expect(activeTitleClips(saved.clips, 1).map(clip => clip.titleStyle?.id)).toEqual(TITLE_STYLES.map(preset => preset.id));
    expect(new Set(activeTitleClips(saved.clips, 1).map(clip => clip.lane)).size).toBe(TITLE_STYLES.length);
    expect(activeTitleClips(sanitizeProjectForExport(saved).clips, 1).map(clip => clip.titleStyle?.position))
      .toEqual(TITLE_STYLES.map(() => 'right'));
    expect(activeTitleClips(saved.clips, .99)).toHaveLength(0);
  });
});
it('keeps reusable subject titles and their source mask through save and export', () => {
  const ids = ['subject-headline', 'subject-planes', 'subject-words'];
  expect(TITLE_STYLES.filter(preset => preset.id.startsWith('subject-')).map(preset => preset.id)).toEqual(ids);
  const base = emptyProject();
  const style = {
    ...titlePreset('subject-headline'),
    text: '10亿',
    equalHeight: true,
    subject: { assetId: 'camera-a', matteId: 'rec_0123456789abcdef', start: 5, duration: 2 },
    punch: 6,
  } as const;
  const edited = insertTitleClip(base, 'beat', style, 4, 1.5);
  const saved = parseProjectJson(serializeProject(edited));
  expect(sanitizeProjectForExport(saved).clips[0].titleStyle).toEqual(style);
});
