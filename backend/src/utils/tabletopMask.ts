import type { FogState } from '../types/walls';
import type { Lit, RulePolygon, Viewer } from './visibilityRule';

interface Raster {
  width: number;
  height: number;
  mapWidth: number;
  mapHeight: number;
}

// Scan-convert the same wall-clipped polygons used for ordinary players. Work
// one row at a time, so a room with many viewers needs no per-pixel raycasts.
function paint(
  target: Uint8Array,
  row: number,
  raster: Raster,
  poly: RulePolygon,
  value: number,
  circle?: { x: number; y: number; r: number },
) {
  const y = ((row + 0.5) * raster.mapHeight) / raster.height;
  let left = 0,
    right = raster.mapWidth;
  if (circle) {
    const dy = y - circle.y;
    if (Math.abs(dy) > circle.r) return;
    const reach = Math.sqrt(circle.r * circle.r - dy * dy);
    left = circle.x - reach;
    right = circle.x + reach;
  }
  const hits: number[] = [];
  for (let i = 0, j = poly.points.length - 1; i < poly.points.length; j = i++) {
    const a = poly.points[j],
      b = poly.points[i];
    if (a.y > y !== b.y > y) hits.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
  }
  hits.sort((a, b) => a - b);
  for (let i = 0; i + 1 < hits.length; i += 2) {
    const start = Math.max(0, Math.ceil((Math.max(left, hits[i]) * raster.width) / raster.mapWidth - 0.5));
    const end = Math.min(
      raster.width,
      Math.ceil((Math.min(right, hits[i + 1]) * raster.width) / raster.mapWidth - 0.5),
    );
    if (end > start) target.fill(value, start, end);
  }
}

export function tabletopMask(
  raster: Raster,
  viewers: Viewer[],
  lights: Lit[],
  global: boolean,
  lighting: boolean,
  fogEnabled: boolean,
  fog: FogState | null,
) {
  const result = new Uint8Array(raster.width * raster.height);
  const sight = new Uint8Array(raster.width),
    dark = new Uint8Array(raster.width),
    light = new Uint8Array(raster.width),
    single = new Uint8Array(raster.width);
  for (let y = 0; y < raster.height; y++) {
    sight.fill(0);
    dark.fill(0);
    light.fill(0);
    if (lighting) {
      for (const v of viewers) {
        paint(sight, y, raster, v.sight, 1);
        if (!global)
          paint(dark, y, raster, v.sight, 1, { x: v.cx, y: v.cy, r: Math.max(v.selfPx, v.darkvisionPx) });
      }
      if (!global)
        for (const l of lights) {
          single.fill(0);
          paint(single, y, raster, l.reach, 1, { x: l.cx, y: l.cy, r: l.dimPx });
          paint(single, y, raster, l.reach, 2, { x: l.cx, y: l.cy, r: l.brightPx });
          for (let x = 0; x < raster.width; x++) light[x] = Math.min(2, light[x] + single[x]);
        }
    }
    const fogRow = fog ? Math.floor(((y + 0.5) * raster.mapHeight) / raster.height / fog.cellPx) : 0;
    for (let x = 0; x < raster.width; x++) {
      if (
        fogEnabled &&
        (!fog ||
          !fog.revealed[
            fogRow * fog.fogCols + Math.floor(((x + 0.5) * raster.mapWidth) / raster.width / fog.cellPx)
          ])
      )
        continue;
      result[y * raster.width + x] = !lighting
        ? 2
        : sight[x]
          ? global
            ? 2
            : Math.min(2, dark[x] + light[x])
          : 0;
    }
  }
  return result;
}
