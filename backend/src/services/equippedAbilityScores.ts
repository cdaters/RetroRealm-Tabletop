import type { Prisma } from '@prisma/client';
import { wornAbilitySchema } from '../game-systems/shadowdark/contentSchema';
import { readJsonObject } from '../utils/prisma-json';

export function equippedInventory(data: Record<string, unknown> | null) {
  const equipped = new Map<string, Record<string, unknown>>();
  const seen = new Set<string>();
  for (const value of Array.isArray(data?.inventory) ? data.inventory : []) {
    const row = readJsonObject(value);
    if (typeof row?.itemId !== 'string') continue;
    if (seen.has(row.itemId)) equipped.delete(row.itemId);
    else if (row.equipped === true && row.quantity === 1) equipped.set(row.itemId, row);
    seen.add(row.itemId);
  }
  return equipped;
}

export interface PhysicalAbilityAward {
  itemId: string;
  provenance: Prisma.JsonValue;
  identified: boolean;
}

export function wornScores(equipped: Map<string, Record<string, unknown>>, awards: PhysicalAbilityAward[]) {
  const scores: Partial<Record<'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha', number>> = {};
  for (const award of awards) {
    if (!equipped.has(award.itemId)) continue;
    const effect = wornAbilitySchema.safeParse(readJsonObject(award.provenance)?.wornAbility);
    if (effect.success && (!effect.data.afterIdentification || award.identified)) {
      scores[effect.data.stat] = effect.data.score;
    }
  }
  return scores;
}
