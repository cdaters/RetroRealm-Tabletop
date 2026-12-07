import { describe, expect, it } from 'vitest';
import { calibratedView, measureDisplay, validCalibration } from '../tabletopScale';

describe('physical map squares', () => {
  it('keeps a one-inch square at its measured physical size when the browser zoom changes', () => {
    const profile = measureDisplay('TV', 50, 200, 2, 25.4)!;
    const box = (width:number, height:number, pixelRatio:number) => calibratedView(8, 5, {width,height,pixelRatio}, profile).split(' ').map(Number);
    const normal = box(1200,800,2), zoomed = box(800,533,3);
    expect(1200 / normal[2] * 2 / profile.devicePixelsPerMm).toBeCloseTo(25.4);
    expect(800 / zoomed[2] * 3 / profile.devicePixelsPerMm).toBeCloseTo(25.4);
    expect(zoomed[0] + zoomed[2]/2).toBeCloseTo(8);
    expect(normal[1] + normal[3]/2).toBeCloseTo(5);
    expect(measureDisplay('TV',300,1200,2,25.4)).toEqual(profile);
  });
  it('rejects invalid measurements and damaged saved profiles', () => {
    expect(measureDisplay('TV',0,200,1,25.4)).toBeNull();
    expect(measureDisplay('',50,200,1,25.4)).toBeNull();
    expect(validCalibration({name:'TV',devicePixelsPerMm:Infinity,squareMm:25})).toBe(false);
  });
});
