import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { shadowdarkInventoryItemSchema } from '../validators/game-systems/shadowdark.schema';
import { managedLights, type MapLightData } from '../utils/mapLights';
import { toJson } from '../utils/prisma-json';
import type { LightClockSnapshot, ManagedLight } from '../types/walls';
import { archivedLightSourceSchema, exportManagedLights, importManagedLights, type ImportedLightClocks } from './lightArchives';

type Stored = { mapId: string; sourceId: string; itemId: string; item: Prisma.JsonValue; kind: string };
export type PhysicalLightIds = { sources: Set<string>; items: Set<string> };
export type GroundBinding = Omit<Prisma.GearLightItemCreateManyInput, 'mapId'>;
const entry = z.object({
  item: shadowdarkInventoryItemSchema,
  kind: z.enum(['lantern', 'torch']),
  source: archivedLightSourceSchema,
});

function physicalLight(raw: unknown) {
  const result = entry.safeParse(raw);
  if (!result.success) return;
  const { item, kind, source } = result.data;
  if (source.tokenId !== null || !source.fuel || source.fuel.durationMs !== 3600000) return;
  const def = item.equipment?.definition;
  if (item.quantity !== 1 || !item.itemId || def?.category !== 'equipment' || def.capability !== 'light-source' ||
      def.lightKind !== kind || source.fuel.reusable !== (kind === 'lantern')) return;
  return { item, source, kind, itemId: item.itemId };
}

export function exportDroppedLights(map: MapLightData & { id: string }, rows: ReadonlyMap<string, Stored>,
  clocks: ReadonlyMap<string, LightClockSnapshot>, now: number) {
  const entries = [];
  for (const light of managedLights(map.lights)) {
    if (!light.management.inventoryItem || light.management.tokenId !== null) continue;
    const row = rows.get(light.id);
    if (!row || row.mapId !== map.id) continue;
    const snapshot = exportManagedLights({ ...map, tokens: [], lights: [{ ...light, management: { ...light.management, inventoryItem: undefined } }] }, clocks, false, now);
    const source = snapshot?.roundSources?.[0] ?? snapshot?.sources[0];
    const raw = { source, item: row.item, kind: row.kind };
    const checked = physicalLight(raw);
    if (!checked || checked.itemId !== row.itemId) throw new Error('A dropped light has an inconsistent physical inventory record.');
    entries.push({ source: checked.source, item: checked.item, kind: checked.kind });
  }
  return entries.length ? { version: 1, items: entries } : undefined;
}

export function importDroppedLights(raw: unknown, map: Pick<MapLightData, 'width' | 'height' | 'gridSize'>,
  clocks: ImportedLightClocks, ids: PhysicalLightIds, available: number, rounds: boolean, warn: (message: string) => void) {
  const lights: ManagedLight[] = [], bindings: GroundBinding[] = [];
  if (raw == null) return { lights, bindings };
  const file = z.object({ version: z.literal(1), items: z.array(z.unknown()) }).safeParse(raw);
  if (!file.success) { warn('left out an unreadable dropped-light inventory.'); return { lights, bindings }; }
  let skipped = 0;
  for (const value of file.data.items.slice(0, available)) {
    const row = physicalLight(value);
    if (!row || ids.items.has(row.itemId) || ids.sources.has(row.source.light.id)) { skipped++; continue; }
    const archive = row.source.fuel?.durationRounds ? { version: 1, sources: [], roundSources: [row.source] } : { version: 1, sources: [row.source] };
    const [light] = importManagedLights(archive, map, new Map(), clocks, 1, warn, rounds);
    if (!light) continue;
    ids.items.add(row.itemId); ids.sources.add(row.source.light.id);
    const itemId = randomUUID();
    light.management.inventoryItem = true;
    lights.push(light);
    bindings.push({ sourceId: light.id, itemId, item: toJson({ ...row.item, itemId }), kind: row.kind, characterId: null });
  }
  skipped += Math.max(0, file.data.items.length - available);
  if (skipped) warn('left out '+skipped+' invalid, duplicate or excess dropped equipment light(s).');
  return { lights, bindings };
}
