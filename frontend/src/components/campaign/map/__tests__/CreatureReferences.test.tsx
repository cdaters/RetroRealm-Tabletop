import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GameSystem, TokenLayer, TokenType, type Token } from '@/types';
import CreatureReferences from '../CreatureReferences';

const creature: Token = {
  id: 'harbor', name: 'Harbor watch', type: TokenType.NPC, layer: TokenLayer.TOKEN,
  imageUrl: '', position: { x: 4, y: 2 }, size: { width: 1, height: 1 }, visible: true,
  controlledBy: null, rotation: 0, metadata: {}, disposition: null, showHpBar: false, initiative: null,
  characterId: null, hp: { current: 4, max: 5, temp: 0 }, conditions: [],
  statBlock: { ac: 10, speed: 'near', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } },
};

it('previews on a held modifier and follows the live token after pinning', () => {
  const props = { tokens: [creature], selectedId: creature.id, hoveredId: creature.id, system: GameSystem.SHADOWDARK, onRoll: vi.fn() };
  const { rerender } = render(<CreatureReferences {...props} />);
  expect(screen.queryByRole('region')).toBeNull();
  fireEvent.keyDown(window, { key: 'Meta', metaKey: true });
  expect(screen.getByRole('region', { name: creature.name })).toBeVisible();
  fireEvent.keyUp(window, { key: 'Meta' });
  expect(screen.queryByRole('region')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Pin stat block · Harbor watch' }));
  const panel = screen.getByRole('region', { name: creature.name });
  fireEvent.click(within(panel).getByRole('button', { name: 'Roll dice' }));
  expect(props.onRoll).toHaveBeenCalledWith(creature, expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }));
  rerender(<CreatureReferences {...props} tokens={[{ ...creature, characterId: 'rider', conditions: ['Dazed'] }]} />);
  expect(within(panel).getByText(/Dazed/)).toBeVisible();
  expect(within(panel).queryByRole('button', { name: 'Roll dice' })).toBeNull();
  rerender(<CreatureReferences {...props} tokens={[]} />);
  expect(screen.queryByRole('complementary')).toBeNull();
});
