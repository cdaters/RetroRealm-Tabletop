import type { WallSegment } from '../types/walls';
import { tokenCentre, type CentredToken } from './tokenCentre';

type Point = { x: number; y: number };
type MovementMap = { gridSize: number; height: number; wallSegments: unknown };
export const MOVEMENT_REFUSED = 'That movement is blocked.';
export const REACH_REFUSED = 'You cannot operate that door from here.';

function barriers(map: MovementMap): WallSegment[] {
  return Array.isArray(map.wallSegments) ? map.wallSegments.filter((w) => w.type !== 'door-open') : [];
}

// The swept rectangle is the convex hull of the initial and final footprints.
// The separating axes are the rectangle normals, the path normal and the wall
// normal. Resting against a wall or sliding tangentially alongside it is legal.
function hits(a: Point, b: Point, halfWidth: number, halfHeight: number, wall: WallSegment) {
  const axes = [
    [1, 0],
    [0, 1],
    [a.y - b.y, b.x - a.x],
    [wall.y1 - wall.y2, wall.x2 - wall.x1],
  ];
  for (const [nx, ny] of axes) {
    if (nx === 0 && ny === 0) continue;
    const d0 = nx * a.x + ny * a.y,
      d1 = nx * b.x + ny * b.y;
    const radius = Math.abs(nx) * halfWidth + Math.abs(ny) * halfHeight;
    const w0 = nx * wall.x1 + ny * wall.y1,
      w1 = nx * wall.x2 + ny * wall.y2;
    const tolerance = 1e-8 * Math.hypot(nx, ny);
    if (
      Math.max(d0, d1) + radius <= Math.min(w0, w1) + tolerance ||
      Math.min(d0, d1) - radius >= Math.max(w0, w1) - tolerance
    )
      return false;
  }
  return true;
}

/** Open doors transmit sound. One or more intersecting barriers apply a single attenuation. */
export function soundCrossesBarrier(a: Point, b: Point, walls: WallSegment[]) {
  return walls.some(wall => wall.type !== 'door-open' && hits(a, b, 0.00001, 0.00001, wall));
}

/** Placing a new token has no path, but its resting footprint must fit. */
export function footprintFitsWalls(map: MovementMap, token: CentredToken): boolean {
  const center = tokenCentre(token, map.gridSize, map.height);
  const hw = (token.size?.width ?? 1) * map.gridSize / 2;
  const hh = (token.size?.height ?? 1) * map.gridSize / 2;
  return !barriers(map).some(wall => hits(center, center, hw, hh, wall));
}

export function canTravel(map: MovementMap, token: CentredToken, position: Point): boolean {
  if (![position.x, position.y].every(Number.isFinite)) return false;
  if (position.x === token.position.x && position.y === token.position.y) return true;
  const start = tokenCentre(token, map.gridSize, map.height);
  const end = tokenCentre({ ...token, position }, map.gridSize, map.height);
  const hw = ((token.size?.width ?? 1) * map.gridSize) / 2;
  const hh = ((token.size?.height ?? 1) * map.gridSize) / 2;
  return !barriers(map).some((w) => hits(start, end, hw, hh, w));
}

// Reach is measured to the actual door segment from the edge of the token.
// Test the nearest points on the two shapes, then the door's midpoint, so an
// intervening wall cannot be operated through merely because it is nearby.
export function canReachDoor(
  map: MovementMap & { feetPerSquare: number },
  token: CentredToken,
  door: WallSegment,
  feet: number,
) {
  const center = tokenCentre(token, map.gridSize, map.height);
  const hw = ((token.size?.width ?? 1) * map.gridSize) / 2,
    hh = ((token.size?.height ?? 1) * map.gridSize) / 2;
  const dx = door.x2 - door.x1,
    dy = door.y2 - door.y1,
    len2 = dx * dx + dy * dy;
  const samples = [0, 0.5, 1];
  for (const x of [center.x - hw, center.x, center.x + hw])
    for (const y of [center.y - hh, center.y, center.y + hh])
      samples.push(len2 ? Math.max(0, Math.min(1, ((x - door.x1) * dx + (y - door.y1) * dy) / len2)) : 0);
  const others = barriers(map).filter((w) => w.id !== door.id);
  return samples.some((t) => {
    const point = { x: door.x1 + t * dx, y: door.y1 + t * dy };
    const gap = Math.hypot(
      Math.max(0, Math.abs(point.x - center.x) - hw),
      Math.max(0, Math.abs(point.y - center.y) - hh),
    );
    if (gap * map.feetPerSquare > feet * map.gridSize + 1e-7) return false;
    // A thin sweep also catches a line running through a blocking wall endpoint.
    return !others.some((w) => hits(center, point, 0.00001, 0.00001, w));
  });
}

// A drop is committed under the map lock. Every submitted leg starts at the
// last verified position, including after another client moves the same token.
export function canTravelPath(
  map: MovementMap & { width: number },
  token: CentredToken,
  end: Point,
  path: unknown,
) {
  if (path === undefined) return canTravel(map, token, end);
  if (!Array.isArray(path) || path.length > 64) return false;
  let start = token.position;
  for (const point of [...path, end]) {
    if (
      !point ||
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      point.x < 0 ||
      point.y < 0 ||
      point.x + (token.size?.width ?? 1) > map.width ||
      point.y + (token.size?.height ?? 1) > map.height ||
      !canTravel(map, { ...token, position: start }, point)
    )
      return false;
    start = point;
  }
  return true;
}
