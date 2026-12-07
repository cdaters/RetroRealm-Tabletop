import type { Map as GameMap } from '@prisma/client';
import { z } from 'zod';
import { mapPolygon, fitsMap } from '../validators/mapPolygon';
import { isPointVisible } from '../utils/raycasting';
import { tokenCentre } from '../utils/tokenCentre';
import { soundCrossesBarrier } from '../utils/movement';
import { readTokens } from '../utils/prisma-json';
import { sceneAudience } from './sceneAudience';
import { WallSegmentSchema } from '../validators/walls';

export const soundPosition = z.strictObject({
  column: z.int().positive(), row: z.int().positive(), radiusFeet: z.number().positive().max(10000),
  spirit: z.boolean(), dampenWalls: z.boolean(), zonePoints: mapPolygon.nullish(),
});
export type SoundPosition = z.infer<typeof soundPosition>;
type SoundMap = Pick<GameMap, 'gridSize' | 'feetPerSquare' | 'width' | 'height' | 'tokens' | 'wallSegments'>;

/** A seat hears the loudest authorized listener once, including a controlled companion. */
export function soundFitsMap(source: SoundPosition, width: number, height: number) {
  return source.zonePoints ? fitsMap(source.zonePoints, width, height) : source.column <= width && source.row <= height;
}

export function positionalGain(map: SoundMap, source: SoundPosition, spirit: boolean, playerId?: string) {
  if (source.spirit !== spirit || !soundFitsMap(source, map.width, map.height)) return 0;
  const origin = { x: (source.column - 0.5) * map.gridSize, y: (source.row - 0.5) * map.gridSize };
  const { party } = sceneAudience(readTokens(map.tokens), spirit, playerId);
  if (source.zonePoints) {
    const zone = { points: source.zonePoints };
    return party.some(token => {
      const point = tokenCentre(token, map.gridSize, map.height);
      return isPointVisible({ x: point.x / map.gridSize, y: point.y / map.gridSize }, zone);
    }) ? 1 : 0;
  }
  const walls = source.dampenWalls ? WallSegmentSchema.array().safeParse(map.wallSegments) : undefined;
  if (walls && !walls.success) return 0;
  let loudest = 0;
  for (const token of party) {
    const point = tokenCentre(token, map.gridSize, map.height);
    const feet = Math.hypot(origin.x - point.x, origin.y - point.y) * map.feetPerSquare / map.gridSize;
    let gain = Math.max(0, 1 - feet / source.radiusFeet);
    if (gain <= loudest) continue;
    if (walls?.success && soundCrossesBarrier(origin, point, walls.data)) gain *= 0.5;
    loudest = Math.max(loudest, gain);
  }
  return loudest;
}
