import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GameSystem } from '../../../game-systems';
import { getBlankCharacterTemplate } from '..';
import { shadowdarkCharacterDataSchema as schema } from '../shadowdark.schema';
import { inventorySlots, shadowdarkLevelHp, shadowdarkTalentAllowance, shadowdarkTalentResult, shadowdarkWeaponRoll, shadowdarkArmorClass, shadowdarkCarryingAdjustment, shadowdarkGearCapacity, shadowdarkModifier, shadowdarkSpellDC, shadowdarkTitle, shadowdarkXpThreshold } from '../../../utils/rules/shadowdark';

describe('Shadowdark sheets', () => {
  it('has a blank preset and preserves all editable values', () => {
    expect(getBlankCharacterTemplate(GameSystem.SHADOWDARK)).toEqual({ characterName: 'New Character' });
    const sheet = {
      characterName: 'Mara',
      ancestry: 'Local ancestry', characterClass: 'Local class', background: 'Guide', alignment: 'Neutral',
      title: 'Wanderer', deity: 'None', level: 0, xp: 3, ac: 12, hp: { current: 1, maximum: 5 },
      stats: { str: 16, dex: 2, int: 13 }, gearCapacityBonus: 2, coins: { gp: 100, sp: 27 },
      inventory: [{ name: 'Satchel', slots: 0 }, { name: 'Rope', quantity: 2, slots: 2 }],
      talents: [{ name: 'Homebrew talent' }], abilities: [{ name: 'Homebrew ability', notes: 'Table rules.' }],
      castingStat: 'int', castingBonus: 1, spells: [{ name: 'Homebrew ward', tier: 2, lost: true }],
      notes: 'Table notes', themeColor: '#163355',
    };
    expect(schema.parse(sheet)).toEqual(sheet);
  });

  it.each([{ stats: { str: 0 } }, { hp: { current: -1 } }, { spells: [{ tier: 6 }] }, { inventory: [{ slots: 1.5 }] }])(
    'rejects invalid values: %j', (field) => {
      expect(schema.safeParse({ characterName: 'Mara', ...field }).success).toBe(false);
    },
  );

  it('combines split bundles, honors explicit totals and charges only for additional backpacks', () => {
    const stack = (quantity: number, rule: { unitsPerSlot?: number; slots: number; firstBackpackFree?: boolean }, id = 'workshop:equipment:beads') =>
      ({ quantity, equipment: { definition: { id, revision: 1, category: 'equipment', ...rule } } });
    const beads = (n: number) => stack(n, { slots: 1, unitsPerSlot: 10 });
    const bag = (n: number) => stack(n, { slots: 1, firstBackpackFree: true }, 'workshop:equipment:satchel');
    expect(inventorySlots([beads(8), beads(2), beads(1), { ...beads(30), slots: 0 }, beads(0)])).toEqual([1, 0, 1, 0, 0]);
    expect(inventorySlots([bag(0), bag(1), bag(2), stack(2, { slots: 2 }), { quantity: 3, slots: 0 }])).toEqual([0, 0, 2, 4, 0]);
    const row = { itemId: '82c16a73-df9a-4b33-bae3-053655862576', equipped: true };
    expect(schema.safeParse({ characterName: 'Pip', inventory: [row, row] }).success).toBe(false);
    expect(schema.safeParse({ characterName: 'Pip', inventory: [{ equipped: true }] }).success).toBe(false);
  });

  it('calculates armor and the positive Constitution allowance without counting a manual bonus twice', () => {
    const armor = (base: number, usesDexterity: boolean) => ({ equipped: true, equipment: { definition: {
      name: 'Workshop armor', category: 'equipment', capability: 'armor', armorClass: { base, usesDexterity },
    } } });
    const shield = { equipped: true, equipment: { definition: { name: 'Workshop shield', category: 'equipment', capability: 'shield', shieldBonus: 2 } } };
    expect(shadowdarkArmorClass(8, [armor(13, true), shield])?.value).toBe(14);
    expect(shadowdarkArmorClass(undefined, [armor(15, false)])?.value).toBe(15);
    expect(shadowdarkArmorClass(16, [{ ...armor(15, false), quantity: 0 }])?.value).toBe(13);
    expect(shadowdarkArmorClass(16, [shield, shield])).toBeUndefined();
    expect(shadowdarkArmorClass(undefined, [])).toBeUndefined();
    expect(shadowdarkArmorClass(16, [{ equipped: true }])).toBeUndefined();
    expect(shadowdarkArmorClass(16, [{ equipped: true, equipment: { definition: { name: 'Custom coat', category: 'equipment' } } }])).toBeUndefined();
    expect([undefined, 9, 11, 16].map(con => shadowdarkCarryingAdjustment('positive-con', con))).toEqual([undefined, 0, 0, 3]);
    expect(shadowdarkCarryingAdjustment(undefined, 16)).toBeUndefined();
  });

  it('uses the recorded title table and the printed advancement range', () => {
    const bands = [{ levels: '1-2', titles: { Neutral: 'Apprentice' } }, { levels: '3-4', titles: { Neutral: 'Artisan' } }];
    expect([0, 1, 2, 3, 5].map(level => shadowdarkTitle(bands, level, ' neutral ')))
      .toEqual([undefined, 'Apprentice', 'Apprentice', 'Artisan', undefined]);
    expect(shadowdarkTitle(bands, 2, 'Custom')).toBeUndefined();
    expect(shadowdarkTitle([...bands, bands[0]], 2, 'Neutral')).toBeUndefined();
    expect([undefined, 0, 1, 4, 10, 11].map(shadowdarkXpThreshold)).toEqual([undefined, undefined, 10, 40, 100, undefined]);
  });

  it('uses the core score, slot, and spell-check calculations on both sides', () => {
    expect([1, 3, 4, 9, 10, 11, 12, 17, 18, 20].map(shadowdarkModifier))
      .toEqual([-4, -4, -3, -1, 0, 0, 1, 3, 4, 4]);
    expect(shadowdarkGearCapacity(8)).toBe(10);
    expect(shadowdarkGearCapacity(16, 2)).toBe(18);
    expect(shadowdarkSpellDC(5)).toBe(15);
    const root = resolve(__dirname, '../../../../..');
    const modulePath = 'src/utils/rules/shadowdark.ts';
    expect(readFileSync(resolve(root, 'backend', modulePath), 'utf8'))
      .toBe(readFileSync(resolve(root, 'frontend', modulePath), 'utf8'));
  });
});

