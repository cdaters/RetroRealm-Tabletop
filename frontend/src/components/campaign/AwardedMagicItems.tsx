import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { api } from '@/services/api';
import { apiErrorText } from '@/utils/errors';
import type { AwardedMagicItem, MagicAction, MagicPolicy, TreasureItem, TreasureWorkspace } from '@/types/treasure';

export function MagicItemPreparation({ item, onChange }: { item: TreasureItem; onChange: (value?: MagicPolicy) => void }) {
  const policy = item.magic;
  return <section className="space-y-2">
    <label><input type="checkbox" checked={!!policy} onChange={e => onChange(e.target.checked ? {
      identifiedName: item.name, maxCharges: null, recharge: '', requiresEquipped: false, consumable: false,
    } : undefined)} /> Track each awarded copy</label>
    {policy && <>
      <Field label="AC adjustment while equipped">{p => <Select {...p} value={policy.armorModifier ?? ''}
        onChange={e => onChange({ ...policy, armorModifier: e.target.value ? Number(e.target.value) : undefined,
          armorAfterIdentification: e.target.value ? policy.armorAfterIdentification : undefined })}>
        <option value="">Manual or none</option>
        {[-3, -2, -1, 1, 2, 3].map(n => <option key={n} value={n}>{n > 0 ? '+' : ''}{n}</option>)}
      </Select>}</Field>
      {policy.armorModifier && <label className="block"><input type="checkbox" checked={!!policy.armorAfterIdentification}
        onChange={e => onChange({ ...policy, armorAfterIdentification: e.target.checked })} /> Apply AC adjustment only after identification</label>}
      <Field label="Identified name">{p => <Input {...p} value={policy.identifiedName} maxLength={160}
        onChange={e => onChange({ ...policy, identifiedName: e.target.value })} />}</Field>
      <label className="block"><input type="checkbox" checked={policy.requiresEquipped}
        onChange={e => onChange({ ...policy, requiresEquipped: e.target.checked })} /> Must be equipped to activate</label>
      <label className="block"><input type="checkbox" checked={policy.consumable}
        onChange={e => onChange({ ...policy, consumable: e.target.checked, maxCharges: null, recharge: '' })} /> Consume on activation</label>
      {!policy.consumable && <Field label="Starting charges (leave blank for unlimited use)">{p => <Input {...p} type="number"
        min={1} max={999} value={policy.maxCharges ?? ''} onChange={e => onChange({ ...policy,
          maxCharges: e.target.value ? Number(e.target.value) : null, recharge: e.target.value ? policy.recharge : '' })} />}</Field>}
      {policy.maxCharges !== null && <Field label="Procedure for a full recharge (optional)">{p => <Textarea {...p}
        maxLength={4000} value={policy.recharge} onChange={e => onChange({ ...policy, recharge: e.target.value })} />}</Field>}
    </>}
  </section>;
}

type Characters = TreasureWorkspace['characters'];
type Maps = TreasureWorkspace['maps'];

function RoomOptions({ maps }: { maps: Maps }) {
  return <>{maps.map(map => <optgroup key={map.id} label={map.name}>{map.locations.map(room =>
    <option key={room.id} value={room.id}>{room.number}. {room.title}</option>)}</optgroup>)}</>;
}

