import { describe, it, expect } from 'vitest';
import { dice, prepare, permitted, randomEntry, randomStartingSpells, type Inputs } from './generation';
import type { BuilderEntry } from '@/types/shadowdark-builder';
import type { ShadowdarkContentSnapshot as Snap } from '@/types/game-systems/shadowdark';

const row = (definition: Snap['definition'], guidance?: BuilderEntry['guidance']) => ({
  entry: {
    id: definition.id,
    name: definition.name,
    category: definition.category,
    revision: definition.revision,
    packId: 'studio',
    packVersion: 1,
    source: 'Studio',
    guidance,
  },
  snap: {
    schemaVersion: 1 as const,
    packId: 'studio',
    packVersion: 1,
    source: 'Studio',
    attribution: 'Original workshop',
    definition,
  },
});
const fixtures = [
  row(
    {
      id: 'studio:ancestry:walker',
      name: 'Walker',
      revision: 1,
      category: 'ancestry',
      startingHpBonus: 2,
      hitDieAdvantage: true,
    },
    { randomRange: [1, 2], startingLanguages: ['Valley'] },
  ),
  row(
    {
      id: 'studio:class:guide',
      name: 'Guide',
      revision: 1,
      category: 'class',
      hitDie: 'd6',
      talents: [{ roll: '2-12', effect: 'Learn a route' }],
    },
    { permittedWeapons: ['Hook'] },
  ),
  row({ id: 'studio:background:guide', name: 'Mapper', revision: 1, category: 'background' }),
  row({ id: 'studio:alignment:kind', name: 'Kind', revision: 1, category: 'alignment' }),
  row(
    {
      id: 'studio:equipment:hook',
      name: 'Hook',
      revision: 1,
      category: 'equipment',
      slots: 1,
      capability: 'weapon',
      weapon: { modes: 'melee', damage: '1d4' },
    },
    { zeroRoll: 1, priceCp: 150 },
  ),
  row(
    { id: 'studio:equipment:wick', name: 'Wick', revision: 1, category: 'equipment', slots: 1 },
    { zeroRoll: 4, zeroQuantity: 5, kitQuantity: 2, priceCp: 50 },
  ),
];
const entries: BuilderEntry[] = fixtures.map((f) => ({
  ...f.entry,
  capability: f.snap.definition.category === 'equipment' ? f.snap.definition.capability : undefined,
}));
const resolve = async (e: BuilderEntry) => fixtures.find((f) => f.entry.id === e.id)!.snap;
const input: Inputs = {
  level: 1,
  method: 'guided',
  name: 'Walker',
  stats: Array(6).fill('3 4 5'),
  hp: '2 5',
  wealth: '3 4',
  count: '2',
  gearDice: '1 4',
  selected: entries.slice(0, 4).map((e) => e.id),
  purchases: [entries[4].id],
  manual: false,
  diceSource: 'physical',
  talents: [{ dice: '2 3', choice: '' }],
};
describe('starting sheets', () => {
  it('records physical dice, both hit dice, talents, purchases and remaining change', async () => {
    const sheet = await prepare(input, entries, resolve, () => 'first');
    expect(sheet.hp).toEqual({ current: 8, maximum: 8 });
    expect(sheet.hpRecords?.[0].rolls).toEqual([2, 5]);
    expect(sheet.coins).toEqual({ gp: 33, sp: 5, cp: 0 });
    expect(sheet.generation?.stats[0]).toEqual([3, 4, 5]);
    expect(sheet.talents?.[0].talentRoll?.dice).toEqual([2, 3]);
    expect(sheet.inventory?.[0].itemId).toBe('first');
    expect(sheet.inventoryChoices?.[0].itemId).toBe('first');
  });
  it('at zero omits class and wealth, records the d4 and makes independent item rows', async () => {
    const start = { ...input, level: 0 as const, stats: Array(6).fill('1 2 3') };
    const one = await prepare(start, entries, resolve, () => 'one'),
      two = await prepare(start, entries, resolve, () => 'two');
    expect(one.hp?.maximum).toBe(3);
    expect(one.characterClass).toBeUndefined();
    expect(one.talents).toEqual([]);
    expect(one.inventory?.map((i) => i.quantity)).toEqual([1, 5]);
    expect(one.generation?.gearDice).toEqual([1, 4]);
    expect(two.inventory?.[0].itemId).toBe('two');
  });
  it('uses the random kit and fixed money independently of purchases', async () => {
    const sheet = await prepare({ ...input, method: 'random', weapon: entries[4].id }, entries, resolve);
    expect(sheet.coins?.gp).toBe(5);
    expect(sheet.inventory?.map((i) => i.quantity)).toEqual([2, 1]);
    expect(sheet.generation?.wealthDice).toEqual([]);
  });
  it('rejects invalid dice, stale prices and purchases beyond available wealth', async () => {
    expect(() => dice('1 2 7', 3, 6, 'stat')).toThrow();
    await expect(
      prepare(input, entries, async (e) => ({ ...(await resolve(e)), packVersion: 2 })),
    ).rejects.toThrow('source changed');
    await expect(
      prepare({ ...input, wealth: '1 1', purchases: Array(8).fill(entries[4].id) }, entries, resolve),
    ).rejects.toThrow('exceed');
  });
  it('uses published random ranges, recognizes closed equipment lists, leaves unlisted spells manual', () => {
    expect(randomEntry(entries, 'ancestry', () => [2])).toBe(entries[0].id);
    expect(randomEntry(entries, 'alignment', () => [2])).toBeUndefined();
    expect(permitted(entries[4], { ...entries[1], guidance: { permittedWeapons: [] } })).toBe(false);
    expect(randomStartingSpells(entries, entries[1], () => [1])).toEqual([]);
  });
});
