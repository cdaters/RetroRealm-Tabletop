import type { SheetChrome } from './sheetChrome';

type DamageDie = '1d4' | '1d6' | '1d8' | '1d10' | '1d12';
export type ShadowdarkStat = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';

export interface ShadowdarkHpRecord {
  level: number; die?: 4 | 6 | 8 | 10 | 12; rolls: number[]; baseline: number;
  constitutionModifier: number; ancestryBonus: number; advantage: boolean; maximum: number;
}

interface NamedRow {
  name?: string;
  notes?: string;
}

export interface ShadowdarkFeature extends NamedRow {
  source?: { id: string; revision: number; entry: string };
  talentRoll?: { level: number; dice: [number, number]; choice?: string; statChange?: { stat: ShadowdarkStat; before: number; after: number } };
}

export interface ShadowdarkItem extends NamedRow {
  itemId?: string;
  equipment?: ShadowdarkContentSnapshot;
  equipped?: boolean;
  quantity?: number;
  slots?: number;
}

export interface ShadowdarkSpell extends NamedRow {
  tier?: number;
  lost?: boolean;
}

/** A recorded selection from a local pack. The manual fields still drive the sheet. */
export interface ShadowdarkContentSnapshot {
  schemaVersion: 1;
  packId: string;
  packVersion: number;
  source: string;
  sourceVersion?: string;
  attribution: string;
  definition: { id: string; revision: number; name: string; page?: number; description?: string; derivedFrom?: string } & (
    | { category: 'ancestry'; features?: { name: string; description: string }[]; startingHpBonus?: number;
        combatBenefit?: 'melee-attack-damage' | 'ranged-or-casting'; hitDieAdvantage?: boolean; extraStartingTalents?: number }
    | { category: 'background' }
    | { category: 'alignment' }
    | { category: 'deity' }
    | { category: 'language' }
    | { category: 'patron' }
    | { category: 'spell'; tier: number; lists: string[]; duration?: string; range?: string }
    | { category: 'class'; weaponMastery?: boolean; carryingAdjustment?: 'positive-con'; hitDie?: 'd4' | 'd6' | 'd8' | 'd10' | 'd12'; weapons?: string; armor?: string;
        titles?: { levels: string; titles: Record<string, string> }[]; spellsKnown?: number[][];
        talentNote?: string; features?: { name: string; description: string }[]; talents?: { roll: string; effect: string; benefit?: 'extra-mastery' | 'attack' | 'casting' | 'choose-melee-ranged'; statIncrease?: ShadowdarkStat[]; duplicate?: 'reroll' }[]; castingProfile?: string; resources?: string[] }
    | { category: 'casting-profile'; ability: ShadowdarkStat }
    | { category: 'resource'; startingMaximum: number; reset: 'daily' | 'manual' }
    | { category: 'equipment'; slots: number; unitsPerSlot?: number; firstBackpackFree?: boolean;
        weapon?: { modes: 'melee' | 'ranged' | 'both'; damage: DamageDie; versatile?: DamageDie; finesse?: boolean; thrown?: boolean };
        armorClass?: { base: number; usesDexterity: boolean }; shieldBonus?: number;
        unit?: string; fuelType?: 'oil' | 'wax' | 'torch'; lightKind?: 'torch' | 'lantern' | 'candle'; capability?: 'light-source' | 'fuel' | 'weapon' | 'armor' | 'shield' | 'consumable' }
  );
}

export type ShadowdarkContentCategory = ShadowdarkContentSnapshot['definition']['category'];

export interface ShadowdarkContentResults {
  choiceLabels?: Record<string, string>;
  definitions: ShadowdarkContentSnapshot[];
  more: boolean;
  status: { id: string; state: 'available' | 'disabled' | 'unavailable' | 'different' }[];
}

export interface ShadowdarkCharacterData extends SheetChrome {
  characterName: string;
  playerName?: string;
  ancestry?: string;
  characterClass?: string;
  background?: string;
  alignment?: string;
  title?: string;
  deity?: string;
  languages?: string;
  weapons?: string;
  armor?: string;
  shield?: string;
  luckToken?: boolean;
  level?: number;
  xp?: number;
  ac?: number;
  stats?: { str?: number; dex?: number; con?: number; int?: number; wis?: number; cha?: number };
  hp?: { current?: number; maximum?: number };
  externalImport?: { adapter: 'shadowdarklings-v1'; original: string };
  advancement?: { level: number; previousXp: number; override: boolean }[];
  hpRecords?: ShadowdarkHpRecord[];
  generation?: {
    level: 0 | 1; method: 'guided' | 'random'; override?: boolean; identityRolls?: {category: string; face: number; id: string}[]; stats: number[][]; wealthDice: number[];
    gearCountDie?: number; gearDice: number[]; diceSource: 'physical' | 'digital' | 'mixed';
  };
  ancestryChoice?: 'ranged' | 'casting';
  resources?: { id: string; name: string; maximum: number; current: number; reset: 'daily' | 'manual' }[];
  mastery?: string[];
  travelAnimal?: { handler?: string; notes?: string; manualSlots?: number } & (
    { kind: 'companion'; pcInjuryProcedure?: boolean } |
    { kind: 'mount'; redSands?: { strengthModifier?: number; load: 'led' | 'ridden' | 'wagon' } }
  );
  gearCapacityBonus?: number;
  inventory?: ShadowdarkItem[];
  coins?: { gp?: number; sp?: number; cp?: number };
  talents?: ShadowdarkFeature[];
  abilities?: ShadowdarkFeature[];
  ancestryAbilities?: ShadowdarkFeature[];
  acquiredFeatures?: ShadowdarkFeature[];
  castingStat?: ShadowdarkStat;
  castingBonus?: number;
  spells?: ShadowdarkSpell[];
  contentSelections?: ShadowdarkContentSnapshot[];
  notes?: string;
}
