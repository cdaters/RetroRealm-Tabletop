import { randomUUID } from 'crypto';
import { z } from 'zod';
import type { LightClockSnapshot, ManagedLight } from '../types/walls';
import { clockRemaining, lightsForMap, managedLights, type MapLightData } from '../utils/mapLights';
import { MAX_BURN_MS } from '../validators/managedLights';
import { lightWithinMap } from '../validators/maps';
import { LightSourceSchema } from '../validators/walls';

const budget = z.number().int().min(0).max(MAX_BURN_MS);
const ArchiveSource = z.object({
  light: LightSourceSchema,
  name: z.string().trim().min(1).max(80),
  tokenId: z.uuid().nullable(),
  plane: z.enum(['token', 'spirit']),
  fuel: z.object({
    durationMs: budget.min(1000),
    remainingMs: budget,
    reusable: z.boolean(),
    clock: z.object({ id: z.uuid(), remainingMs: budget, shared: z.boolean() }).optional(),
  }).optional(),
});

export type ImportedLightClocks = Map<string, { id: string; remainingMs: number; shared: boolean }>;

export function exportManagedLights(
  map: MapLightData,
  clocks: ReadonlyMap<string, LightClockSnapshot>,
  includeTokens: boolean,
  now: number
) {
  const sources = managedLights(lightsForMap(map, clocks, true, false, now)).flatMap((source) => {
    if (source.management.inventoryItem) return [];
    const { id, x, y, brightRadius, dimRadius, color, enabled } = source;
    const { name, tokenId, plane, fuel } = source.management;
    if (tokenId && !includeTokens) return [];
    const clock = source.clock;
    return [{
      light: { id, x, y, brightRadius, dimRadius, color, enabled },
      name, tokenId, plane,
      ...(fuel ? { fuel: {
        durationMs: fuel.durationMs,
        reusable: fuel.reusable,
        remainingMs: fuel.clockId ? 0 : fuel.remainingMs,
        ...(clock ? { clock: { id: clock.id, shared: clock.shared, remainingMs: clockRemaining(clock, now) } } : {}),
      } } : {}),
    }];
  });
  return sources.length > 0 ? { version: 1, sources } : undefined;
}

export function importManagedLights(
  raw: unknown,
  map: Pick<MapLightData, 'width' | 'height' | 'gridSize'>,
  tokenIds: ReadonlyMap<string, string>,
  clocks: ImportedLightClocks,
  available: number,
  report: (warning: string) => void
): ManagedLight[] {
  if (raw == null) return [];
  const parsed = z.object({ version: z.literal(1), sources: z.array(z.unknown()) }).safeParse(raw);
  if (!parsed.success) {
    report('left out managed lights because their archive format is unknown.');
    return [];
  }
  const sources: ManagedLight[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const value of parsed.data.sources.slice(0, available)) {
    const checked = ArchiveSource.safeParse(value);
    if (!checked.success) {
      skipped++;
      continue;
    }
    const { light, name, tokenId, plane, fuel } = checked.data;
    const holder = tokenId ? tokenIds.get(tokenId) : null;
    if (seen.has(light.id) || (tokenId && !holder) || !lightWithinMap(light, map) ||
        (fuel && Math.max(fuel.remainingMs, fuel.clock?.remainingMs ?? 0) > fuel.durationMs)) {
      skipped++;
      continue;
    }
    let clockId: string | null = null;
    if (fuel?.clock) {
      const { id, remainingMs, shared } = fuel.clock;
      const existing = clocks.get(id);
      if (existing && (!shared || !existing.shared || existing.remainingMs !== remainingMs)) {
        skipped++;
        continue;
      }
      const clock = existing ?? { id: randomUUID(), shared, remainingMs };
      clocks.set(id, clock);
      clockId = clock.id;
    }
    seen.add(light.id);
    sources.push({
      ...light,
      id: randomUUID(),
      management: {
        name, tokenId: holder ?? null, plane, revision: 0,
        ...(fuel ? { fuel: { durationMs: fuel.durationMs, reusable: fuel.reusable, remainingMs: clockId ? 0 : fuel.remainingMs, clockId } } : {}),
      },
    });
  }
  skipped += Math.max(0, parsed.data.sources.length - available);
  if (skipped > 0) report(`left out ${skipped} managed light source(s) with missing holders, invalid data or over the map limit.`);
  return sources;
}
