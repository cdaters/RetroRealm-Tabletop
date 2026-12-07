import { z } from 'zod';

const point = z.strictObject({ x: z.number().finite().min(0), y: z.number().finite().min(0) });
type Point = z.infer<typeof point>;

function turn(a: Point, b: Point, c: Point) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function overlaps(a: Point, b: Point, c: Point, d: Point) {
  if (Math.max(a.x,b.x) < Math.min(c.x,d.x) || Math.max(c.x,d.x) < Math.min(a.x,b.x) ||
      Math.max(a.y,b.y) < Math.min(c.y,d.y) || Math.max(c.y,d.y) < Math.min(a.y,b.y)) return false;
  return turn(a,b,c) * turn(a,b,d) <= 0 && turn(c,d,a) * turn(c,d,b) <= 0;
}

function isSimple(points: Point[]) {
  if (new Set(points.map(p => p.x + ',' + p.y)).size !== points.length) return false;
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    area += a.x*b.y - b.x*a.y;
    for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length-1) continue;
      if (overlaps(a,b,points[j],points[(j+1) % points.length])) return false;
    }
  }
  return Math.abs(area) > 0;
}

export const mapPolygon = z.array(point).min(3).max(32).refine(isSimple, 'Use a polygon without crossing edges.');

export function fitsMap(points: Point[], width: number, height: number) {
  return points.every(point => point.x <= width && point.y <= height);
}
