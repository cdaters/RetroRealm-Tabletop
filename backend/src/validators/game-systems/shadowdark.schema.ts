import { shadowdarkLevelHp } from '../../utils/rules/shadowdark';
import { z } from 'zod';
import { contentSelectionsSchema, contentSnapshotSchema, definitionId } from '../../game-systems/shadowdark/contentSchema';
import { themeColorSchema } from './sheetChrome';
import { sheetList } from './sheetLists';
import { sheetCharacterNameSchema, sheetLongTextSchema, sheetShortTextSchema } from './sheetText';

const score = z.number().int().min(1).max(99).optional();
const count = z.number().int().min(0).max(999_999).optional();
const shortText = sheetShortTextSchema.optional();
const note = sheetLongTextSchema.optional();
const feature = z.object({ name: shortText, notes: note });
const acquired = feature.extend({
  source: z.object({ id: definitionId, revision: z.number().int().min(1).max(999999), entry: z.string().min(1).max(120) }).optional(),
  talentRoll: z.object({ level: z.number().int().min(1).max(10), dice: z.tuple([z.int().min(1).max(6), z.int().min(1).max(6)]), choice: shortText,
    statChange: z.strictObject({ stat: z.enum(['str','dex','con','int','wis','cha']), before: z.int().min(1).max(97), after: z.int().min(3).max(99) })
      .refine(value => value.after === value.before + 2, 'Stat change must match the recorded increase').optional(),
  }).optional(),
});
const levelHp = z.strictObject({
  level: z.int().min(0).max(10), die: z.union([z.literal(4), z.literal(6), z.literal(8), z.literal(10), z.literal(12)]).optional(),
  rolls: z.array(z.int().min(1).max(12)).max(2), baseline: z.int().min(0).max(999999),
  constitutionModifier: z.int().min(-4).max(4), ancestryBonus: z.int().min(0).max(20),
  advantage: z.boolean(), maximum: z.int().min(1).max(999999),
}).superRefine((record, ctx) => {
  const computed = shadowdarkLevelHp(record);
  if (record.maximum !== computed) ctx.addIssue({ code: 'custom', message: 'Hit point inputs and calculated maximum must agree' });
});
export const shadowdarkInventoryItemSchema = feature.extend({
  itemId: z.uuid().optional(), quantity: count, slots: count, equipped: z.boolean().optional(),
  equipment: contentSnapshotSchema.refine(s => s.definition.category === 'equipment', 'Choose an equipment definition').optional(),
}).refine(row => (!row.equipment && row.equipped === undefined) || row.itemId, 'Structured inventory requires an item ID');
const spell = feature.extend({ tier: z.number().int().min(1).max(5).optional(), lost: z.boolean().optional() });

export const shadowdarkCharacterDataSchema = z.object({
  themeColor: themeColorSchema,
  characterName: sheetCharacterNameSchema,
  playerName: shortText,
  ancestry: shortText,
  characterClass: shortText,
  background: shortText,
  alignment: shortText,
  title: shortText,
  deity: shortText,
  languages: shortText,
  weapons: note,
  armor: shortText,
  shield: shortText,
  luckToken: z.boolean().optional(),
  level: z.number().int().min(0).max(99).optional(),
  xp: count,
  ac: count,
  stats: z.object({ str: score, dex: score, con: score, int: score, wis: score, cha: score }).optional(),
  hp: z.object({ current: count, maximum: count }).optional(),
  travelAnimal: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('companion'), handler: shortText, notes: note,
      manualSlots: z.int().min(0).max(999).optional(), pcInjuryProcedure: z.boolean().optional() }),
    z.strictObject({ kind: z.literal('mount'), handler: shortText, notes: note,
      manualSlots: z.int().min(0).max(999).optional(), redSands: z.strictObject({
        strengthModifier: z.int().min(-10).max(20).optional(), load: z.enum(['led', 'ridden', 'wagon']),
      }).optional() }),
  ]).optional(),
  gearCapacityBonus: z.number().int().min(-99).max(99).optional(),
  inventory: sheetList(shadowdarkInventoryItemSchema).refine(rows => {
    const ids = rows.flatMap(row => row.itemId ? [row.itemId] : []);
    return new Set(ids).size === ids.length;
  }, 'Duplicate inventory item ID').optional(),
  coins: z.object({ gp: count, sp: count, cp: count }).optional(),
  generation: z.strictObject({
    level: z.union([z.literal(0), z.literal(1)]), method: z.enum(['guided','random']),
    stats: z.array(z.array(z.int().min(1).max(6)).length(3)).length(6),
    override: z.boolean().optional(),
    identityRolls: z.array(z.strictObject({category:z.string().max(30), face:z.int().min(1).max(1000), id:z.string().max(96)})).max(8).optional(),
    wealthDice: z.array(z.int().min(1).max(6)).max(2), gearCountDie: z.int().min(1).max(4).optional(),
    gearDice: z.array(z.int().min(1).max(12)).max(4), diceSource: z.enum(['physical','digital','mixed']),
  }).optional(),
  externalImport: z.strictObject({ adapter: z.literal('shadowdarklings-v1'), original: z.string().max(65536) }).optional(),
  advancement: z.array(z.strictObject({ level: z.int().min(1).max(10), previousXp: z.int().min(0).max(999999), override: z.boolean() })).max(10).refine(rows => new Set(rows.map(r => r.level)).size === rows.length, 'Duplicate advancement').optional(),
  hpRecords: z.array(levelHp).max(11).refine(rows => new Set(rows.map(row => row.level)).size === rows.length, 'Duplicate HP level').optional(),
  ancestryChoice: z.enum(['ranged', 'casting']).optional(),
  resources: z.array(z.object({ id: definitionId, name: sheetShortTextSchema, maximum: z.int().min(1).max(999),
    current: z.int().min(0).max(999), reset: z.enum(['daily','manual']) }).refine(row => row.current <= row.maximum, 'Uses exceed maximum')).max(32)
    .refine(rows => new Set(rows.map(r => r.id)).size === rows.length, 'Duplicate resource').optional(),
  mastery: z.array(definitionId).max(32).refine(ids => new Set(ids).size === ids.length, 'Duplicate weapon mastery').optional(),
  talents: sheetList(acquired).optional(),
  abilities: sheetList(acquired).optional(),
  ancestryAbilities: sheetList(acquired).optional(),
  acquiredFeatures: sheetList(acquired).optional(),
  castingStat: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
  castingBonus: z.number().int().min(-99).max(99).optional(),
  spells: sheetList(spell).optional(),
  notes: note,
  contentSelections: contentSelectionsSchema.optional(),
});

export type ShadowdarkCharacterData = z.infer<typeof shadowdarkCharacterDataSchema>;
