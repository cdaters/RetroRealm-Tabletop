import { z } from 'zod';

const slug = '[a-z][a-z0-9-]{0,31}';
export const packId = z.string().max(32).regex(new RegExp(`^${slug}$`), 'Use a lowercase pack identifier');
export const definitionId = z.string().max(96).regex(new RegExp(`^${slug}:${slug}:${slug}$`), 'Use pack:category:name');
const version = z.number().int().min(1).max(999_999);
const name = z.string().trim().min(1).max(120);
const attribution = z.string().trim().min(1).max(300);
const page = z.number().int().min(1).max(9999);
const detail = z.string().trim().min(1).max(4000);
const namedDetail = z.strictObject({ name, description: detail });
const damageDie = z.enum(['1d4', '1d6', '1d8', '1d10', '1d12']);
const base = z.object({ page: page.optional(), description: detail.optional(), id: definitionId, revision: version, name, derivedFrom: definitionId.optional() });

const definition = z.discriminatedUnion('category', [
  base.strict().extend({
    category: z.literal('ancestry'),
    features: z.array(namedDetail).max(24).optional(),
    combatBenefit: z.enum(['melee-attack-damage', 'ranged-or-casting']).optional(),
    startingHpBonus: z.number().int().min(0).max(20).optional(),
    hitDieAdvantage: z.boolean().optional(),
    extraStartingTalents: z.number().int().min(0).max(3).optional(),
  }),
  base.strict().extend({ category: z.literal('background') }),
  base.strict().extend({ category: z.literal('alignment') }),
  base.strict().extend({ category: z.literal('deity') }),
  base.strict().extend({ category: z.literal('language') }),
  base.strict().extend({ category: z.literal('patron') }),
  base.strict().extend({ category: z.literal('spell'), tier: z.number().int().min(1).max(5),
    lists: z.array(name).min(1).max(16), duration: name.optional(), range: name.optional() }),
  base.strict().extend({
    category: z.literal('class'),
    weaponMastery: z.boolean().optional(),
    carryingAdjustment: z.literal('positive-con').optional(),
    hitDie: z.enum(['d4', 'd6', 'd8', 'd10', 'd12']).optional(),
    weapons: detail.optional(),
    armor: detail.optional(),
    titles: z.array(z.strictObject({ levels: z.string().max(5).regex(/^\d{1,2}-\d{1,2}$/),
      titles: z.record(z.string().trim().min(1).max(24), name).refine(v => Object.keys(v).length <= 4) })).max(16).optional(),
    spellsKnown: z.array(z.array(z.number().int().min(0).max(32)).min(1).max(5)).max(20).optional(),
    talentNote: name.optional(),
    features: z.array(namedDetail).max(24).optional(),
    talents: z.array(z.strictObject({ roll: z.string().max(12), effect: detail,
      benefit: z.enum(['extra-mastery', 'attack', 'casting', 'choose-melee-ranged']).optional(),
      statIncrease: z.array(z.enum(['str','dex','con','int','wis','cha'])).min(1).max(6).optional(),
      duplicate: z.literal('reroll').optional() })).max(32).optional(),
    castingProfile: definitionId.optional(),
    resources: z.array(definitionId).max(12).refine(ids => new Set(ids).size === ids.length, 'Duplicate resource').optional(),
  }),
  base.strict().extend({
    category: z.literal('casting-profile'),
    ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']),
  }),
  base.strict().extend({
    category: z.literal('resource'),
    startingMaximum: z.number().int().min(1).max(100),
    reset: z.enum(['daily', 'manual']),
  }),
  base.strict().extend({
    category: z.literal('equipment'),
    slots: z.number().int().min(0).max(99),
    unitsPerSlot: z.number().int().min(1).max(1000).optional(),
    firstBackpackFree: z.boolean().optional(),
    weapon: z.strictObject({
      modes: z.enum(['melee', 'ranged', 'both']), damage: damageDie, versatile: damageDie.optional(),
      finesse: z.boolean().optional(), thrown: z.boolean().optional(),
    }).optional(),
    armorClass: z.strictObject({ base: z.number().int().min(0).max(99), usesDexterity: z.boolean() }).optional(),
    shieldBonus: z.number().int().min(0).max(20).optional(),
    unit: name.optional(),
    fuelType: z.enum(['oil', 'wax', 'torch']).optional(),
    lightKind: z.enum(['torch', 'lantern', 'candle']).optional(),
    capability: z.enum(['light-source', 'fuel', 'weapon', 'armor', 'shield', 'consumable']).optional(),
  }),
]).superRefine((value, ctx) => {
  if (value.category === 'equipment') {
    if (value.weapon && value.capability !== 'weapon') ctx.addIssue({ code: 'custom', path: ['weapon'], message: 'Weapon dice require the weapon capability' });
    if (value.armorClass && value.capability !== 'armor') ctx.addIssue({ code: 'custom', path: ['armorClass'], message: 'Armor class requires the armor capability' });
    if (value.shieldBonus !== undefined && value.capability !== 'shield') ctx.addIssue({ code: 'custom', path: ['shieldBonus'], message: 'Shield bonus requires the shield capability' });
  }
  if (value.id.split(':')[1] !== value.category) {
    ctx.addIssue({ code: 'custom', path: ['id'], message: 'Identifier category must match the definition category' });
  }
});

