export function shadowdarkModifier(score: number): number {
  return Math.max(-4, Math.min(4, Math.floor((score - 10) / 2)));
}

export function shadowdarkGearCapacity(strength?: number, bonus = 0): number {
  return Math.max(0, Math.max(10, strength ?? 0) + bonus);
}

// Cursed Scroll 2 pp. 28–29. A rider's carried equipment is included in
// their ten slots. The wagon alternative excludes a rider.
export function redSandsMountLoad(modifier: number | undefined, load: 'led' | 'ridden' | 'wagon') {
  return { capacity: modifier === undefined ? null : Math.max(0, 5 * modifier) + (load === 'wagon' ? 15 : 0),
    riderSlots: load === 'ridden' ? 10 : 0 };
}

export function shadowdarkSpellDC(tier: number): number {
  return 10 + tier;
}

interface SlotRow {
  quantity?: number;
  slots?: number;
  equipment?: { definition: { id: string; revision: number; category: string; slots?: number; unitsPerSlot?: number; firstBackpackFree?: boolean } };
}

/** Printed gear table, Core pp. 35–37. Compatible stacks share space within
 * a sheet. An explicit whole-row slot override accounts for that row alone. */
export function inventorySlots(rows: readonly SlotRow[]) {
  const unitsByDefinition = new Map<string, number>();
  let backpackCarried = false;
  return rows.map(row => {
    const quantity = row.quantity ?? 1;
    const definition = row.equipment?.definition;
    if (!definition || definition.category !== 'equipment') return row.slots ?? quantity;
    const free = quantity > 0 && definition.firstBackpackFree && !backpackCarried ? 1 : 0;
    if (quantity > 0 && definition.firstBackpackFree) backpackCarried = true;
    if (row.slots !== undefined) return row.slots;
    const key = `${definition.id}@${definition.revision}`;
    const before = unitsByDefinition.get(key) ?? 0;
    const after = before + quantity - free;
    unitsByDefinition.set(key, after);
    const group = definition.unitsPerSlot ?? 1;
    return (Math.ceil(after / group) - Math.ceil(before / group)) * (definition.slots ?? 1);
  });
}

/** Core p. 39. Surviving an adventure advances a level-zero character.
 * The printed progression covers levels one through ten. */
export function shadowdarkXpThreshold(level?: number): number | undefined {
  return level !== undefined && Number.isInteger(level) && level >= 1 && level <= 10 ? 10 * level : undefined;
}

interface TitleBand {
  levels: string;
  titles: Record<string, string>;
}

/** Look up a source's title by its own level bands and alignment names.
 * Ambiguous or incomplete tables leave the manual title available. */
export function shadowdarkTitle(bands?: readonly TitleBand[], level?: number, alignment?: string): string | undefined {
  if (!bands || level === undefined || !Number.isInteger(level) || level < 1 || !alignment?.trim()) return undefined;
  const matching = bands.filter(band => {
    const [first, last] = band.levels.split('-').map(Number);
    return level >= first && level <= last;
  });
  if (matching.length !== 1) return undefined;
  const normalized = alignment.trim().toLowerCase();
  return Object.entries(matching[0].titles).find(([key]) => key.toLowerCase() === normalized)?.[1];
}

interface ArmorDefinition {
  name: string;
  category: string;
  capability?: string;
  armorClass?: { base: number; usesDexterity: boolean };
  shieldBonus?: number;
}

/** Core pp. 33 and 36. Ambiguous armor or an unclassified equipped item
 * requires a table ruling. Return no suggestion in those cases. */
export function shadowdarkArmorClass(dexterity: number | undefined, rows: readonly {
  equipped?: boolean; quantity?: number; equipment?: { definition: ArmorDefinition };
}[]) {
  const equipped = rows.filter(row => row.equipped && (row.quantity ?? 1) > 0);
  if (equipped.some(row => row.equipment?.definition.category !== 'equipment' || !row.equipment.definition.capability)) return undefined;
  const definitions = equipped.flatMap(row => row.equipment ? [row.equipment.definition] : []);
  const armor = definitions.filter(def => def.capability === 'armor');
  const shields = definitions.filter(def => def.capability === 'shield');
  if (armor.length > 1 || shields.length > 1) return undefined;
  if ((armor.length && !armor[0].armorClass) || (shields.length && shields[0].shieldBonus === undefined)) return undefined;
  const rule = armor[0]?.armorClass ?? { base: 10, usesDexterity: true };
  if (rule.usesDexterity && dexterity === undefined) return undefined;
  const dex = rule.usesDexterity && dexterity !== undefined ? shadowdarkModifier(dexterity) : 0;
  const shield = shields[0]?.shieldBonus ?? 0;
  return { value: rule.base + dex + shield, base: rule.base, dex, usesDexterity: rule.usesDexterity, shield,
    armor: armor[0]?.name, shieldName: shields[0]?.name };
}

