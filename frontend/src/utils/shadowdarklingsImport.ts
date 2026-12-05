import { GameSystem, type CharacterData } from '@/types';
import type { ShadowdarkCharacterData } from '@/types/game-systems/shadowdark';

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const integer = (v: unknown, max = 999999) =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : undefined;
const text = (v: unknown) => (typeof v === 'string' && v.length <= 200 ? v : undefined);

// Shadowdarklings' legacy export has no version field. Recognize the observed
// structure; version our adapter independently of the external generator.
export function readShadowdarklings(input: unknown) {
  if (
    !record(input) ||
    !record(input.stats) ||
    !record(input.rolledStats) ||
    !Array.isArray(input.levels) ||
    !Array.isArray(input.gear) ||
    !('maxHitPoints' in input) ||
    !('creationMethod' in input)
  )
    return;
  const original = JSON.stringify(input);
  if (original.length > 65536)
    return { valid: false, error: 'The Shadowdarklings source exceeds the 64 KiB import limit.' };
  const name = text(input.name);
  if (!name?.trim()) return { valid: false, error: 'The Shadowdarklings export needs a character name.' };
  const stats: NonNullable<ShadowdarkCharacterData['stats']> = {};
  for (const stat of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) {
    const value = integer(input.stats[stat.toUpperCase()], 99);
    if (value) stats[stat] = value;
  }
  const data: ShadowdarkCharacterData = {
    characterName: name,
    stats,
    ancestry: text(input.ancestry),
    characterClass: text(input.class),
    alignment: text(input.alignment),
    background: text(input.background),
    deity: text(input.deity),
    title: text(input.title),
    languages: text(input.languages),
    level: integer(input.level, 10),
    xp: integer(input.XP),
    ac: integer(input.armorClass),
    hp: { maximum: integer(input.maxHitPoints) },
    coins: { gp: integer(input.gold), sp: integer(input.silver), cp: integer(input.copper) },
    inventory: input.gear.filter(record).flatMap((row) => {
      const item = text(row.name),
        quantity = integer(row.quantity);
      return item && quantity ? [{ name: item, quantity }] : [];
    }),
    externalImport: { adapter: 'shadowdarklings-v1', original },
  };
  return {
    valid: true,
    character: { name, gameSystem: GameSystem.SHADOWDARK, data: data as unknown as CharacterData },
    notice:
      'Shadowdarklings import. Check current HP, talents, spells, item slots and class resources before play. Original values and unmapped fields are retained in the source record. Imported items are manual until matched to an enabled source.',
  };
}
