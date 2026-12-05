import type { BuilderEntry as Entry } from '@/types/shadowdark-builder';
import type {
  ShadowdarkCharacterData as Sheet,
  ShadowdarkContentSnapshot as Snapshot,
  ShadowdarkStat,
  ShadowdarkFeature,
} from '@/types/game-systems/shadowdark';
import { rollDice } from '@/utils/dice-parser';
import { randomId } from '@/utils/uuid';
import {
  shadowdarkArmorClass,
  shadowdarkCarryingAdjustment,
  shadowdarkLevelHp,
  shadowdarkModifier,
  shadowdarkTalentAllowance,
  shadowdarkTalentResult,
  shadowdarkTitle,
} from '@/utils/rules/shadowdark';

export const stats = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
export type Method = 'guided' | 'random';
export type Roll = (count: number, sides: number) => number[];
export const digitalRoll: Roll = (count, sides) => rollDice(`${count}d${sides}`).rolls[0].results!;
export function dice(text: string, count: number, sides: number, label: string) {
  const values = text
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  if (values.length !== count || values.some((n) => !Number.isInteger(n) || n < 1 || n > sides))
    throw Error(`Enter ${count} d${sides} result${count === 1 ? '' : 's'} for ${label}.`);
  return values;
}
export function randomEntry(entries: Entry[], category: Entry['category'], roll: Roll) {
  const table = entries.filter((e) => e.category === category && e.guidance?.randomRange);
  if (!table.length) return undefined;
  // One table only. Conflicting tables need an explicit choice by the player.
  const sides = Math.max(...table.map((e) => e.guidance!.randomRange![1]));
  if (sides > 1000) return undefined;
  return tableEntry(table, category, roll(1, sides)[0])?.id;
}
export function tableEntry(entries: Entry[], category: Entry['category'], face: number) {
  if (!Number.isInteger(face)) return undefined;
  const matches = entries.filter((e) => {
    const range = e.guidance?.randomRange;
    return e.category === category && range && range[0] <= face && face <= range[1];
  });
  return matches.length === 1 ? matches[0] : undefined;
}

export function randomStartingSpells(entries: Entry[], cls: Entry | undefined, roll: Roll) {
  const needed = cls?.spellsKnown?.[0] ?? 0;
  const table = entries.flatMap((entry) =>
    (entry.guidance?.startingSpellRolls ?? [])
      .filter((r) => r.list === cls?.name)
      .map((r) => ({ ...r, id: entry.id })),
  );
  const result = new Set<string>();
  if (!table.length || table.length < needed) return [];
  // Empty faces and repeats are rerolls; leave any unfilled slots for selection.
  for (let i = 0; i < 100 && result.size < needed; i++) {
    const face = roll(1, table[0].sides)[0];
    const hit = table.find((r) => r.face === face);
    if (hit) result.add(hit.id);
  }
  return [...result];
}

