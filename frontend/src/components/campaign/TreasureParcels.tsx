import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { api } from '@/services/api';
import { apiErrorText } from '@/utils/errors';
import { queryClient } from '@/lib/queryClient';
import { randomId } from '@/utils/uuid';
import RandomTables from './RandomTables';
import MagicItemCatalog from './MagicItemCatalog';
import { MagicItemPreparation, AwardedMagicItems } from './AwardedMagicItems';
import TreasureAwardHistory from './TreasureAwardHistory';
import TreasureAwardForm from './TreasureAwardForm';
import type { Coins, ParcelDraft, TreasureContents, TreasureItem, TreasureReview } from '@/types/treasure';

const blank = (): ParcelDraft => ({ name: '', locationId: null, encounterId: null,
  contents: { notes: '', coins: { gp: 0, sp: 0, cp: 0 }, quality: null, items: [] } });
const kinds = { valuable: 'Valuable object', equipment: 'Equipment', 'magic-item': 'Magic item', other: 'Other' };
const metals = ['gp', 'sp', 'cp'] as const;
const coinText = (coins: Coins) => metals.map(m => coins[m] + ' ' + m).join(', ');

export default function TreasureParcels({ campaignId, shadowdark }: { campaignId: string; shadowdark: boolean }) {
  const [open, setOpen] = useState(false);
  const [id, select] = useState('');
  const [draft, setDraft] = useState<ParcelDraft>();
  const [revision, setRevision] = useState<number | null>(null);
  const [manualParty, setManualParty] = useState<number>();
  const [roster, setRoster] = useState<string[]>([]);
  const [override, setOverride] = useState('');
  const [review, setReview] = useState<TreasureReview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const workspace = useQuery({ queryKey: ['treasure-parcels', campaignId], queryFn: () => api.treasureParcels(campaignId), enabled: open }, queryClient);
  const equipment = useQuery({ queryKey: ['treasure-equipment', campaignId], enabled: open && shadowdark && !!draft?.contents.items.some(i => i.kind === 'equipment'),
    queryFn: async () => (await api.shadowdarkBuilderIndex(campaignId)).filter(e => e.category === 'equipment') }, queryClient);
  const current = workspace.data?.treasureParcels.find(p => p.id === id);
  const sheetCount = workspace.data?.characters.filter(character => roster.includes(character.id)).length ?? 0;
  const party = manualParty ?? Math.max(1, sheetCount);
  function changeRoster(ids: string[]) {
    setRoster(ids);
    if (manualParty === undefined) setReview(undefined);
  }
  function choose(value: string) { select(value); setDraft(undefined); setReview(undefined); setError(''); setOverride(''); setManualParty(undefined); setRoster([]); }
  function contents(patch: Partial<TreasureContents>) {
    if (draft) setDraft({ ...draft, contents: { ...draft.contents, ...patch } });
  }
  function add(name = '') {
    if (draft) contents({ items: [...draft.contents.items, { name, kind: 'valuable', notes: '', count: 1 }] });
  }
  function item(index: number, patch: Partial<TreasureItem>) {
    if (draft) contents({ items: draft.contents.items.map((line, i) => i === index ? { ...line, ...patch } : line) });
  }
  async function run(action: () => Promise<void>) {
    setBusy(true); setError('');
    try { await action(); } catch (cause) { setError(apiErrorText(cause) ?? 'Could not complete the treasure action.'); }
    finally { setBusy(false); }
  }
  return <>
    <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>Treasure parcels</Button>
    <Modal title="Treasure parcels" size="lg" open={open} onClose={() => { if (!busy) setOpen(false); }}>
      <fieldset disabled={busy} className="space-y-3">
        {!draft && <>
          <Field label="Prepared parcel">{p => <Select {...p} value={id} onChange={e => choose(e.target.value)}>
            <option value="">Choose a parcel</option>{workspace.data?.treasureParcels.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>}</Field>
          <Button size="sm" onClick={() => { choose(randomId()); setRevision(null); setDraft(blank()); }}>New parcel</Button>
          {current && <Button size="sm" variant="secondary" onClick={() => {
            setRevision(current.revision); setReview(undefined);
            const { name, locationId, encounterId, contents } = current;
            setDraft({ name, locationId, encounterId, contents });
          }}>Edit parcel</Button>}
        </>}
        {draft && <>
          <Field label="Parcel name">{p => <Input {...p} maxLength={160} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />}</Field>
          <Field label="GM notes">{p => <Textarea {...p} maxLength={4000} value={draft.contents.notes} onChange={e => contents({ notes: e.target.value })} />}</Field>
          <Field label="Room">{p => <Select {...p} value={draft.locationId ?? ''} onChange={e => setDraft({ ...draft, locationId: e.target.value || null })}>
            <option value="">None</option>{workspace.data?.maps.map(m => <optgroup key={m.id} label={m.name}>{m.locations.map(r =>
              <option key={r.id} value={r.id}>{r.number}. {r.title}</option>)}</optgroup>)}</Select>}</Field>
          <Field label="Encounter reward">{p => <Select {...p} value={draft.encounterId ?? ''} onChange={e => setDraft({ ...draft, encounterId: e.target.value || null })}>
            <option value="">None</option>{workspace.data?.encounterGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</Select>}</Field>
          <div className="flex gap-2">{metals.map(m => <Field key={m} label={m.toUpperCase()}>{p =>
            <Input {...p} type="number" min={0} max={999999} value={draft.contents.coins[m]}
              onChange={e => contents({ coins: { ...draft.contents.coins, [m]: Number(e.target.value) } })} />}</Field>)}</div>
          {shadowdark && <Field label="Treasure quality">{p => <Select {...p} value={draft.contents.quality ?? ''}
            onChange={e => contents({ quality: e.target.value as TreasureContents['quality'] || null })}>
            <option value="">GM decides</option>{['poor', 'normal', 'fabulous', 'legendary'].map(q => <option key={q} value={q}>{q}</option>)}</Select>}</Field>}
          {draft.contents.items.map((line, i) => <fieldset key={i} className="rounded border p-2 space-y-2"><legend>Item {i + 1}</legend>
            <Field label="Item name">{p => <Input {...p} value={line.name} maxLength={160} onChange={e => item(i, { name: e.target.value })} />}</Field>
            <Field label="Kind">{p => <Select {...p} value={line.kind} onChange={e => item(i, { kind: e.target.value as TreasureItem['kind'], source: undefined, gmProperties: undefined, magic: undefined, magicSource: undefined })}>
              {Object.entries(kinds).map(([k, title]) => <option key={k} value={k}>{title}</option>)}</Select>}</Field>
            {shadowdark && line.kind === 'equipment' && <Field label="Equipment definition">{p => <Select {...p} value={line.source?.id ?? ''}
              onChange={e => {
                const match = equipment.data?.find(row => row.id === e.target.value);
                item(i, match ? { name: match.name, source: { id: match.id, revision: match.revision } } : { source: undefined });
              }}><option value="">Custom item</option>{equipment.data?.map(row =>
                <option key={row.id} value={row.id}>{row.choiceLabel || row.name}</option>)}</Select>}</Field>}
            <Field label="Item count">{p => <Input {...p} type="number" min={1} max={999999} value={line.count} onChange={e => item(i, { count: Number(e.target.value) })} />}</Field>
            <Field label={line.kind === 'magic-item' ? 'Description on the recipient’s sheet' : 'Item description'}>{p => <Textarea {...p} maxLength={4000} value={line.notes} onChange={e => item(i, { notes: e.target.value })} />}</Field>
            {shadowdark && line.kind === 'magic-item' && <MagicItemCatalog campaignId={campaignId} item={line} change={patch => item(i, patch)} />}
            {line.kind === 'magic-item' && <Field label="GM-only magical properties">{p =>
              <Textarea {...p} maxLength={4000} value={line.gmProperties ?? ''} onChange={e => item(i, { gmProperties: e.target.value })} />}</Field>}
            {shadowdark && line.kind === 'magic-item' && <MagicItemPreparation item={line} onChange={magic => item(i, { magic, ...(!magic && { magicSource: undefined }) })} />}
            <Button size="sm" variant="secondary" onClick={() => contents({ items: draft.contents.items.filter((_, n) => n !== i) })}>Remove item</Button>
          </fieldset>)}
          <div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => add()}>Add item</Button>
            <RandomTables campaignId={campaignId} resultAction="Add result to parcel" onUseResult={text => {
              if (text.length <= 160) add(text);
              else contents({ items: [...draft.contents.items, { name: '', kind: 'valuable', notes: text, count: 1 }] });
            }} /></div>
          <Button size="sm" disabled={!draft.name.trim()} onClick={() => void run(async () => {
            await api.saveTreasureParcel(campaignId, id, revision, draft); await workspace.refetch(); choose(id);
          })}>Save parcel</Button>
          <Button size="sm" variant="secondary" onClick={() => choose(id)}>Cancel edit</Button>
        </>}
        {!draft && current && <>
          <p className="whitespace-pre-wrap">{current.contents.notes}</p>
          <p>{coinText(current.contents.coins)}</p>
          <ul>{current.contents.items.map((item, i) => <li key={i}>{item.count} × {item.name} · {kinds[item.kind]} {item.notes}</li>)}</ul>
          <Field label="Paper worksheet party size">{p => <Input {...p} type="number" min={1} max={64} value={party}
            onChange={e => { setManualParty(Number(e.target.value)); setReview(undefined); }} />}</Field>
          {shadowdark && <Field label="GM XP override per character">{p => <Input {...p} type="number" min={0} max={999999}
            value={override} onChange={e => { setOverride(e.target.value); setReview(undefined); }} />}</Field>}
          {shadowdark && <div className="space-y-1">
            <p>{sheetCount} {sheetCount === 1 ? 'sheet selected' : 'sheets selected'} for digital awards.
              {manualParty === undefined ? ' The paper count follows your selection.' : ' The paper count is set separately.'}</p>
            {manualParty !== undefined && <Button size="sm" variant="secondary" onClick={() => { setManualParty(undefined); setReview(undefined); }}>
              Use selected sheet count</Button>}
          </div>}
          <Button size="sm" disabled={!Number.isInteger(party) || party < 1 || party > 64} onClick={() => void run(async () => setReview(await api.reviewTreasureParcel(campaignId, id,
            current.revision, party, override === '' ? null : Number(override))))}>Review party shares</Button>
          {review && <section aria-label="Party shares" aria-live="polite" className="space-y-1">
            <p>Each of {review.recipients} characters receives {coinText(review.each)}.</p>
            <p>Coins left to assign: {coinText(review.unassigned)}.</p>
            {review.copperValue !== null && <p>Total coin value: {review.copperValue} cp.</p>}
            {review.xpEach !== null && <p>{review.xpEach} XP per character.</p>}
            <p>Use these shares for paper play, or assign the find to individual sheets below.</p>
          </section>}
          {shadowdark && workspace.data && <TreasureAwardForm key={current.id + current.revision} campaignId={campaignId}
            parcel={current} workspace={workspace.data} roster={roster} onRosterChange={changeRoster} xpOverride={override === '' ? null : Number(override)} onApplied={() => workspace.refetch()} />}
        </>}
        {!draft && shadowdark && workspace.data && <TreasureAwardHistory awards={workspace.data.treasureAwards} />}
        {!draft && shadowdark && workspace.data && <AwardedMagicItems campaignId={campaignId} characters={workspace.data.characters} maps={workspace.data.maps} />}
        {(workspace.isError || error) && <p role="alert" className="text-danger-ink">{error || 'Could not open the treasure list.'}</p>}
      </fieldset>
    </Modal>
  </>;
}
