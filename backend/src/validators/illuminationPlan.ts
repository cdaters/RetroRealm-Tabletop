import { z } from 'zod';
import { fitsMap, mapPolygon } from './mapPolygon';

export const illuminationRegions = z.array(z.strictObject({
  id: z.uuid(), name: z.string().trim().min(1).max(80), light: z.enum(['daylight','darkness']),
  points: mapPolygon,
})).max(24).refine(rows => new Set(rows.map(r => r.id)).size === rows.length, 'Each region needs its own identity.');

export function fitsIlluminationMap(regions: z.infer<typeof illuminationRegions>, width: number, height: number) {
  return regions.every(region => fitsMap(region.points, width, height));
}

/** Plans use grid coordinates. The sight rule and terrain renderer use map pixels. */
export function regionalAmbient(map: { gridSize: number; globalIllumination: boolean }, stored: unknown) {
  const regions = illuminationRegions.parse(stored);
  return {
    daylight: map.globalIllumination,
    regions: regions.map(region => ({
      daylight: region.light === 'daylight',
      points: region.points.map(point => ({ x: point.x * map.gridSize, y: point.y * map.gridSize })),
    })),
  };
}
