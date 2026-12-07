import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TokenLayer, TokenType, type Token } from '@/types';
import type { MapLocation } from '@/types/mapLocations';
import EncounterFromTokens from '../EncounterFromTokens';
import RoomReferences, { readRoomReferences } from '../RoomReferences';

afterEach(() => localStorage.clear());

it('recovers a bounded list of unique room IDs only from the requested preference', () => {
  const ids = Array.from({ length: 5 }, () => crypto.randomUUID());
  localStorage.setItem('gm-a', JSON.stringify([ids[0], ids[0], 'secret'.repeat(6), ...ids.slice(1)]));
  localStorage.setItem('gm-b', 'damaged');
  expect(readRoomReferences('gm-a')).toEqual(ids.slice(0, 4));
  expect(readRoomReferences('gm-b')).toEqual([]);
});

const room: MapLocation = {
  id: 'room-a', number: 1, revision: 1, x: 0, y: 0, title: 'Ember gate', published: null,
  details: { description: 'A copper gate', readAloud: '', notes: '', hazards: '', traps: '',
    secrets: 'A hollow hinge', encounters: '', treasure: '', status: 'prepared', artworkId: null,
    relatedIds: [], document: null },
};

it('shows current room text on refresh and addresses each pin independently', () => {
  const onOpen = vi.fn(), onClose = vi.fn();
  const props = { onOpen, onClose, editing: false };
  const other = { ...room, id: 'room-b', number: 2, title: 'The stairs' };
  const view = render(<RoomReferences {...props} rooms={[room, other]} />);
  const card = screen.getByRole('region', { name: 'Pinned location 2, The stairs' });
  fireEvent.click(within(card).getByRole('button', { name: 'Edit location' }));
  expect(onOpen).toHaveBeenCalledWith(other);
  fireEvent.click(within(card).getByRole('button', { name: 'Unpin' }));
  expect(onClose).toHaveBeenCalledWith(other.id);
  view.rerender(<RoomReferences {...props} editing rooms={[{ ...room, title: 'Open gate' }]} />);
  expect(screen.queryByText('The stairs')).toBeNull();
  expect(screen.getByRole('region', { name: 'Pinned location 1, Open gate' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Edit location' })).toBeDisabled();
});

const token: Token = {
  id: 'A', name: 'Guard', type: TokenType.NPC, layer: TokenLayer.TOKEN, creatureTemplateId: 'watch',
  imageUrl: '', position: { x: 5, y: 3 }, size: { width: 1, height: 1 }, visible: true,
  controlledBy: null, rotation: 0, metadata: {}, disposition: null, showHpBar: false,
  initiative: null, characterId: null, hp: null, conditions: [],
};

it('prepares named copies by identity and relative grid square, preserving hidden placement', () => {
  const choose = vi.fn(), visibility = vi.fn();
  render(<EncounterFromTokens tokens={[token, { ...token, id: 'B', visible: false, position: { x: 3.5, y: 8 } },
    { ...token, id: 'C', characterId: 'private-sheet' }, { ...token, id: 'D', creatureTemplateId: null }]} onChoose={choose} onVisibility={visibility} />);
  fireEvent.click(screen.getByText('Prepare a group from map creatures'));
  const options = screen.getAllByRole('checkbox');
  expect(options).toHaveLength(3);
  options.slice(0, 2).forEach(box => fireEvent.click(box));
  fireEvent.click(screen.getByRole('button', { name: 'Reveal selected' }));
  expect(visibility).toHaveBeenCalledWith(['A', 'B'], true);
  expect(choose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Review selected formation' }));
  expect(choose).toHaveBeenCalledWith([
    { kind: 'creature', sourceId: 'watch', name: 'Guard', hidden: false, quantity: '1', offset: { x: 2, y: 0 } },
    { kind: 'creature', sourceId: 'watch', name: 'Guard', hidden: true, quantity: '1', offset: { x: 0, y: 5 } },
  ], { x: 3, y: 3 });
});