describe('reviewed Shadowdark advancement', () => {
  const hp = { level: 1, die: 8, rolls: [2, 5], baseline: 0, constitutionModifier: 3, ancestryBonus: 2, advantage: true };
  it('replaces first-level HP and takes only the better die, including on later levels', () => {
    expect(shadowdarkLevelHp(hp)).toBe(10);
    expect(shadowdarkLevelHp({ ...hp, level: 0, die: undefined, rolls: [], advantage: false, constitutionModifier: -2 })).toBe(3);
    expect(shadowdarkLevelHp({ ...hp, level: 2, constitutionModifier: 0, ancestryBonus: 0, baseline: 10 })).toBe(15);
    expect(shadowdarkLevelHp({ ...hp, level: 2, baseline: 10 })).toBeUndefined();
    expect(shadowdarkLevelHp({ ...hp, rolls: [1, 9] })).toBeUndefined();
    expect(shadowdarkLevelHp({ ...hp, rolls: [6] })).toBeUndefined();
    const record = { ...hp, maximum: 10 };
    const sheet = (hpRecords: unknown[]) => schema.safeParse({ characterName: 'Workshop', hpRecords }).success;
    expect(sheet([record])).toBe(true);
    expect(sheet([{ ...record, maximum: 11 }])).toBe(false);
    expect(sheet([record, record])).toBe(false);
  });
  it('uses 2d6 ranges and limits the additional starting roll to level one', () => {
    expect([0,1,2,3,9,10].map(level => shadowdarkTalentAllowance(level, 1))).toEqual([0,2,0,1,1,0]);
    const table = [{ roll: '2' }, { roll: '3-6' }, { roll: '7–12' }];
    expect(shadowdarkTalentResult(table, [1,1])).toBe(table[0]);
    expect(shadowdarkTalentResult(table, [3,3])).toBe(table[1]);
    expect(shadowdarkTalentResult(table, [6,6])).toBe(table[2]);
    expect(shadowdarkTalentResult(table, [0,6])).toBeUndefined();
  });
  it('keeps mastery and applicable bonuses separate from raw damage', () => {
    const source = { level: 1, score: 17, mastered: true, damage: '1d8', ancestryAttack: 0, ancestryDamage: 0, talentAttack: 0 };
    expect(shadowdarkWeaponRoll(source)).toMatchObject({ attack: '1d20+4', damage: '1d8+1' });
    expect(shadowdarkWeaponRoll({ ...source, level: 6 })).toMatchObject({ attack: '1d20+7', damage: '1d8+4' });
    expect(shadowdarkWeaponRoll({ ...source, score: 8, mastered: false })).toMatchObject({ attack: '1d20-1', damage: '1d8' });
    expect(shadowdarkWeaponRoll({ ...source, damage: 'special' })).toBeUndefined();
  });
});

it('round-trips animal cargo and rejects incompatible mount and companion procedures', () => {
  const mount = { characterName: 'Rill', travelAnimal: { kind: 'mount', handler: 'Moss',
    manualSlots: 4, redSands: { strengthModifier: 2, load: 'ridden' } }, inventory: [{ name: 'Blanket', quantity: 1 }] };
  expect(schema.parse(mount)).toEqual(mount);
  for (const travelAnimal of [
    { kind: 'mount', redSands: { strengthModifier: 2, load: 'ridden-wagon' } },
    { kind: 'mount', manualSlots: -1 },
    { kind: 'companion', redSands: { strengthModifier: 2, load: 'wagon' } },
  ]) expect(schema.safeParse({ ...mount, travelAnimal }).success).toBe(false);
});