// GM material stays outside portable character snapshots and player search.
const printedModifier = z.number().int().min(-10).max(20);
export const creatureDefinitionSchema = z.strictObject({
  id: definitionId, revision: version, name, page: page.optional(),
  level: z.number().int().min(0).max(30), hp: z.number().int().min(1).max(99999),
  ac: z.number().int().min(0).max(99), movement: z.string().trim().min(1).max(100),
  alignment: z.enum(['L', 'N', 'C']), attacks: z.string().trim().min(1).max(1800),
  modifiers: z.strictObject({ str: printedModifier, dex: printedModifier, con: printedModifier,
    int: printedModifier, wis: printedModifier, cha: printedModifier }),
  traits: z.array(namedDetail).max(24).optional(), languages: name.optional(), senses: name.optional(),
});

// Kept outside character definitions so hidden identities never enter player catalog responses.
export const magicPolicySchema = z.strictObject({
  armorModifier: z.int().min(-3).max(3).refine(n => n !== 0).optional(),
  armorAfterIdentification: z.boolean().optional(),
  identifiedName: z.string().trim().min(1).max(160), maxCharges: z.int().min(1).max(999).nullable(),
  recharge: z.string().trim().max(4000), requiresEquipped: z.boolean(), consumable: z.boolean(),
}).refine(policy => !policy.recharge || policy.maxCharges !== null, 'Recharge instructions require finite charges.')
  .refine(policy => !policy.armorAfterIdentification || policy.armorModifier !== undefined, 'Choose an armor adjustment before requiring identification.')
  .refine(policy => !policy.consumable || policy.maxCharges === null, 'Choose a consumable or a charged item.');

// Only the GM catalog can grant this adjustment. The base is a separate,
// player-available equipment definition, resolved at award time.
export const weaponEnhancementSchema = z.strictObject({
  baseId: definitionId.refine(id => id.split(':')[1] === 'equipment', 'Choose an equipment definition.'),
  baseRevision: version, bonus: z.int().min(1).max(3), afterIdentification: z.boolean().optional(),
});

// The six reviewed Core worn items set one score to 18. Wearing another
// with the same effect never adds a second bonus.
export const wornAbilitySchema = z.strictObject({
  stat: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']), score: z.literal(18),
  afterIdentification: z.boolean().optional(),
});

const magicItemDefinition = z.strictObject({
  id: definitionId, revision: version, page: page.optional(), appearance: name, description: detail,
  properties: detail, policy: magicPolicySchema, weaponEnhancement: weaponEnhancementSchema.optional(),
  wornAbility: wornAbilitySchema.optional(),
}).refine(item => !item.wornAbility || item.policy.requiresEquipped, 'A worn ability needs an equippable item.');

