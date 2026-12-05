import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { createContentRegistry } from './contentRegistry';
import { definitionId, type ContentSnapshot } from './contentSchema';
import type { ShadowdarkCharacterData } from '../../validators/game-systems/shadowdark.schema';

const choice = z.strictObject({ itemId: z.uuid(), id: definitionId, revision: z.number().int().min(1).max(999_999) });
const choices = z.array(choice).max(500);

function inventory(sheet: unknown): NonNullable<ShadowdarkCharacterData['inventory']> {
  const rows = (sheet as Partial<ShadowdarkCharacterData> | undefined)?.inventory;
  return Array.isArray(rows) ? rows : [];
}

export const hasInventoryIds = (sheet: unknown) => inventory(sheet).some(row => typeof row?.itemId === 'string');

export function equipmentSnapshots(sheet: unknown): ContentSnapshot[] {
  return inventory(sheet).flatMap(row => row?.equipment?.definition ? [row.equipment] : []);
}

/** Embedded snapshots make two rows with different recorded revisions portable.
 * They are display data. A new browser choice must equal the authorized source. */
export function inventoryChoiceError(registry: ReturnType<typeof createContentRegistry>, profile: string, sheet: unknown, raw: unknown) {
  const parsed = choices.safeParse(raw);
  if (!parsed.success || new Set(parsed.data.map(c => c.itemId)).size !== parsed.data.length) return 'Invalid equipment selection.';
  const rows = new Map(inventory(sheet).map(row => [row.itemId, row]));
  for (const command of parsed.data) {
    const current = registry.browserChoice(profile, command.id, command.revision);
    if (current?.definition.category !== 'equipment' || !isDeepStrictEqual(current, rows.get(command.itemId)?.equipment)) {
      return 'Equipment source changed or is unavailable. Review the item again.';
    }
  }
  return undefined;
}
