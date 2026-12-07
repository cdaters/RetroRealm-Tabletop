import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { rollDice } from '../utils/dice-parser';
import type { CombatState, CombatantEntry } from './initiativeState';

export type InitiativeSide = 'party' | 'opposition';
export type GroupRound = {
  encounter: string;
  policy: 'group' | 'chaos';
  first: InitiativeSide;
  turn: InitiativeSide;
  checks: Record<InitiativeSide, { tokenId: string; face: number; modifier: number; total: number }>;
};
const representative = z.object({
  tokenId: z.string().uuid(),
  face: z.number().int().min(1).max(20).optional(),
  modifier: z.number().int().min(-20).max(20),
}).strict();
const side = z.enum(['party', 'opposition']);
const checks = z.object({
  party: representative,
  opposition: representative,
  first: side.optional(),
}).strict();
export const groupStart = checks.extend({ policy: z.enum(['group', 'chaos']) }).strict();
export const groupNext = z.object({
  encounter: z.string().uuid(),
  round: z.number().int().positive(),
  turn: side,
  checks: checks.optional(),
}).strict();

export function sideOf(entry: CombatantEntry): InitiativeSide | undefined {
  if (entry.type === 'player') return 'party';
  if (entry.type === 'npc') return 'opposition';
  return undefined;
}

export class GroupInitiativeError extends Error {}

// SoloDark V1 p. 1. Each side checks once. On a tie ask the GM to
// adjudicate, or give the party the first turn as a deterministic default.
function rollChecks(state: CombatState, input: z.infer<typeof checks>) {
  const check = (side: InitiativeSide) => {
    const { tokenId, face: physical, modifier } = input[side];
    if (!state.combatants.some(entry => entry.tokenId === tokenId && sideOf(entry) === side)) {
      throw new GroupInitiativeError('Choose a combatant from each group.');
    }
    const face = physical ?? rollDice('1d20').total;
    return { tokenId, face, modifier, total: face + modifier };
  };
  const party = check('party');
  const opposition = check('opposition');
  const first: InitiativeSide = input.first ?? (party.total >= opposition.total ? 'party' : 'opposition');
  return { checks: { party, opposition }, first, turn: first };
}

export function startGroup(state: CombatState, input: z.infer<typeof groupStart>): CombatState {
  if (state.active) throw new GroupInitiativeError('End the current encounter before changing initiative.');
  return {
    ...state,
    active: true,
    round: 1,
    currentTokenId: null,
    group: { encounter: randomUUID(), policy: input.policy, ...rollChecks(state, input) },
  };
}

export function advanceGroup(state: CombatState, input: z.infer<typeof groupNext>): CombatState {
  const group = state.group;
  if (!group || !state.active || group.encounter !== input.encounter || state.round !== input.round || group.turn !== input.turn) {
    throw new GroupInitiativeError('That turn has already changed.');
  }
  if (!(['party', 'opposition'] as const).every(side => state.combatants.some(entry => sideOf(entry) === side))) {
    throw new GroupInitiativeError('Add a combatant to each group, or end the encounter.');
  }
  const completesRound = group.turn !== group.first;
  if (!completesRound) {
    if (input.checks) throw new GroupInitiativeError('Roll new checks at the start of the next round.');
    return { ...state, group: { ...group, turn: group.first === 'party' ? 'opposition' : 'party' } };
  }
  if (group.policy === 'chaos') {
    if (!input.checks) throw new GroupInitiativeError('Roll both groups for the next Chaos round.');
    return { ...state, round: state.round + 1, group: { ...group, ...rollChecks(state, input.checks) } };
  }
  if (input.checks) throw new GroupInitiativeError('Only Chaos Mode rerolls at the start of each round.');
  return { ...state, round: state.round + 1, group: { ...group, turn: group.first } };
}