export function permitted(item: Entry, cls?: Entry) {
  if (!cls) return true;
  const rules =
    item.capability === 'weapon'
      ? cls.guidance?.permittedWeapons
      : ['armor', 'shield'].includes(item.capability ?? '')
        ? cls.guidance?.permittedArmor
        : undefined;
  return (
    !rules ||
    rules.includes('*') ||
    rules.includes(item.name) ||
    (rules.includes('@melee') && ['melee', 'both'].includes(item.weaponMode ?? ''))
  );
}
export interface Inputs {
  level: 0 | 1;
  method: Method;
  name: string;
  stats: string[];
  hp: string;
  wealth: string;
  count: string;
  gearDice: string;
  selected: string[];
  purchases: string[];
  weapon?: string;
  mastery?: string;
  languagePicks?: string[];
  manual: boolean;
  talents?: { dice: string; choice: string }[];
  identityRolls?: { category: string; face: number; id: string }[];
  diceSource: 'digital' | 'physical' | 'mixed';
}
export type Prepared = Sheet & {
  contentChoices?: { id: string; revision: number }[];
  inventoryChoices?: { id: string; revision: number; itemId: string }[];
};
export async function prepare(
  input: Inputs,
  catalog: Entry[],
  resolve: (entry: Entry) => Promise<Snapshot>,
  newId = randomId,
): Promise<Prepared> {
  const entries = catalog.filter(entry => !entry.choiceOf);
  const byId = new Map(catalog.map((e) => [e.id, e]));
  const cache = new Map<string, Promise<Snapshot>>();
  function choice(id: string) {
    const entry = byId.get(id);
    if (!entry) throw Error('A required source is unavailable. Check the enabled packs.');
    if (!cache.has(id))
      cache.set(
        id,
        resolve(entry).then((s) => {
          if (s.packVersion !== entry.packVersion)
            throw Error('A source changed during character generation. Reopen the builder.');
          return s;
        }),
      );
    return cache.get(id)!;
  }
  const selected = [...new Set(input.selected.filter(Boolean))].filter(
    (id) =>
      input.level ||
      !['class', 'spell', 'patron', 'casting-profile', 'resource'].includes(byId.get(id)?.category ?? ''),
  );
  const snaps = await Promise.all(selected.map(choice));
  const defs = snaps.map((s) => s.definition);
  const ancestry = defs.find((d) => d.category === 'ancestry');
  const cls = defs.find((d) => d.category === 'class');
  const nameOf = (category: Entry['category']) => defs.find((d) => d.category === category)?.name;
  if (
    !input.manual &&
    (!ancestry || !nameOf('background') || !nameOf('alignment') || (input.level === 1 && !cls))
  )
    throw Error('Choose ancestry, background, alignment and the applicable class, or select GM override.');
  const clsEntry = cls && byId.get(cls.id),
    ancestryEntry = ancestry && byId.get(ancestry.id);
  const guidance = clsEntry?.guidance;
  const deity = defs.find((d) => d.category === 'deity');
  if (
    !input.manual &&
    guidance?.requiresDeity &&
    (!deity || byId.get(deity.id)?.guidance?.deityAlignment !== nameOf('alignment'))
  )
    throw Error('Choose a deity that matches the starting alignment.');
  if (!input.manual && guidance?.requiresPatron && !nameOf('patron'))
    throw Error('Choose a patron for this class.');
  const spoken = new Set([
    ...(ancestryEntry?.guidance?.startingLanguages ?? []),
    ...(guidance?.startingLanguages ?? []),
  ]);
  const groups = [
    ...(ancestryEntry?.guidance?.languageGroups ?? []),
    ...(guidance?.languageGroups ?? []),
  ].flatMap((g) => Array.from({ length: g.count }, () => g.options));
  for (const [i, options] of groups.entries()) {
    const language = byId.get(input.languagePicks?.[i] ?? '');
    if (language?.category === 'language' && options.includes(language.name) && !spoken.has(language.name)) {
      spoken.add(language.name);
      if (!snaps.some((s) => s.definition.id === language.id)) snaps.push(await choice(language.id));
    } else if (!input.manual)
      throw Error('Choose each additional language from its source list, without duplicates.');
  }
  for (const id of guidance?.grantedSpellIds ?? [])
    if (!snaps.some((s) => s.definition.id === id)) snaps.push(await choice(id));
  const raw = input.stats.map((s, i) => dice(s, 3, 6, stats[i].toUpperCase()));
  const scores = Object.fromEntries(raw.map((v, i) => [stats[i], v.reduce((a, b) => a + b, 0)])) as Record<
    ShadowdarkStat,
    number
  >;
  const talents: ShadowdarkFeature[] = [];
  const allowance = shadowdarkTalentAllowance(input.level, ancestry?.extraStartingTalents);
  if (cls?.talents?.length)
    for (const entry of (input.talents ?? []).slice(0, allowance)) {
      if (!entry.dice.trim()) continue;
      const [a, b] = dice(entry.dice, 2, 6, 'class talent');
      const result = shadowdarkTalentResult(cls.talents, [a, b]);
      if (!result) throw Error('No source talent matches these dice.');
      if (result.duplicate === 'reroll' && talents.some((t) => t.source?.entry === result.roll))
        throw Error('Reroll the duplicate starting talent.');
      const choice = entry.choice.trim();
      const stat = result.statIncrease?.find((v) => v === choice.toLowerCase());
      if (result.statIncrease && !stat) throw Error('Choose an eligible ability for the talent result.');
      if (result.benefit === 'choose-melee-ranged' && !['melee', 'ranged'].includes(choice))
        throw Error('Choose melee or ranged for the talent.');
      const statChange = stat ? { stat, before: scores[stat], after: scores[stat] + 2 } : undefined;
      if (statChange) scores[statChange.stat] = statChange.after;
      talents.push({
        name: cls.name + ' talent (' + result.roll + ')',
        notes: result.effect,
        source: { id: cls.id, revision: cls.revision, entry: result.roll },
        talentRoll: { level: input.level, dice: [a, b], choice: choice || undefined, statChange },
      });
    }
  const die = cls?.hitDie ? (Number(cls.hitDie.slice(1)) as 4 | 6 | 8 | 10 | 12) : undefined;
  const hpRolls =
    input.level && die ? dice(input.hp, ancestry?.hitDieAdvantage ? 2 : 1, die, 'hit points') : [];
  const hpRecord = {
    level: input.level,
    die,
    rolls: hpRolls,
    baseline: 0,
    constitutionModifier: shadowdarkModifier(scores.con),
    ancestryBonus: ancestry?.startingHpBonus ?? 0,
    advantage: !!input.level && !!ancestry?.hitDieAdvantage,
  };
  const hp = shadowdarkLevelHp(hpRecord);
  for (const id of [...(cls?.resources ?? []), ...(cls?.castingProfile ? [cls.castingProfile] : [])])
    snaps.push(await choice(id));
  if (snaps.length > 32) throw Error('A sheet can record up to 32 source selections.');
  const wealthDice = input.level && input.method === 'guided' ? dice(input.wealth, 2, 6, 'starting gold') : [];
  let cp = input.level ? (input.method === 'random' ? 500 : wealthDice.reduce((a, b) => a + b, 0) * 500) : 0;
  const gearCountDie = input.level === 0 ? dice(input.count, 1, 4, 'number of starting items')[0] : undefined;
  const gearDice = gearCountDie ? dice(input.gearDice, gearCountDie, 12, 'starting equipment') : [];
  const units = new Map<string, number>();
  const add = (id: string, n: number) => units.set(id, (units.get(id) ?? 0) + n);
  const equipment = entries.filter((e) => e.category === 'equipment');
  for (const value of gearDice) {
    const matches = equipment.filter((e) => e.guidance?.zeroRoll === value);
    if (!matches.length && !input.manual)
      throw Error(`No enabled starting equipment for roll ${value}. Choose a GM override to finish by hand.`);
    for (const row of matches) add(row.id, row.guidance?.zeroQuantity ?? 1);
  }
  const classEntry = cls && byId.get(cls.id);
  if (input.level && input.method === 'random') {
    const kit = equipment.filter((e) => e.guidance?.kitQuantity);
    if ((!kit.length || !input.weapon) && !input.manual)
      throw Error('Choose an available weapon and enable a source with a crawling kit, or select GM override.');
    for (const item of kit) add(item.id, item.guidance!.kitQuantity!);
    if (input.weapon) {
      const weapon = byId.get(input.weapon);
      if (!weapon || weapon.capability !== 'weapon' || (!input.manual && !permitted(weapon, classEntry)))
        throw Error('Choose a permitted starting weapon.');
      add(weapon.id, 1);
    }
    const armor = equipment.find(
      (e) => e.guidance?.randomArmor && classEntry?.guidance?.permittedArmor && permitted(e, classEntry),
    );
    if (armor) add(armor.id, 1);
  }
  for (const id of input.level && input.method === 'guided' ? input.purchases : []) {
    const item = byId.get(id),
      price = item?.guidance?.priceCp;
    if (!item || price === undefined) throw Error('Choose an item with an approved purchase price.');
    if (!permitted(item, classEntry) && !input.manual)
      throw Error(`Review the class restriction for ${item.name}.`);
    cp -= price;
    add(id, item.guidance?.purchaseQuantity ?? 1);
  }
  if (cp < 0) throw Error('The purchases exceed starting wealth.');
  const inventory = await Promise.all(
    [...units].map(async ([id, quantity]) => {
      const item = byId.get(id)!;
      const equipment = await choice(id);
      return {
        itemId: newId(),
        name: item.name,
        quantity,
        equipment,
        equipped: ['armor', 'shield', 'weapon'].includes(item.capability ?? ''),
      };
    }),
  );
  const features = (def: typeof ancestry | typeof cls) =>
    def?.features?.map((f) => ({
      name: f.name,
      notes: f.description,
      source: { id: def.id, revision: def.revision, entry: f.name },
    }));
  const profile = snaps.find((s) => s.definition.id === cls?.castingProfile)?.definition;
  const alignment = nameOf('alignment');
  const ac = shadowdarkArmorClass(scores.dex, inventory);
  const languages = [...spoken, ...defs.filter((d) => d.category === 'language').map((d) => d.name)];
  return {
    characterName: input.name.trim(),
    level: input.level,
    xp: 0,
    stats: scores,
    ancestry: ancestry?.name,
    characterClass: cls?.name,
    background: nameOf('background'),
    alignment,
    deity: nameOf('deity'),
    languages: [...new Set(languages)].join(', '),
    title: shadowdarkTitle(cls?.titles, input.level, alignment),
    gearCapacityBonus: shadowdarkCarryingAdjustment(cls?.carryingAdjustment, scores.con),
    hp: hp === undefined ? undefined : { current: hp, maximum: hp },
    hpRecords: hp === undefined ? [] : [{ ...hpRecord, maximum: hp }],
    ac: ac?.value,
    ancestryAbilities: features(ancestry),
    abilities: features(cls),
    talents,
    contentSelections: snaps,
    inventory,
    resources: snaps.flatMap(({ definition: d }) =>
      d.category === 'resource'
        ? [{ id: d.id, name: d.name, maximum: d.startingMaximum, current: d.startingMaximum, reset: d.reset }]
        : [],
    ),
    mastery:
      cls?.weaponMastery && input.mastery && byId.get(input.mastery)?.capability === 'weapon'
        ? [input.mastery]
        : undefined,
    castingStat: profile?.category === 'casting-profile' ? profile.ability : undefined,
    spells: snaps.flatMap(({ definition: d }) =>
      d.category === 'spell' ? [{ name: d.name, tier: d.tier }] : [],
    ),
    coins: { gp: Math.floor(cp / 100), sp: Math.floor((cp % 100) / 10), cp: cp % 10 },
    generation: {
      level: input.level,
      method: input.method,
      stats: raw,
      wealthDice,
      gearCountDie,
      gearDice,
      diceSource: input.diceSource,
      override: input.manual,
      identityRolls: input.identityRolls?.filter((r) => selected.includes(r.id)),
    },
    notes: input.manual ? 'Starting choices used a GM override.' : undefined,
    contentChoices: snaps.length
      ? snaps.map((s) => ({ id: s.definition.id, revision: s.definition.revision }))
      : undefined,
    inventoryChoices: inventory.map((i) => ({
      itemId: i.itemId,
      id: i.equipment.definition.id,
      revision: i.equipment.definition.revision,
    })),
  };
}
