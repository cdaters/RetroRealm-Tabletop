import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ShadowdarkFields } from './ShadowdarkFields';

describe('Shadowdark gear and currency', () => {
  it.each([
    [0, 0],
    [99, 0],
    [100, 0],
    [101, 1],
    [199, 1],
    [200, 1],
    [201, 2],
  ])('counts %i carried coins as %i gear slots', (gp, slots) => {
    render(<ShadowdarkFields sheet={{ characterName: 'Crawler', coins: { gp } }} />);

    const coinDetail = slots > 0 ? ` (${slots} from coins)` : '';
    expect(screen.getByText(`${slots} / 10 gear slots used${coinDetail}`)).toBeInTheDocument();
  });

  it('sums coin denominations and preserves explicit inventory and capacity overrides', () => {
    render(<ShadowdarkFields sheet={{
      characterName: 'Crawler',
      stats: { str: 12 },
      gearCapacityBonus: 2,
      coins: { gp: 60, sp: 40, cp: 1 },
      inventory: [
        { name: 'Backpack', quantity: 1, slots: 0 },
        { name: 'Arrows', quantity: 20, slots: 1 },
        { name: 'Long weapon', quantity: 1, slots: 2 },
        { name: 'Torch', quantity: 2 },
      ],
    }} />);

    expect(screen.getByText('6 / 14 gear slots used (1 from coins)')).toBeInTheDocument();
  });
});

describe('Shadowdark shared sheet sections', () => {
  it('uses the saved ability score and only offers checks to a permitted viewer', () => {
    const sheet = { characterName: 'Caster', stats: { str: 12, wis: 16 } };
    const onControlledCheck = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(<ShadowdarkFields sheet={sheet} section="overview" />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    rerender(<ShadowdarkFields sheet={sheet} section="overview" onControlledCheck={onControlledCheck} />);
    fireEvent.click(screen.getByRole('button', { name: 'Wisdom check +3' }));
    expect(onControlledCheck).toHaveBeenCalledWith('wis');
  });

  it('moves a legacy talent only on an explicit choice and retains its original notes', () => {
    const original = { name: 'Workshop hallmark', notes: 'Manual benefit already recorded.' };
    const update = vi.fn();
    render(<ShadowdarkFields sheet={{ characterName: 'Crawler', talents: [original] }} section="features" update={update} />);
    expect(update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Move feature'), { target: { value: 'ancestryAbilities' } });
    expect(update).toHaveBeenCalledWith({ talents: [], ancestryAbilities: [original] });
  });
});

it('keeps a custom title until the editor explicitly applies a title from the matching recorded class', () => {
  const update = vi.fn();
  const sheet = { characterName: 'Crawler', characterClass: 'Artisan', level: 1, alignment: 'Neutral', title: 'Custom',
    contentSelections: [{ schemaVersion: 1 as const, packId: 'workshop', packVersion: 1, source: 'Workshop', attribution: 'Synthetic',
      definition: { name: 'Artisan', id: 'workshop:class:artisan', category: 'class' as const, revision: 1,
        titles: [{ levels: '1-2', titles: { Neutral: 'Glassblower' } }] } }] };
  const { rerender } = render(<ShadowdarkFields sheet={sheet} section="overview" update={update} />);
  expect(screen.getByLabelText('Title')).toHaveValue('Custom');
  expect(update).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Use class title · Glassblower' }));
  expect(update).toHaveBeenCalledWith({ title: 'Glassblower' });
  rerender(<ShadowdarkFields sheet={{ ...sheet, characterClass: 'Custom' }} section="overview" update={update} />);
  expect(screen.queryByRole('button', { name: /Use class title/ })).not.toBeInTheDocument();
});

it('keeps mount cargo separate and counts one rider or one wagon under the optional Red Sands rules', () => {
  const inventory = [{ name: 'Feed', slots: 3 }];
  const mount = { characterName: 'Pack horse', inventory, stats: { str: 18 }, gearCapacityBonus: 12 };
  const { rerender } = render(<ShadowdarkFields sheet={{ ...mount, travelAnimal: { kind: 'mount',
    redSands: { strengthModifier: 3, load: 'ridden' } } }} />);
  expect(screen.getByText('13 / 15 gear slots used (10 for rider and carried gear)')).toBeInTheDocument();
  rerender(<ShadowdarkFields sheet={{ ...mount, travelAnimal: { kind: 'mount', redSands: { strengthModifier: 3, load: 'wagon' } } }} />);
  expect(screen.getByText('3 / 30 gear slots used')).toBeInTheDocument();
  rerender(<ShadowdarkFields sheet={{ ...mount, travelAnimal: { kind: 'companion', manualSlots: 4 } }} />);
  expect(screen.getByText('3 / 4 gear slots used')).toBeInTheDocument();
  rerender(<ShadowdarkFields sheet={mount} />);
  expect(screen.getByText('3 / 30 gear slots used')).toBeInTheDocument();
});