export function AwardedMagicItems({ campaignId, characters, maps }: { campaignId: string; characters: Characters; maps: Maps }) {
  const [holder, setHolder] = useState('');
  return <details><summary>Manage awarded magic items</summary>
    <Field label="Item holder">{p => <Select {...p} value={holder} onChange={e => setHolder(e.target.value)}>
      <option value="">Choose a character</option>{characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
    </Select>}</Field>
    {holder && <HeldItems key={holder} campaignId={campaignId} holder={holder} characters={characters} maps={maps} />}
    {holder && <GroundItems key={campaignId + holder} campaignId={campaignId} holder={holder} maps={maps} />}
  </details>;
}

function HeldItems({ campaignId, holder, characters, maps }: { campaignId: string; holder: string; characters: Characters; maps: Maps }) {
  const client = useQueryClient();
  const list = useQuery({ queryKey: ['awarded-magic-items', campaignId, holder], gcTime: 0,
    queryFn: () => api.awardedMagicItems(campaignId, holder) });
  if (list.isError) return <p role="alert">Could not load the awarded items.</p>;
  if (!list.data) return <p role="status">Loading items…</p>;
  if (!list.data.length) return <p>No tracked magic items on this sheet.</p>;
  return <>{list.data.map(item => <ItemControl key={item.itemId} item={item} maps={maps} recipients={characters.filter(c => c.id !== holder)}
    onApply={async (action, recipient, room) => {
      try { await api.useMagicItem(campaignId, holder, item.itemId, item.revision, action, recipient, room); }
      finally { await list.refetch(); await client.invalidateQueries({ queryKey: ['dropped-magic-items', campaignId] }); }
    }} />)}</>;
}

function ItemControl({ item, recipients, maps, onApply }: { item: AwardedMagicItem; recipients: Characters; maps: Maps;
  onApply: (action: MagicAction, recipient?: string, room?: string) => Promise<void> }) {
  const [action, setAction] = useState<MagicAction | ''>('');
  const [recipient, setRecipient] = useState('');
  const [room, setRoom] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function apply() {
    if (!action) return;
    setBusy(true); setMessage('');
    try {
      await onApply(action, action === 'transfer' ? recipient : undefined, action === 'drop' ? room : undefined);
      setMessage('Item updated.'); setAction('');
    } catch (error) { setMessage(apiErrorText(error) ?? 'Could not update the item. Review its current state.'); }
    finally { setBusy(false); }
  }
  return <fieldset className="my-2 space-y-2 rounded border p-2" disabled={busy}>
    <legend>{item.publicName} · {item.itemId.slice(-8)}</legend>
    <p>{item.identifiedName} · {item.identified ? 'Identified' : 'Unidentified'}</p>
    {item.provenance && <p>{item.provenance.source}{item.provenance.page && ' · p. ' + item.provenance.page} · revision {item.provenance.revision}</p>}
    {item.armorModifier && <p>Equipped AC adjustment · {item.armorModifier > 0 ? '+' : ''}{item.armorModifier}
      {item.armorAfterIdentification && ' · after identification'}</p>}
    {item.properties && <p className="whitespace-pre-wrap">{item.properties}</p>}
    {item.remaining !== null && <p>{item.remaining} of {item.maxCharges} charges</p>}
    {item.recharge && <p>Recharge procedure · {item.recharge}</p>}
    <Field label="Item action">{p => <Select {...p} value={action} onChange={e => { setAction(e.target.value as MagicAction | ''); setMessage(''); }}>
      <option value="">Choose an action</option>
      {!item.identified && <option value="identify">Reveal name and properties on the sheet</option>}
      <option value="equip">Equip</option><option value="unequip">Unequip</option>
      {item.remaining !== 0 && <option value="activate">{item.consumable ? 'Consume this copy' : item.remaining !== null ? 'Activate and spend one charge' : 'Activate'}</option>}
      {item.recharge && item.remaining !== item.maxCharges && <option value="recharge">Procedure completed — restore all charges</option>}
      {maps.length > 0 && <option value="drop">Leave in a keyed room</option>}
      {recipients.length > 0 && <option value="transfer">Give to another character</option>}
    </Select>}</Field>
    {action === 'transfer' && <Field label="Give item to">{p => <Select {...p} value={recipient} onChange={e => setRecipient(e.target.value)}>
      <option value="">Choose a recipient</option>{recipients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>}
    {action === 'drop' && <Field label="Leave item in">{p => <Select {...p} value={room} onChange={e => setRoom(e.target.value)}>
      <option value="">Choose a room</option><RoomOptions maps={maps} /></Select>}</Field>}
    {action && <Button size="sm" disabled={action === 'transfer' && !recipient || action === 'drop' && !room} onClick={() => void apply()}>Confirm item action</Button>}
    {message && <p role="status">{message}</p>}
  </fieldset>;
}

function GroundItems({ campaignId, holder, maps }: { campaignId: string; holder: string; maps: Maps }) {
  const client = useQueryClient();
  const [room, setRoom] = useState('');
  const [after, setAfter] = useState<string>();
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const list = useQuery({ queryKey: ['dropped-magic-items', campaignId, room, after], enabled: !!room, gcTime: 0,
    queryFn: () => api.droppedMagicItems(campaignId, room, after) });
  const item = list.data?.items.find(row => row.itemId === chosen);
  async function pickup() {
    if (!item) return;
    setBusy(true); setMessage('');
    try {
      await api.useMagicItem(campaignId, holder, item.itemId, item.revision, 'pickup');
      setChosen(''); setMessage('Item picked up.');
    } catch (error) { setMessage(apiErrorText(error) ?? 'Could not pick up the item.'); }
    finally {
      await Promise.all([list.refetch(), client.invalidateQueries({ queryKey: ['awarded-magic-items', campaignId, holder] })]);
      setBusy(false);
    }
  }
  return <fieldset className="space-y-2 border-t pt-2" disabled={busy}><legend>Pick up a dropped magic item</legend>
    <Field label="Search room">{p => <Select {...p} value={room} onChange={e => {
      setRoom(e.target.value); setAfter(undefined); setChosen(''); setMessage('');
    }}><option value="">Choose a room</option><RoomOptions maps={maps} /><option value="unlinked">Removed rooms</option></Select>}</Field>
    {list.isError && <p role="alert">Could not load items in this room.</p>}
    {list.data && (list.data.items.length ? <Field label="Dropped item">{p => <Select {...p} value={chosen} onChange={e => setChosen(e.target.value)}>
      <option value="">Choose an item</option>{list.data.items.map(row => <option key={row.itemId} value={row.itemId}>
        {row.identified ? row.identifiedName : row.publicName} · {row.itemId.slice(-8)}</option>)}</Select>}</Field> : <p>No dropped items on this page.</p>)}
    {list.data?.more && <Button size="sm" variant="secondary" onClick={() => { setAfter(list.data.items[list.data.items.length - 1].itemId); setChosen(''); }}>Next items</Button>}
    {after && <Button size="sm" variant="secondary" onClick={() => { setAfter(undefined); setChosen(''); }}>First items</Button>}
    {item && <Button size="sm" onClick={() => void pickup()}>Confirm pickup</Button>}
    {message && <p role="status">{message}</p>}
  </fieldset>;
}