export function shadowdarkCarryingAdjustment(rule?: string, constitution?: number) {
  if (rule !== 'positive-con' || constitution === undefined) return undefined;
  return Math.max(0, shadowdarkModifier(constitution));
}

/** Core pp. 14, 16, 39. Level one replaces the level-zero total. Later
 * levels start with the explicitly recorded previous maximum, including any
 * earlier ancestry benefit. Never add a new roll to this level's own result. */
export function shadowdarkLevelHp(record: {
  level: number; die?: number; rolls: readonly number[]; baseline: number; constitutionModifier: number;
  ancestryBonus: number; advantage: boolean;
}): number | undefined {
  const { level, die, rolls, baseline, constitutionModifier, ancestryBonus, advantage } = record;
  if (!Number.isInteger(level) || level < 0 || level > 10 || !Number.isInteger(baseline) || baseline < 0 ||
      !Number.isInteger(constitutionModifier) || Math.abs(constitutionModifier) > 4 ||
      !Number.isInteger(ancestryBonus) || ancestryBonus < 0 || ancestryBonus > 20) return undefined;
  if (level <= 1 && baseline !== 0) return undefined;
  if (level === 0) {
    return !die && !advantage && !rolls.length ? Math.max(1, constitutionModifier) + ancestryBonus : undefined;
  }
  if (!die || ![4, 6, 8, 10, 12].includes(die) || rolls.length !== (advantage ? 2 : 1) ||
      rolls.some(value => !Number.isInteger(value) || value < 1 || value > die)) return undefined;
  if (level === 1) return Math.max(1, Math.max(...rolls) + constitutionModifier) + ancestryBonus;
  if (baseline < 1 || ancestryBonus !== 0 || constitutionModifier !== 0) return undefined;
  return baseline + Math.max(...rolls);
}

export function shadowdarkTalentAllowance(level: number, extraAtStart = 0) {
  if (level === 1) return 1 + extraAtStart;
  return [3, 5, 7, 9].includes(level) ? 1 : 0;
}

export function shadowdarkTalentResult<T extends { roll: string }>(table: readonly T[], dice: readonly number[]) {
  if (dice.length !== 2 || dice.some(die => !Number.isInteger(die) || die < 1 || die > 6)) return undefined;
  const sum = dice[0] + dice[1];
  const matches = table.filter(row => {
    if (!/^\d{1,2}(?:[-–]\d{1,2})?$/.test(row.roll)) return false;
    const [first, last = first] = row.roll.split(/[-–]/).map(Number);
    return sum >= first && sum <= last;
  });
  return matches.length === 1 ? matches[0] : undefined;
}

/** Core pp. 18, 37, 88–89. Ability modifiers affect attack rolls. Weapon
 * damage receives only applicable bonuses such as mastery. */
export function shadowdarkWeaponRoll(options: {
  level: number; score: number; mastered: boolean; damage: string; weaponBonus?: number; ancestryAttack: number; ancestryDamage: number; talentAttack: number;
}) {
  const { level, score, mastered, damage, ancestryAttack, ancestryDamage, talentAttack } = options;
  if (!Number.isInteger(score) || score < 1 || score > 99 || !Number.isInteger(level) || level < 0 ||
      level > 10 || !/^1d(?:4|6|8|10|12)$/.test(damage)) return undefined;
  const mastery = mastered && level > 0 ? 1 + Math.floor(level / 2) : 0;
  const ability = shadowdarkModifier(score);
  const weaponBonus = options.weaponBonus ?? 0;
  const hit = ability + mastery + ancestryAttack + talentAttack + weaponBonus;
  const bonus = mastery + ancestryDamage + weaponBonus;
  return { ability, mastery, hit, bonus, attack: '1d20' + (hit >= 0 ? '+' : '') + hit,
    damage: damage + (bonus ? (bonus > 0 ? '+' : '') + bonus : '') };
}
