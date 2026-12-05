import { canTravel, canTravelPath, canReachDoor } from '../movement';
import type { WallSegment } from '../../types/walls';

const wall: WallSegment = { id: 'divider', x1: 40, y1: 0, x2: 40, y2: 70, type: 'wall' };
const room = { width: 10, height: 10, gridSize: 10, feetPerSquare: 5, wallSegments: [wall] };
const hero = { position: { x: 2, y: 5 }, size: { width: 1, height: 1 } };
it('checks the whole sweep, allows touching and sliding, and permits an open door', () => {
  expect(canTravel(room, hero, { x: 6, y: 5 })).toBe(false);
  expect(canTravel(room, hero, { x: 3, y: 5 })).toBe(true);
  expect(canTravel(room, { ...hero, position: { x: 3, y: 5 } }, { x: 3, y: 2 })).toBe(true);
  expect(canTravel(room, { ...hero, size: { width: 2, height: 1 } }, { x: 3, y: 5 })).toBe(false);
  for (const type of ['wall', 'door-locked', 'door-closed', 'window', 'door-open'] as const)
    expect(canTravel({ ...room, wallSegments: [{ ...wall, type }] }, hero, { x: 7, y: 4 })).toBe(
      type === 'door-open',
    );
});
it('checks every bend and refuses malformed, off-map and overlong paths', () => {
  expect(
    canTravelPath(room, hero, { x: 7, y: 5 }, [
      { x: 2, y: 1 },
      { x: 7, y: 1 },
    ]),
  ).toBe(true);
  for (const path of [[{ x: 7, y: 5 }], [{ x: -1, y: 1 }], [{}], Array(65).fill(hero.position)])
    expect(canTravelPath(room, hero, { x: 2, y: 2 }, path)).toBe(false);
});
it('measures door reach from the footprint in map feet and checks intervening geometry', () => {
  expect(canReachDoor(room, hero, wall, 5)).toBe(true);
  expect(canReachDoor(room, hero, wall, 4)).toBe(false);
  expect(canReachDoor({ ...room, feetPerSquare: 10 }, hero, wall, 5)).toBe(false);
  const obstruction = { ...wall, id: 'barrier', x1: 34, x2: 34 };
  expect(canReachDoor({ ...room, wallSegments: [wall, obstruction] }, hero, wall, 5)).toBe(false);
});
