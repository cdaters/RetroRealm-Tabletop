export interface GearLightView {
  characterVersion: string; independent: boolean; itemSlots: number; serverTime: number;
  supplies: { itemId: string; name: string; quantity: number; kind: string }[];
  sources: { id: string; name: string; kind: string; held: boolean; revision: number; enabled: boolean; lit: boolean;
    radiusSquares?: number; sharedClock?: boolean; position?: { x: number; y: number; plane: string }; clockRevision?: number; deadline?: number | null; remainingMs: number; remainingRounds?: number }[];
  recipients: { id: string; name: string }[];
}
export type GearLightAction = 'light' | 'cover' | 'uncover' | 'douse' | 'drop' | 'pickup' | 'transfer' | 'discard' | 'stow' | 'refuel' | 'relight';
export interface GearLightCommand {
  action: GearLightAction; commandId: string; tokenId: string; characterVersion: string;
  itemId?: string; sourceId?: string; revision?: number; clockRevision?: number;
  mode?: 'shared' | 'independent'; oilItemId?: string; targetTokenId?: string;
}
