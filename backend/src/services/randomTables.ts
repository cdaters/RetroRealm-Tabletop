import { z } from 'zod';
import { rollDice } from '../utils/dice-parser';

const MAX_DEPTH = 8;
const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const integer = z.number().int().min(-10000).max(10000);
const result = z.object({
  text: z.string().trim().min(1).max(1000),
  next: id.optional(),
});
const range = result.extend({ from: integer, to: integer }).strict();
const weighted = result.extend({ weight: z.number().int().min(1).max(1000) }).strict();
const table = z.object({ id, name: z.string().trim().min(1).max(100), description: z.string().trim().max(500).optional() });
const document = z.object({
  version: z.literal(1),
  tables: z.array(z.discriminatedUnion('kind', [
    table.extend({ kind: z.literal('range'), dice: z.string().max(24), entries: z.array(range).min(1).max(100) }).strict(),
    table.extend({ kind: z.literal('weighted'), entries: z.array(weighted).min(1).max(100) }).strict(),
  ])).max(50),
}).strict();

export const tableRoll = z.object({
  revision: z.number().int().min(0).max(2147483646),
  tableId: id,
  faces: z.array(z.array(z.number().int().min(1).max(1000)).min(1).max(20)).max(MAX_DEPTH).optional(),
}).strict();

export type RandomTableDocument = z.infer<typeof document>;
type Table = RandomTableDocument['tables'][number];
type Dice = { count: number; sides: number; offset: number };

export class TableError extends Error {}

function rollSpec(table: Table): Dice {
  if (table.kind === 'weighted') {
    const sides = table.entries.reduce((total, entry) => total + entry.weight, 0);
    if (sides > 1000) throw new TableError('A weighted table may have at most 1000 total weight.');
    return { count: 1, sides, offset: 0 };
  }
  const parts = /^(\d{1,2})?d([1-9]\d{0,3})([+-]\d{1,4})?$/i.exec(table.dice.trim());
  if (!parts) throw new TableError('Use a dice sum such as d20 or 2d6+1.');
  const [count, sides, offset] = [Number(parts[1] ?? '1'), Number(parts[2]), Number(parts[3] ?? '0')];
  if (count < 1 || count > 20 || sides < 2 || sides > 1000) throw new TableError('Use up to 20 dice with 2 to 1000 sides.');
  return { count, sides, offset };
}

export function validateRandomTables(value: unknown): RandomTableDocument {
  const parsed = document.safeParse(value);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    throw new TableError(`Invalid table file at ${issue.path.join('.') || 'library'}: ${issue.message}`);
  }
  const library = parsed.data;
  if (JSON.stringify(library).length > 256_000) throw new TableError('Keep the table file under 256 KB.');
  const byId = new Map<string, Table>();
  for (const table of library.tables) {
    if (byId.has(table.id)) throw new TableError(`Duplicate table ID: ${table.id}`);
    byId.set(table.id, table);
    const { count, sides, offset } = rollSpec(table);
    if (table.kind === 'weighted') {
      const outcomes = new Set(table.entries.map(entry => JSON.stringify([entry.text, entry.next])));
      if (outcomes.size !== table.entries.length) throw new TableError(`Combine identical results into one weight in ${table.name}.`);
    } else {
      let next = count + offset;
      for (const entry of [...table.entries].sort((a, b) => a.from - b.from)) {
        if (entry.from !== next || entry.to < entry.from) throw new TableError(`Check gaps and overlaps in ${table.name} at ${next}.`);
        next = entry.to + 1;
      }
      if (next !== count * sides + offset + 1) throw new TableError(`${table.name} must cover every possible dice total exactly once.`);
    }
  }
  const visiting = new Set<string>();
  const depths = new Map<string, number>();
  function depth(tableId: string, remaining: number): number {
    if (visiting.has(tableId)) throw new TableError('Tables may not roll in a circle.');
    if (remaining === 0) throw new TableError(`Tables can nest up to ${MAX_DEPTH} rolls.`);
    const existing = depths.get(tableId);
    if (existing !== undefined) {
      if (existing > remaining) throw new TableError(`Tables can nest up to ${MAX_DEPTH} rolls.`);
      return existing;
    }
    const table = byId.get(tableId);
    if (!table) throw new TableError(`Missing nested table: ${tableId}`);
    visiting.add(tableId);
    let longest = 1;
    for (const entry of table.entries) {
      if (entry.next) longest = Math.max(longest, 1 + depth(entry.next, remaining - 1));
    }
    visiting.delete(tableId);
    depths.set(tableId, longest);
    return longest;
  }
  for (const table of library.tables) depth(table.id, MAX_DEPTH);
  return library;
}

function digitalFaces(count: number, sides: number): number[] {
  if (sides === 1) return [1];
  return rollDice(`${count}d${sides}`).rolls.flatMap(roll => roll.results ?? []);
}

// Each step takes its own dice faces so physical inputs remain auditable.
export function resolveRandomTable(library: RandomTableDocument, start: string, manual?: number[][], digital = digitalFaces) {
  const byId = new Map(library.tables.map(table => [table.id, table]));
  const steps: { name: string; faces: number[]; total: number; text: string }[] = [];
  let next: string | undefined = start;
  while (next) {
    const table = byId.get(next);
    if (!table || steps.length === MAX_DEPTH) throw new TableError('This table cannot be rolled.');
    const { count, sides, offset } = rollSpec(table);
    const faces = manual ? manual[steps.length] : digital(count, sides);
    if (!faces) return { steps, pending: { name: table.name, count, sides } };
    if (faces.length !== count || faces.some(face => !Number.isInteger(face) || face < 1 || face > sides)) {
      throw new TableError(`Enter ${count} dice from 1 to ${sides} for ${table.name}.`);
    }
    const total = faces.reduce((sum, face) => sum + face, offset);
    let cumulative = 0;
    const entry = table.kind === 'range'
      ? table.entries.find(entry => total >= entry.from && total <= entry.to)
      : table.entries.find(entry => total <= (cumulative += entry.weight));
    if (!entry) throw new TableError('No entry matches this total.');
    steps.push({ name: table.name, faces, total, text: entry.text });
    next = entry.next;
  }
  if (manual && manual.length !== steps.length) throw new TableError('There are unused physical dice entries.');
  return { steps, pending: null };
}
