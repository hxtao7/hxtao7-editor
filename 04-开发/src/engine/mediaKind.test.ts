import { expect, it } from 'vitest';
import { projectMediaKind } from './media';

it('classifies stored project media by file format before the editing role', () => {
  expect(projectMediaKind({ role: 'voiceover', fileName: '口播片.mp4', mimeType: 'video/mp4' })).toBe('video');
  expect(projectMediaKind({ role: 'camera', fileName: '单独配音.M4A', mimeType: 'application/octet-stream' })).toBe('audio');
  expect(projectMediaKind({ role: 'voiceover', fileName: '麦克风.webm', mimeType: 'audio/webm;codecs=opus' })).toBe('audio');
  expect(projectMediaKind({ role: 'voiceover', fileName: '录屏.MOV', mimeType: '' })).toBe('video');
});
