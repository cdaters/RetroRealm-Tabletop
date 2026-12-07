import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import type { ShadowdarkCharacterData as Sheet, ShadowdarkContentSnapshot as Snapshot } from '@/types/game-systems/shadowdark';
import { ShadowdarkAcquisition, ShadowdarkHpReview } from './ShadowdarkAdvancement';
import { ShadowdarkCasting } from './ShadowdarkCasting';
import { ShadowdarkWeapons } from './ShadowdarkWeapons';

const common = { schemaVersion: 1 as const, source: 'Test workshop', packId: 'workshop', packVersion: 1, attribution: 'Synthetic' };
const snapshot = (definition: Snapshot['definition']): Snapshot => ({ ...common, definition });
const ancestry = snapshot({ id: 'workshop:ancestry:maker', name: 'Maker', category: 'ancestry', revision: 1, startingHpBonus: 2, hitDieAdvantage: true, extraStartingTalents: 1 });
const profession = snapshot({ id: 'workshop:class:glazier', name: 'Glazier', category: 'class', revision: 1, hitDie: 'd8', weaponMastery: true,
  resources: ['workshop:resource:reserve'], talents: [{ roll: '2-6', effect: 'Choose an ability', statIncrease: ['str','dex'] }, { roll: '7-12', effect: 'Bonus to hit', benefit: 'attack' }] });
const sheet: Sheet = { characterName: 'Pip', level: 1, ancestry: 'Maker', characterClass: 'Glazier', contentSelections: [ancestry, profession],
  hp: { current: 2, maximum: 10 }, stats: { str: 12, con: 16 }, talents: [{ name: 'Handwritten talent', notes: 'Keep these notes.' }] };

it('links the raw roll to an existing talent with an optional, explicit stat increase', () => {
  const update = vi.fn();
  function Harness() {
    const [data, setData] = useState(sheet);
    return <ShadowdarkAcquisition sheet={data} update={patch => { update(patch); setData({ ...data, ...patch }); }} />;
  }
  render(<Harness />);
  const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fill('First talent die','1'); fill('Second talent die','2'); fill('Talent ability','str'); fill('Talent entry','0');
  fireEvent.click(screen.getByText('Record talent roll'));
  expect(update.mock.lastCall?.[0]).not.toHaveProperty('stats');
  expect(update.mock.lastCall?.[0].talents[0]).toMatchObject({ name: 'Handwritten talent', notes: 'Keep these notes.', talentRoll: { level: 1, dice: [1,2], choice: 'str' } });
  fill('First talent die','2'); fill('Second talent die','3'); fill('Talent ability','str');
  fireEvent.click(screen.getByRole('checkbox')); fireEvent.click(screen.getByText('Record talent roll'));
  expect(update.mock.lastCall?.[0]).toMatchObject({ stats: { str: 14 } });
  expect(update.mock.lastCall?.[0].talents[1].talentRoll.statChange).toEqual({ stat: 'str', before: 12, after: 14 });
  expect(screen.getByText(/2\/2 at level 1/)).toBeInTheDocument();
});

it('replaces maximum HP while preserving injuries and recording the raw dice', () => {
  const update = vi.fn();
  render(<ShadowdarkHpReview sheet={sheet} update={update} />);
  fireEvent.change(screen.getByLabelText('Hit die (d8)'), { target: { value: '2' } });
  expect(screen.getByText('Record roll and replace maximum')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Second hit die (advantage)'), { target: { value: '5' } });
  fireEvent.click(screen.getByText('Record roll and replace maximum'));
  expect(update.mock.lastCall?.[0]).toMatchObject({ hp: { current: 2, maximum: 10 }, hpRecords: [{ rolls: [2,5], baseline: 0, ancestryBonus: 2, maximum: 10 }] });
});

it('only offers weapon rolls through the supplied authorized callback', () => {
  const tool = snapshot({ category: 'equipment', capability: 'weapon', id: 'workshop:equipment:mallet', revision: 1, name: 'Mallet', slots: 1, weapon: { modes: 'melee', damage: '1d6' } });
  const data = { ...sheet, mastery: [tool.definition.id], inventory: [{ itemId: 'row', equipped: true, equipment: tool }] };
  const { rerender } = render(<ShadowdarkWeapons sheet={data} />);
  expect(screen.queryByRole('button')).toBeNull();
  const roll = vi.fn();
  rerender(<ShadowdarkWeapons sheet={data} onRoll={roll} />);
  fireEvent.click(screen.getByRole('button',{ name: 'Attack 1d20+2' }));
  expect(roll).toHaveBeenCalledWith('1d20+2','Mallet · Attack');
  expect(screen.getByRole('button',{ name: 'Damage 1d6+1' })).not.toHaveAttribute('data-roll');
});

it('spends a recorded resource, honors its maximum, and resets only on request', () => {
  const resource = snapshot({ id: 'workshop:resource:reserve', name: 'Reserve', category: 'resource', revision: 1, startingMaximum: 3, reset: 'daily' });
  function Harness() {
    const [data, setData] = useState<Sheet>({ ...sheet, contentSelections: [profession, resource] });
    return <ShadowdarkCasting sheet={data} update={patch => setData({ ...data, ...patch })} />;
  }
  render(<Harness />);
  fireEvent.click(screen.getByText('Track Reserve'));
  for (let i = 0; i < 3; i++) fireEvent.click(screen.getByText('Spend one use'));
  expect(screen.getByText('Spend one use')).toBeDisabled();
  fireEvent.click(screen.getByText('Restore daily uses'));
  expect(screen.getByText('Reserve · 3 / 3')).toBeInTheDocument();
});

it('applies a physical weapon adjustment only to the selected copy for attack and damage', () => {
  const equipment = snapshot({ category: 'equipment', capability: 'weapon', id: 'workshop:equipment:mallet', revision: 1,
    name: 'Mallet', slots: 1, weapon: { modes: 'melee', damage: '1d6' } });
  const data = { ...sheet, inventory: ['ordinary', 'enhanced', 'spare'].map(itemId => ({ itemId, equipped: true, equipment })) };
  const roll = vi.fn();
  render(<ShadowdarkWeapons sheet={data} weaponBonuses={{enhanced: 2}} onRoll={roll} />);
  const attacks = screen.getAllByRole('button', {name: /^Attack /});
  const damage = screen.getAllByRole('button', {name: /^Damage /});
  for (let i = 0; i < 3; i++) { fireEvent.click(attacks[i]); fireEvent.click(damage[i]); }
  expect(roll.mock.calls).toEqual([
    ['1d20+1','Mallet · ordinary · Attack'],['1d6','Mallet · ordinary · Damage'],
    ['1d20+3','Mallet · enhanced · Attack'],['1d6+2','Mallet · enhanced · Damage'],
    ['1d20+1','Mallet · spare · Attack'],['1d6','Mallet · spare · Damage'],
  ]);
});
