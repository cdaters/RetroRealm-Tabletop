import type { RollResult } from '@/utils/dice-parser';

type Receipt = { commandId: string; revision: number };
export type SoloLuckAction =
  | { action: 'party'; enabled: boolean; party: string[]; newCharacters: string[] }
  | { action: 'adjust'; delta: number; reason: string }
  | { action: 'roll'; characterId: string; label: string; expression: string; faces?: number[] }
  | { action: 'reroll'; rollId: string; faces?: number[] }
;
export type SoloLuckCommand = Receipt & SoloLuckAction;

export interface SoloLuckState {
  enabled: boolean;
  revision: number;
  balance: number;
  party: string[];
  starts: string[];
  latestRoll: string | null;
  characters: {
    id: string; name: string; level?: number; ac?: number;
    hp?: { current?: number; maximum?: number };
    inventory?: { name: string; quantity: number }[];
    conditions?: string[];
    lights?: { name: string; remainingRounds?: number; remainingMs?: number; covered: boolean }[];
  }[];
  events: {
    commandId: string;
    kind: SoloLuckCommand['action'];
    recordedAt: string;
    detail: { balance: number; reason?: string; character?: string; label?: string;
      result?: RollResult; method?: 'physical' | 'digital'; earned?: boolean; spent?: boolean };
  }[];
}
