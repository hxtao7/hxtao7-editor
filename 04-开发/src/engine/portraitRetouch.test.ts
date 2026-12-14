import { describe, expect, it } from 'vitest';
import { NATURAL_PORTRAIT, normalizePortraitRetouch, portraitRegions } from './portraitRetouch';

describe('portrait retouch', () => {
  it('leaves older clips off and clamps saved strength values', () => {
    expect(normalizePortraitRetouch()).toEqual({ enabled: false, smooth: 0, evenTone: 0, brighten: 0, darkCircles: 0 });
    expect(normalizePortraitRetouch({ ...NATURAL_PORTRAIT, enabled: false }).brighten).toBe(0);
    expect(normalizePortraitRetouch({ enabled: true, smooth: 104, brighten: -5, evenTone: NaN }))
      .toEqual({ ...NATURAL_PORTRAIT, smooth: 100, brighten: 0 });
  });

  it('places the two dark-circle masks below the lower eyelids', () => {
    const points = Array.from({ length: 478 }, () => ({ x: .5, y: .5 }));
    points[10] = { x: .5, y: .2 };
    points[152] = { x: .5, y: .8 };
    points[234] = { x: .25, y: .5 };
    points[454] = { x: .75, y: .5 };
    for (const [index, x, y] of [[33,.32,.42],[133,.44,.42],[145,.38,.44],[362,.56,.42],[263,.68,.42],[374,.62,.44]]) {
      points[index] = { x, y };
    }
    const regions = portraitRegions(points, 1000, 1000)!;
    expect(regions.underEyes).toHaveLength(2);
    for (const eye of regions.underEyes) expect(eye.y - eye.ry).toBeGreaterThan(440);
    expect(portraitRegions([], 1000, 1000)).toBeNull();
  });
});
