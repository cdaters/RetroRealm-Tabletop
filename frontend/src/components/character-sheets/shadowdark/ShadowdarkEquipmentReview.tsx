import { useState } from 'react';
import type { ShadowdarkContentSnapshot, ShadowdarkItem } from '@/types/game-systems/shadowdark';
import { inventorySlots } from '@/utils/rules/shadowdark';
import Button from '../../ui/Button';
import { listIsFull } from '../ListLimitNote';

export function ShadowdarkEquipmentReview({ snapshot, rows, apply, cancel }: {
  snapshot: ShadowdarkContentSnapshot;
  rows: ShadowdarkItem[];
  apply: (index: number, item: ShadowdarkItem) => void;
  cancel: () => void;
}) {
  const [index, setIndex] = useState(-1);
  const [useCatalogSlots, setUseCatalogSlots] = useState(false);
  const old = rows[index];
  const def = snapshot.definition;
  if (def.category !== 'equipment') return null;
  const row = {
    ...old, name: old?.name || def.name, quantity: old ? old.quantity : 1,
    slots: useCatalogSlots ? undefined : old?.slots, equipment: snapshot,
  };
  const before = inventorySlots(rows);
  const after = inventorySlots(old ? rows.map((value, at) => at === index ? row : value) : [...rows, row]);
  const total = (slots: number[]) => slots.reduce((sum, n) => sum + n, 0);
  return <section aria-label="Review equipment" className="space-y-2 rounded border border-ink/20 p-3 text-sm">
    <h4 className="font-semibold">Review {def.name}</h4>
    <label className="block">Inventory entry
      <select className="input-cozy block w-full" value={index} onChange={e => { setIndex(Number(e.target.value)); setUseCatalogSlots(false); }}>
        <option value={-1}>Add a new stack</option>
        {rows.map((item, at) => <option key={item.itemId ?? at} value={at}>Link row {at + 1} · {item.name || 'Unnamed item'}</option>)}
      </select>
    </label>
    {old && <p>Keep the name, quantity and notes on this row.</p>}
    {old?.slots !== undefined && <label className="flex items-center gap-2"><input type="checkbox" checked={useCatalogSlots}
      onChange={e => setUseCatalogSlots(e.target.checked)} /> Replace the {old.slots}-slot override with the catalog rule</label>}
    <p>{def.slots} slots per {def.unitsPerSlot ?? 1} {def.unit ?? 'unit'}{def.firstBackpackFree && ' · first backpack free'}</p>
    <p aria-live="polite">Item slots {before[index] ?? 0} → {after[old ? index : rows.length]}. All equipment {total(before)} → {total(after)}.</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" disabled={!old && listIsFull(rows)} onClick={() => apply(old ? index : -1, row)}>{old ? 'Link this row' : 'Add stack'}</Button>
      <Button type="button" size="sm" variant="ghost" onClick={cancel}>Cancel selection</Button>
    </div>
  </section>;
}
