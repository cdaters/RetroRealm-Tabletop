import { advanceGroup, groupNext, startGroup } from '../groupInitiative';
import { type CombatantEntry, type CombatState, projectCombatState, withoutCombatants } from '../initiativeState';

function entry(id: string, type: CombatantEntry['type']): CombatantEntry {
  return { tokenId: id, type, mapId: 'map', name: id, imageUrl: '', initiative: null, hp: null, disposition: null, characterId: null };
}
const party = entry('hero', 'player');
const enemy = entry('hidden', 'npc');
const state: CombatState = { combatants: [party, enemy], round: 0, active: false, currentTokenId: null };
const checks = { party: { tokenId: 'hero', modifier: 2, face: 11 }, opposition: { tokenId: 'hidden', modifier: -1, face: 12 } };
const expected = (s: CombatState) => ({ encounter: s.group!.encounter, round: s.round, turn: s.group!.turn });

it('changes sides and counts each completed round only once', () => {
  const first = startGroup(state, { ...checks, policy: 'group' });
  expect(first.group?.checks.party.total).toBe(13);
  expect(first.group?.turn).toBe('party');
  const second = advanceGroup(first, expected(first));
  expect(second.round).toBe(1);
  expect(second.group?.turn).toBe('opposition');
  expect(() => advanceGroup(second, expected(first))).toThrow(/already changed/);
  const next = advanceGroup(second, expected(second));
  expect(next.round).toBe(2);
  expect(next.group?.turn).toBe('party');
  expect(() => advanceGroup(next, expected(second))).toThrow(/already changed/);
});
it('requires new Chaos checks only after both turns and supports a GM ruling', () => {
  const first = startGroup(state, { ...checks, policy: 'chaos' });
  expect(() => advanceGroup(first, { ...expected(first), checks })).toThrow(/next round/);
  const second = advanceGroup(first, expected(first));
  expect(() => advanceGroup(second, expected(second))).toThrow(/Chaos round/);
  const next = advanceGroup(second, { ...expected(second), checks: { ...checks, first: 'opposition' } });
  expect(next.group?.turn).toBe('opposition');
  expect(next.round).toBe(2);
  expect(next.group?.encounter).toBe(first.group?.encounter);
  expect(next.combatants).toEqual(state.combatants);
});
it('makes removing a representative independent of round advancement and hides private checks', () => {
  const first = startGroup(state, { ...checks, policy: 'chaos', first: 'opposition' });
  const withoutEnemy = withoutCombatants(first, entry => entry.tokenId === 'hidden')!;
  expect(withoutEnemy.round).toBe(first.round);
  expect(() => advanceGroup(withoutEnemy, expected(first))).toThrow(/each group/);
  expect(() => startGroup(state, { ...checks, policy: 'group', party: { tokenId: 'hidden', modifier: 0 } })).toThrow(/each group/);
  const visible = new Map([['hero', { id: 'hero', name: 'Hero', type: 'player' as const, imageUrl: '' }]]);
  const view = projectCombatState(first, visible, false);
  expect(view.group).toBeUndefined();
  expect(view.groupTurn).toBeUndefined();
  expect(JSON.stringify(view)).not.toContain('hidden');
  expect(groupNext.safeParse({ ...expected(first), checks: { ...checks, party: { ...checks.party, face: 21 } } }).success).toBe(false);
});
