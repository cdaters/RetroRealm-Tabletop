import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { it, expect, vi } from 'vitest';
import TreasureParcels from '../TreasureParcels';
import { queryClient } from '@/lib/queryClient';
import { api } from '@/services/api';
import type { TreasureWorkspace } from '@/types/treasure';

it('follows selected sheets until the GM enters a paper count and can follow them again', async () => {
  const parcel = { id: 'parcel', campaignId: 'campaign', revision: 1, name: 'Workshop tools', locationId: null,
    encounterId: null, contents: { notes: '', coins: { gp: 1, sp: 2, cp: 3 }, quality: null, items: [] } };
  const workspace: TreasureWorkspace = { treasureParcels: [parcel], treasureAwards: [], maps: [], encounterGroups: [],
    characters: [{ id: 'a', name: 'Ash' }, { id: 'b', name: 'Birch' }] };
  const load = vi.spyOn(api, 'treasureParcels').mockResolvedValue(workspace);
  try {
    render(<QueryClientProvider client={queryClient}><TreasureParcels campaignId="worksheet-fixture" shadowdark /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Treasure parcels' }));
    await screen.findByRole('option', { name: parcel.name });
    fireEvent.change(screen.getByLabelText('Prepared parcel'), { target: { value: parcel.id } });
    fireEvent.click(screen.getByText('Award to character sheets'));
    const count = screen.getByLabelText('Paper worksheet party size');
    fireEvent.click(screen.getByLabelText('Ash'));
    fireEvent.click(screen.getByLabelText('Birch'));
    expect(count).toHaveValue(2);
    fireEvent.change(count, { target: { value: '4' } });
    fireEvent.click(screen.getByLabelText('Ash'));
    expect(count).toHaveValue(4);
    fireEvent.click(screen.getByRole('button', { name: 'Use selected sheet count' }));
    expect(count).toHaveValue(1);
    expect(screen.getByLabelText('Ash')).not.toBeChecked();
    expect(screen.getByLabelText('Birch')).toBeChecked();
  } finally { load.mockRestore(); queryClient.removeQueries({ queryKey: ['treasure-parcels', 'worksheet-fixture'] }); }
});