// Generation tables belong to an optional pack supplement. Changing a price
// or a table leaves existing character equipment definition revisions intact.
const units = z.int().min(1).max(1000);
const generationEntry = z.strictObject({
  id: definitionId,
  randomRange: z.tuple([units, units]).refine(([min,max]) => min <= max).optional(),
  priceCp: z.int().min(0).max(9999999).optional(), purchaseQuantity: units.optional(),
  kitQuantity: units.optional(), zeroRoll: z.int().min(1).max(12).optional(), zeroQuantity: units.optional(),
  languageGroups: z.array(z.strictObject({count:z.int().min(1).max(4),options:z.array(name).min(1).max(32)})).max(4).optional(),
  requiresPatron: z.boolean().optional(), requiresDeity: z.boolean().optional(), deityAlignment: name.optional(),
  grantedSpellIds: z.array(definitionId).max(8).optional(),
  startingSpellRolls: z.array(z.strictObject({ list: name, sides: units, face: units })).max(8).optional(),
  startingLanguages: z.array(name).max(8).optional(), randomArmor: z.boolean().optional(),
  permittedWeapons: z.array(name).max(100).optional(), permittedArmor: z.array(name).max(100).optional(),
});
export const contentPackSchema = z.strictObject({
  schemaVersion: z.literal(1),
  id: packId,
  version,
  name,
  attribution,
  dependencies: z.array(z.strictObject({ packId, minimumVersion: version, optional: z.boolean().optional() })).max(16).optional(),
  sourceVersion: z.string().trim().min(1).max(40).optional(),
  generation: z.array(generationEntry).max(1024).optional(),
  definitions: z.array(definition).max(1024),
  magicItems: z.array(magicItemDefinition).max(512).optional(),
  creatures: z.array(creatureDefinitionSchema).max(512).optional(),
}).superRefine((pack, ctx) => {
  const ids = new Set(pack.definitions.map(d => d.id));
  const used = new Set<string>();
  for (const entry of pack.generation ?? []) {
    if (!ids.has(entry.id) || used.has(entry.id)) ctx.addIssue({code:'custom',path:['generation'],message:'Each generation entry needs a distinct definition in this pack'});
    if (entry.grantedSpellIds?.some(id => !pack.definitions.some(d => d.id===id && d.category==='spell'))) {
      ctx.addIssue({code:'custom',path:['generation'],message:'A granted spell must be a spell defined in this pack'});
    }
    used.add(entry.id);
  }
}).refine(pack => pack.definitions.length || pack.creatures?.length || pack.magicItems?.length, 'A pack needs at least one definition');

export const contentManifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  packs: z.array(contentPackSchema).max(32),
  // Ordered by operator preference, with exact reviewed revisions.
  choiceGroups: z.array(z.array(z.strictObject({ id: definitionId, revision: version })).min(2).max(32)).max(1024).optional(),
  personal: z.array(packId).max(32),
  browserShareable: z.array(packId).max(32).optional(),
  campaigns: z.record(z.uuid(), z.array(packId).max(32)).optional(),
}).refine(manifest => Object.keys(manifest.campaigns ?? {}).length <= 128, { path: ['campaigns'], message: 'At most 128 campaign profiles' });

// This travel-sized record is descriptive. Sheets may come from another
// installation, so the values are never an authority for game actions.
export const contentSnapshotSchema = z.strictObject({
  schemaVersion: z.literal(1),
  packId,
  packVersion: version,
  source: name,
  sourceVersion: z.string().trim().min(1).max(40).optional(),
  attribution,
  definition,
}).superRefine((snapshot, ctx) => {
  if (!snapshot.definition.id.startsWith(`${snapshot.packId}:`)) {
    ctx.addIssue({ code: 'custom', path: ['definition', 'id'], message: 'Identifier must belong to the recorded pack' });
  }
});

export const contentSelectionsSchema = z.array(contentSnapshotSchema).max(32).refine(
  snapshots => new Set(snapshots.map(snapshot => snapshot.definition.id)).size === snapshots.length,
  'Duplicate content selection',
);

export type ContentSnapshot = z.infer<typeof contentSnapshotSchema>;
export type ContentDefinition = z.infer<typeof definition>;
export type ContentCategory = ContentDefinition['category'];

export type ContentManifest = z.infer<typeof contentManifestSchema>;
export type ContentPack = z.infer<typeof contentPackSchema>;
