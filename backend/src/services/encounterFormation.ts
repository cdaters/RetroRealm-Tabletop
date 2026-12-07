import { z } from 'zod';
import { rollDice } from '../utils/dice-parser';
import { footprintFitsWalls } from '../utils/movement';
import type { CentredToken } from '../utils/tokenCentre';

export class EncounterError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

// Quantities describe whole creatures. Bound the possible roll before any dice
// are thrown so an ordinary result can never turn into an oversized batch.
function quantityRange(text: string) {
  if (/^[1-9]\d?$/.test(text)) return { max: Number(text), min: Number(text) };
  const match = /^(\d{0,2})d(4|6|8|10|12|20)([+-]\d{1,2})?$/i.exec(text);
  if (!match) return null;
  const dice = Number(match[1] || 1), sides = Number(match[2]), modifier = Number(match[3] || 0);
  return dice > 0 ? { min: dice + modifier, max: dice * sides + modifier } : null;
}
const quantity = z.string().trim().max(12).refine(text => {
  const range = quantityRange(text);
  return range && range.min >= 0 && range.max >= 1 && range.max <= 32;
}, 'Use a fixed count or dice with a possible result between 0 and 32.');

export const point = z.object({ x: z.number().int().min(-1000).max(1000), y: z.number().int().min(-1000).max(1000) }).strict();
export const members = z.array(z.object({
  kind: z.enum(['creature', 'template']), sourceId: z.string().uuid(),
  quantity, offset: point, name: z.string().trim().max(160), hidden: z.boolean(),
}).strict()).min(1).max(32);
export const recipe = z.object({
  name: z.string().trim().min(1).max(100), description: z.string().trim().max(6000), members,
}).strict();
export type Member = z.infer<typeof members>[number];

export function countMembers(m: Member, faces?: number[]) {
  try {
    const roll = rollDice(m.quantity, faces);
    return { count: roll.total, faces: roll.rolls.flatMap(term => term.results ?? []) };
  } catch {
    throw new EncounterError('Enter one valid physical face per die for each creature quantity.');
  }
}

type Footprint = CentredToken & { layer?: string };
type Board = { width: number; height: number; gridSize: number; wallSegments: unknown; wallsBlockMovement: boolean };

export function checkPosition(map: Board, token: CentredToken, occupied: Footprint[]) {
  const { x, y } = token.position;
  const { width, height } = token.size ?? { width: 1, height: 1 };
  if (x < 0 || y < 0 || x + width > map.width || y + height > map.height)
    throw new EncounterError('The formation extends beyond the map.');
  if (map.wallsBlockMovement && !footprintFitsWalls(map, token))
    throw new EncounterError('A creature would straddle a closed door or wall.');
  if (occupied.some(other => other.layer !== 'spirit' && x < other.position.x + (other.size?.width ?? 1)
    && x + width > other.position.x && y < other.position.y + (other.size?.height ?? 1)
    && y + height > other.position.y))
    throw new EncounterError('A creature would overlap another token. Adjust the anchor or formation.');
}
