import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { ShadowdarkContentSnapshot } from '@/types/game-systems/shadowdark';
import { ShadowdarkEquipmentReview } from './ShadowdarkEquipmentReview';

const snapshot: ShadowdarkContentSnapshot = {
  schemaVersion: 1, source: 'Workshop', attribution: 'Synthetic', packVersion: 1, packId: 'workshop',
  definition: { category: 'equipment', id: 'workshop:equipment:bead', revision: 1, name: 'Glass bead', slots: 1, unitsPerSlot: 5 },
};
const legacy = { name: 'Blue beads', quantity: 7, slots: 0, notes: 'From the workshop.' };

it('requires explicit adoption and a separate choice to replace a manual override', () => {
  const apply = vi.fn();
  render(<ShadowdarkEquipmentReview snapshot={snapshot} rows={[legacy]} apply={apply} cancel={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('Inventory entry'), { target: { value: '0' } });
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Link this row'));
  expect(apply).toHaveBeenCalledWith(0, { ...legacy, equipment: snapshot });
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByText('Item slots 0 → 2. All equipment 0 → 2.')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Link this row'));
  expect(apply).toHaveBeenCalledWith(0, { ...legacy, slots: undefined, equipment: snapshot });
});

it('can cancel or add a separate stack without changing existing inventory', () => {
  const apply = vi.fn(), cancel = vi.fn();
  render(<ShadowdarkEquipmentReview snapshot={snapshot} rows={[legacy]} apply={apply} cancel={cancel} />);
  fireEvent.click(screen.getByText('Cancel selection'));
  expect(cancel).toHaveBeenCalledOnce();
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Add stack'));
  expect(apply).toHaveBeenCalledWith(-1, { name: 'Glass bead', quantity: 1, equipment: snapshot, slots: undefined });
});
