import { equippedInventory, wornScores } from '../equippedAbilityScores';
import { contentPackSchema } from '../../game-systems/shadowdark/contentSchema';

const wornAbility = { stat: 'str', score: 18 };
const item = { itemId: 'sample', equipped: true, quantity: 1 };
const award = { itemId: item.itemId, identified: false, provenance: { wornAbility } };

it('requires one equipped physical copy and honors identification when specified', () => {
  const equipped = equippedInventory({ inventory: [item] });
  expect(wornScores(equipped, [award])).toEqual({ str: 18 });
  for (const inventory of [[], [item, item], [{ ...item, quantity: 2 }], [{ ...item, equipped: false }]]) {
    expect(wornScores(equippedInventory({ inventory }), [award])).toEqual({});
  }
  const gated = { ...award, provenance: { wornAbility: { ...wornAbility, afterIdentification: true } } };
  expect(wornScores(equipped, [gated])).toEqual({});
  expect(wornScores(equipped, [{ ...gated, identified: true }])).toEqual({ str: 18 });
  expect(wornScores(equipped, [{ ...award, itemId: 'unrelated' }])).toEqual({});
});

it('admits only reviewed fixed scores and requires an equippable definition', () => {
  const policy = { requiresEquipped: true, maxCharges: null, identifiedName: 'Cord of iron', recharge: '', consumable: false };
  const relic = { id: 'sample:magic-item:cord', revision: 1, appearance: 'Cord', description: 'Braided', properties: 'Synthetic effect', policy, wornAbility };
  const pack = { id: 'sample', schemaVersion: 1, version: 1, name: 'Sample', attribution: 'Workshop', definitions: [] };
  const valid = (changes: object) => contentPackSchema.safeParse({ ...pack, magicItems: [{ ...relic, ...changes }] }).success;
  expect(valid({})).toBe(true);
  expect(valid({ policy: { ...policy, requiresEquipped: false } })).toBe(false);
  expect(valid({ wornAbility: { stat: 'str', score: 24 } })).toBe(false);
});
