import type { ShadowdarkContentCategory } from './game-systems/shadowdark';

export interface BuilderEntry {
  id: string;
  name: string;
  category: ShadowdarkContentCategory;
  choiceOf?: string;
  choiceLabel?: string;
  revision: number;
  packVersion: number;
  packId: string;
  source: string;
  capability?: string;
  weaponMode?: string;
  tier?: number;
  lists?: string[];
  hitDie?: string;
  spellsKnown?: number[];
  advantage?: boolean;
  extraTalents?: number;
  guidance?: {
    randomRange?: [number, number];
    priceCp?: number;
    purchaseQuantity?: number;
    kitQuantity?: number;
    zeroRoll?: number;
    zeroQuantity?: number;
    randomArmor?: boolean;
    languageGroups?: { count: number; options: string[] }[];
    grantedSpellIds?: string[];
    requiresPatron?: boolean;
    requiresDeity?: boolean;
    deityAlignment?: string;
    startingSpellRolls?: { list: string; sides: number; face: number }[];
    startingLanguages?: string[];
    permittedWeapons?: string[];
    permittedArmor?: string[];
  };
}
