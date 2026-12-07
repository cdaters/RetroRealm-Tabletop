import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Select } from '@/components/ui/Input';
import { api } from '@/services/api';
import type { TreasureItem } from '@/types/treasure';

export default function MagicItemCatalog({ campaignId, item, change }: {
  campaignId: string; item: TreasureItem; change: (patch: Partial<TreasureItem>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selection, select] = useState('');
  const matches = useQuery({ queryKey: ['gm-magic-catalog', campaignId, query], enabled: open, gcTime: 0,
    queryFn: () => api.searchMagicItems(campaignId, query) });
  const selected = matches.data?.items.find(row => row.id === selection);
  return <div className="space-y-2">
    {item.magicSource && <p>{item.magicSource.id} · revision {item.magicSource.revision}{' '}
      <Button size="sm" variant="secondary" onClick={() => change({ magicSource: undefined })}>Use as custom item</Button></p>}
    <Button size="sm" variant="secondary" onClick={() => setOpen(!open)}>{open ? 'Close catalog' : 'Browse magic items'}</Button>
    {open && <>
      <Field label="Search by item or source">{p => <Input {...p} value={query} maxLength={160} onChange={e => {
        setQuery(e.target.value); select('');
      }} />}</Field>
      {matches.isError && <p role="alert">Could not load the magic-item catalog.</p>}
      {matches.data && (matches.data.items.length ? <>
        <Field label="Catalog item">{p => <Select {...p} value={selection} onChange={e => select(e.target.value)}>
          <option value="">Choose an item</option>{matches.data.items.map(row =>
            <option key={row.id} value={row.id}>{row.policy.identifiedName} · {row.source}</option>)}</Select>}</Field>
        {matches.data.more && <p>Narrow the search to see more items.</p>}
      </> : <p>No matching magic items in the enabled sources.</p>)}
      {selected && <>
        <p>{selected.appearance} · {selected.description}</p>
        <p className="whitespace-pre-wrap">{selected.properties}</p>
        {selected.wornAbility && <p>While equipped · {selected.wornAbility.stat.toUpperCase()} becomes {selected.wornAbility.score}
          {selected.wornAbility.afterIdentification && ' after identification'}.</p>}
        {selected.weaponEnhancement && <p>Equipped weapon · +{selected.weaponEnhancement.bonus} to attack and damage
          {selected.weaponEnhancement.afterIdentification && ' after identification'}. Base profile · {selected.weaponEnhancement.baseId} (revision {selected.weaponEnhancement.baseRevision}).</p>}
        <p>{selected.attribution}{selected.page && ' · p. ' + selected.page}</p>
        <Button size="sm" onClick={() => {
          change({ name: selected.appearance, notes: selected.description, gmProperties: selected.properties,
            magic: selected.policy, magicSource: { id: selected.id, revision: selected.revision } });
          setOpen(false);
        }}>Use this definition</Button>
      </>}
    </>}
  </div>;
}
