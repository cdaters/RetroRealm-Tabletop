export type Coins = { gp: number; sp: number; cp: number };
export type TreasureItem = { kind: 'valuable' | 'equipment' | 'magic-item' | 'other'; name: string; count: number; notes: string; gmProperties?: string; magic?: MagicPolicy; magicSource?: { id: string; revision: number }; source?: { id: string; revision: number } };
export interface TreasureContents {
  notes: string;
  coins: Coins;
  items: TreasureItem[];
  quality: 'poor' | 'normal' | 'fabulous' | 'legendary' | null;
}
export interface ParcelDraft { name: string; locationId: string | null; encounterId: string | null; contents: TreasureContents }
export interface TreasureParcel extends ParcelDraft { id: string; revision: number }
export interface TreasureWorkspace {
  characters: { id: string; name: string }[];
  treasureAwards: { requestId: string; createdAt: string; summary: AwardSummary }[];
  treasureParcels: TreasureParcel[];
  encounterGroups: { id: string; name: string }[];
  maps: { id: string; name: string; locations: { id: string; number: number; title: string }[] }[];
}
export interface TreasureReview {
  recipients: number; each: Coins; unassigned: Coins; items: TreasureItem[]; copperValue: number | null; xpEach: number | null;
}

export interface AwardPlan {
  id: string; revision: number; recipients: string[]; itemRecipients: (string | null)[]; remainderTo: string | null; xpOverride: number | null;
}
export interface AwardSummary {
  parcel: string;
  shares: { id: string; name: string; xp: number | null; coins: Coins; items: { name: string; quantity: number }[] }[];
  remainder: Coins;
}
export interface AwardReview { digest: string; summary: AwardSummary }

export interface MagicPolicy {
  armorModifier?: number | null;
  armorAfterIdentification?: boolean;
  identifiedName: string;
  maxCharges: number | null;
  recharge: string;
  requiresEquipped: boolean;
  consumable: boolean;
}
export interface AwardedMagicItem extends MagicPolicy {
  itemId: string;
  provenance?: Pick<MagicItemSource, 'source' | 'revision' | 'attribution' | 'page'> | null;
  publicName: string;
  identified: boolean;
  properties: string;
  remaining: number | null;
  revision: number;
}
export type MagicAction = 'identify' | 'activate' | 'recharge' | 'equip' | 'unequip' | 'transfer' | 'drop' | 'pickup';

export interface MagicItemSource {
  wornAbility?: { stat: import('./game-systems').ShadowdarkStat; score: number; afterIdentification?: boolean };
  weaponEnhancement?: { baseId: string; baseRevision: number; bonus: number; afterIdentification?: boolean };
  id: string;
  revision: number;
  appearance: string;
  description: string;
  properties: string;
  policy: MagicPolicy;
  source: string;
  packVersion: number;
  attribution: string;
  sourceVersion?: string;
  page?: number;
}
