import { describe, expect, it } from 'vitest';
import { scaleFromCornerDrag } from './timelineEditing';

describe('preview transform handles', () => {
  it('scales proportionally around the center in opposite corners', () => {
    expect(scaleFromCornerDrag(100, 100, 50, 25, 12.5)).toBe(125);
    expect(scaleFromCornerDrag(100, -100, -50, 25, 12.5)).toBe(75);
  });

  it('ignores motion perpendicular to the diagonal and clamps to the media scale range', () => {
    expect(scaleFromCornerDrag(130, 100, 50, 10, -20)).toBe(130);
    expect(scaleFromCornerDrag(100, 100, 50, 500, 250)).toBe(300);
    expect(scaleFromCornerDrag(100, 100, 50, -500, -250)).toBe(25);
  });
});
