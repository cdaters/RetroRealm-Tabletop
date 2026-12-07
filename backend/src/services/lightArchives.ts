import { randomUUID } from 'crypto';
import { z } from 'zod';
import type { LightClockSnapshot, ManagedLight } from '../types/walls';
import { clockRemaining, lightsForMap, managedLights, type MapLightData } from '../utils/mapLights';
import { MAX_BURN_MS } from '../validators/managedLights';
import { lightWithinMap } from '../validators/maps';
import { LightSourceSchema } from '../validators/walls';

const budget = z.number().int().min(0).max(MAX_BURN_MS);
const rounds = z.int().min(0).max(10);
export const archivedLightSourceSchema = z.object({
  light: LightSourceSchema,
  name: z.string().trim().min(1).max(80),
  tokenId: z.uuid().nullable(),
  plane: z.enum(['token', 'spirit']),
  fuel: z.object({
    durationMs: budget.min(1000),
    remainingMs: budget,
    durationRounds: z.literal(10).optional(),
    remainingRounds: rounds.optional(),
    reusable: z.boolean(),
    clock: z.object({ id: z.uuid(), remainingMs: budget, shared: z.boolean(), remainingRounds: rounds.optional(), roundPaused: z.boolean().optional() }).optional(),
  }).optional(),
});

function validFuelUnits(fuel: z.infer<typeof archivedLightSourceSchema>['fuel'], roundSource: boolean, allowRounds: boolean) {
  if (!fuel) return !roundSource;
  if (roundSource !== allowRounds) return false;
  const clock = fuel.clock;
  if (roundSource) {
    return fuel.durationRounds === 10 && fuel.remainingRounds !== undefined && fuel.remainingMs === 0 &&
      (!clock || (clock.remainingMs === 0 && clock.remainingRounds !== undefined && clock.roundPaused !== undefined));
  }
  return fuel.durationRounds === undefined && fuel.remainingRounds === undefined &&
    clock?.remainingRounds === undefined && clock?.roundPaused === undefined;
}

export type ImportedLightClocks = Map<string, { id: string; remainingMs: number; shared: boolean; remainingRounds?: number; roundPaused?: boolean }>;

export function exportManagedLights(
  map: MapLightData,
  clocks: ReadonlyMap<string, LightClockSnapshot>,
  includeTokens: boolean,
  now: number
) {
  const sources = [], roundSources = [];
  for (const source of managedLights(lightsForMap(map, clocks, true, false, now))) {
    if (source.management.inventoryItem) continue;
    const { id, x, y, brightRadius, dimRadius, color, enabled } = source;
    const { name, tokenId, plane, fuel } = source.management;
    if (tokenId && !includeTokens) continue;
    const clock = source.clock;
    const roundBased = fuel?.durationRounds !== undefined;
    const archived = {
      light: { id, x, y, brightRadius, dimRadius, color, enabled }, name, tokenId, plane,
      ...(fuel && { fuel: {
        durationMs: fuel.durationMs, reusable: fuel.reusable,
        remainingMs: roundBased || fuel.clockId ? 0 : fuel.remainingMs,
        ...(roundBased && { durationRounds: fuel.durationRounds, remainingRounds: fuel.clockId ? 0 : fuel.remainingRounds }),
        ...(clock && { clock: { id: clock.id, shared: clock.shared,
          remainingMs: roundBased ? 0 : clockRemaining(clock, now),
          ...(roundBased && { remainingRounds: clock.remainingRounds, roundPaused: clock.roundPaused }),
        } }),
      } }),
    };
    if (roundBased) roundSources.push(archived);
    else sources.push(archived);
  }
  // Older readers keep their real-time sources. Round budgets live in a
  // separate optional list so those readers cannot mistake rounds for ms.
  return sources.length || roundSources.length ? { version: 1, sources, ...(roundSources.length > 0 && { roundSources }) } : undefined;
}

export function importManagedLights(
  raw: unknown,
  map: Pick<MapLightData, 'width' | 'height' | 'gridSize'>,
  tokenIds: ReadonlyMap<string, string>,
  clocks: ImportedLightClocks,
  available: number,
  report: (warning: string) => void,
  allowRounds = false
): ManagedLight[] {
  if (raw == null) return [];
  const parsed = z.object({ version: z.literal(1), sources: z.array(z.unknown()), roundSources: z.array(z.unknown()).optional() }).safeParse(raw);
  if (!parsed.success) {
    report('left out managed lights because their archive format is unknown.');
    return [];
  }
  const sources: ManagedLight[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  const total = parsed.data.sources.length + (parsed.data.roundSources?.length ?? 0);
  const entries = [
    ...parsed.data.sources.slice(0, available).map(value => ({ value, roundBased: false })),
    ...(parsed.data.roundSources ?? []).slice(0, Math.max(0, available - parsed.data.sources.length)).map(value => ({ value, roundBased: true })),
  ];
  for (const { value, roundBased } of entries) {
    const checked = archivedLightSourceSchema.safeParse(value);
    if (!checked.success) {
      skipped++;
      continue;
    }
    const { light, name, tokenId, plane, fuel } = checked.data;
    if (!validFuelUnits(fuel, roundBased, allowRounds)) {
      skipped++;
      continue;
    }
    const holder = tokenId ? tokenIds.get(tokenId) : null;
    if (seen.has(light.id) || (tokenId && !holder) || !lightWithinMap(light, map) ||
        (fuel && Math.max(fuel.remainingMs, fuel.clock?.remainingMs ?? 0) > fuel.durationMs)) {
      skipped++;
      continue;
    }
    let clockId: string | null = null;
    if (fuel?.clock) {
      const { id, remainingMs, shared, remainingRounds, roundPaused } = fuel.clock;
      const existing = clocks.get(id);
      if (existing && (!shared || !existing.shared || existing.remainingMs !== remainingMs || existing.remainingRounds !== remainingRounds || existing.roundPaused !== roundPaused)) {
        skipped++;
        continue;
      }
      const clock = existing ?? { id: randomUUID(), shared, remainingMs, ...(roundBased && { remainingRounds, roundPaused }) };
      clocks.set(id, clock);
      clockId = clock.id;
    }
    seen.add(light.id);
    sources.push({
      ...light,
      id: randomUUID(),
      management: {
        name, tokenId: holder ?? null, plane, revision: 0,
        ...(fuel ? { fuel: { durationMs: fuel.durationMs, reusable: fuel.reusable, remainingMs: clockId ? 0 : fuel.remainingMs, clockId,
          ...(roundBased && { durationRounds: fuel.durationRounds, remainingRounds: clockId ? 0 : fuel.remainingRounds }) } } : {}),
      },
    });
  }
  skipped += Math.max(0, total - available);
  if (skipped > 0) report(`left out ${skipped} managed light source(s) with missing holders, invalid data or over the map limit.`);
  return sources;
}
