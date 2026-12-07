import type { Token } from '@/types';
import EncounterFromTokens from './EncounterFromTokens';
import RandomTables from '../RandomTables';
import { StatBlockViewer } from '../npc-stat-blocks';
import { playedGameSystem } from '@/constants/game-systems';
import { createPortal } from 'react-dom';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { api } from '@/services/api';
import { queryClient } from '@/lib/queryClient';
import { apiErrorText } from '@/utils/errors';
import { randomId } from '@/utils/uuid';
import type { EncounterGroup, EncounterMember, EncounterPreview, EncounterRecipe, GridPoint } from '@/types/encounters';

type Props = {
  campaignId: string; mapId: string; gameSystem?: string | null;
  onPlaced: () => Promise<void>; onClose: () => void; initialAnchor: GridPoint;
  mapTokens: Token[];
  initialGroupId?: string;
  overlay: HTMLDivElement | null; gridSize: number; mapHeight: number; zoom: number; pan: GridPoint;
};
const empty = (): EncounterRecipe => ({ name: '', description: '', members: [] });

function GridFields({ label, value, onChange }: { label: string; value: GridPoint; onChange: (p: GridPoint) => void }) {
  return <div className="flex gap-2">{(['x', 'y'] as const).map(axis =>
    <Field key={axis} label={label + ' ' + axis.toUpperCase()}>{props =>
      <Input {...props} type="number" step="1" value={value[axis]}
        onChange={e => onChange({ ...value, [axis]: Number(e.target.value) })} />}</Field>)}</div>;
}

function MemberReference({ campaignId, member, gameSystem }: {
  campaignId: string; member: EncounterMember; gameSystem?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const source = useQuery({
    queryKey: ['encounter-member-source', campaignId, member.kind, member.sourceId],
    queryFn: async () => member.kind === 'creature'
      ? api.getCreature(campaignId, member.sourceId) : api.getTokenTemplate(campaignId, member.sourceId),
    enabled: open || !member.name,
    staleTime: 60_000,
    retry: false,
  }, queryClient);
  const name = member.name || source.data?.name || (source.isError ? 'Unavailable source' : 'Loading source…');
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer py-1">{member.quantity} × {name} · {member.hidden ? 'Hidden' : 'Visible'}</summary>
    {open && <div className="space-y-2 rounded border border-ink/15 p-2">
      {source.isPending && <p>Loading creature reference…</p>}
      {source.isError && <p>This source is unavailable in this campaign.</p>}
      {source.data && <>
        {source.data.imageUrl && <img src={source.data.imageUrl} alt={source.data.name} className="size-14 rounded object-contain" />}
        {source.data.statBlock ? <StatBlockViewer statBlock={source.data.statBlock} tokenName={source.data.name}
          gameSystem={playedGameSystem(gameSystem)} /> : <p>{source.data.name} · No recorded stat block</p>}
      </>}
    </div>}
  </details>;
}

export default function EncounterGroups({ campaignId, mapId, gameSystem, onPlaced, onClose, initialAnchor, initialGroupId, mapTokens, overlay, gridSize, mapHeight, zoom, pan }: Props) {
  const [selected, select] = useState(initialGroupId ?? '');
  const [draft, edit] = useState<EncounterRecipe | null>(null);
  const [baseRevision, setBaseRevision] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [anchor, setAnchor] = useState(initialAnchor);
  const [pickingAnchor, setPickingAnchor] = useState(false);
  const [physical, setPhysical] = useState(false);
  const [faceText, setFaceText] = useState<string[]>([]);
  const [review, setReview] = useState<(EncounterPreview & { requestId: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const groups = useQuery({ queryKey: ['encounters', campaignId, mapId],
    queryFn: () => api.encounterGroups(campaignId, mapId) }, queryClient);
  const sources = useQuery({ queryKey: ['encounter-sources', campaignId, gameSystem, search], enabled: !!draft,
    queryFn: async () => {
      const [a, b] = await Promise.all([api.listCreatures(campaignId, { search, gameSystem: gameSystem ?? undefined, limit: 100 }),
        api.listTokenTemplates(campaignId, { search, type: 'npc', limit: 100 })]);
      return [...a.creatures.map(s => ({ kind: 'creature' as const, name: s.name, sourceId: s.id })),
        ...b.templates.map(s => ({ kind: 'template' as const, name: s.name, sourceId: s.id }))];
    } }, queryClient);
  const group = groups.data?.groups.find(g => g.id === selected);
  const invalidate = () => { setReview(null); setStatus(''); setError(''); };
  function choose(id: string) {
    select(id); edit(null); setFaceText([]); setPickingAnchor(false); invalidate();
  }
  function start(g?: EncounterGroup) {
    choose(g?.id ?? '');
    setBaseRevision(g?.campaignId === campaignId ? g.revision : null);
    edit(g ? { name: g.name, description: g.description, members: g.members } : empty());
  }
  function patchRow(index: number, patch: Partial<EncounterMember>) {
    if (draft) edit({ ...draft, members: draft.members.map((row, i) => i === index ? { ...row, ...patch } : row) });
  }
  async function run(action: () => Promise<void>) {
    setBusy(true); setError(''); setStatus('');
    try { await action(); }
    catch (cause) { setError(apiErrorText(cause) ?? 'Could not complete this encounter action.'); }
    finally { setBusy(false); }
  }
  return <aside aria-label="Encounter groups" className="glass-panel w-96 max-w-full max-h-[67vh] overflow-auto bg-paper p-3 text-ink">
    {pickingAnchor && overlay && createPortal(<button type="button" aria-label="Choose encounter square"
      className="pointer-events-auto absolute inset-0 cursor-crosshair"
      onKeyDown={event => { if (event.key === 'Escape') setPickingAnchor(false); }}
      onClick={event => {
        if (!event.detail) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        const cell = gridSize * zoom;
        setAnchor({ x: Math.floor((event.clientX - bounds.left - pan.x) / cell),
          y: mapHeight - 1 - Math.floor((event.clientY - bounds.top - pan.y) / cell) });
        setPickingAnchor(false);
        invalidate();
      }} />, overlay)}
    {review && overlay && createPortal(review.tokens.map((token, i) => <div key={i} aria-hidden="true"
      className="pointer-events-none absolute grid place-items-center border-2 border-dashed border-brand bg-paper/60 text-brand-ink"
      style={{ left: pan.x + token.position.x * gridSize * zoom,
        top: pan.y + (mapHeight - token.position.y - token.size.height) * gridSize * zoom,
        width: token.size.width * gridSize * zoom, height: token.size.height * gridSize * zoom }}>{i + 1}</div>), overlay)}
    <div className="flex items-center justify-between">
      <h3 className="font-semibold">Encounter groups</h3><Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>Close</Button>
    </div>
    <fieldset disabled={busy} className="mt-2 space-y-2">
      {!draft && <>
        <RandomTables campaignId={campaignId} onUseResult={text => {
          const matches = groups.data?.groups.filter(g => g.name.trim().toLowerCase() === text.trim().toLowerCase()) ?? [];
          choose(matches.length === 1 ? matches[0].id : '');
          setStatus(matches.length === 1 ? 'Selected ' + matches[0].name + '.' : 'Table result: ' + text + '. Choose the prepared group.');
        }} />
        <Field label="Prepared group">{p => <Select {...p} value={selected} onChange={e => choose(e.target.value)}>
          <option value="">Choose a group</option>
          {groups.data?.groups.map(g => <option key={g.id} value={g.id}>{g.name}{g.campaignId !== campaignId ? ' (other campaign)' : ''}</option>)}
        </Select>}</Field>
        <Button size="sm" onClick={() => start()}>New group</Button>
        <EncounterFromTokens tokens={mapTokens} onVisibility={(ids, visible) => void run(async () => {
          await api.setEncounterVisibility(campaignId, mapId, ids, visible);
          await onPlaced();
          setStatus(`${ids.length} selected · ${visible ? 'visible' : 'hidden'}.`);
        })} onChoose={(members, origin) => {
          start();
          setAnchor(origin);
          edit({ name: '', description: '', members });
        }} />
        {group && <Button size="sm" variant="secondary" onClick={() => start(group)}>
          {group.campaignId === campaignId ? 'Edit group' : 'Copy to this campaign'}</Button>}
      </>}
      {draft && <>
        <Field label="Group name">{p => <Input {...p} maxLength={100} value={draft.name} onChange={e => edit({ ...draft, name: e.target.value })} />}</Field>
        <Field label="Encounter description">{p => <Textarea {...p} maxLength={6000} value={draft.description}
          onChange={e => edit({ ...draft, description: e.target.value })} />}</Field>
        <Field label="Find creature or NPC template">{p => <Input {...p} value={search} onChange={e => setSearch(e.target.value)} />}</Field>
        <Field label="Add creature or template">{p => <Select {...p} value="" onChange={e => {
          const source = sources.data?.find(s => s.kind + s.sourceId === e.target.value);
          if (source) edit({ ...draft, members: [...draft.members, { ...source, name: source.name, quantity: '1',
            hidden: true, offset: { x: 0, y: draft.members.length } }] });
        }}><option value="">Choose to add…</option>{sources.data?.map(s =>
          <option key={s.kind + s.sourceId} value={s.kind + s.sourceId}>{s.name} ({s.kind})</option>)}</Select>}</Field>
        {draft.members.map((m, i) => <fieldset key={i} className="space-y-2 border-t pt-2">
          <legend>{m.name || `Member ${i + 1}`}</legend>
          <Field label="Token name">{p => <Input {...p} value={m.name} onChange={e => patchRow(i, { name: e.target.value })} />}</Field>
          <Field label="Quantity" hint="A count or dice expression, such as 2d4+1.">{p => <Input {...p} value={m.quantity}
            onChange={e => patchRow(i, { quantity: e.target.value })} />}</Field>
          <GridFields label="Offset" value={m.offset} onChange={offset => patchRow(i, { offset })} />
          <label className="block"><input type="checkbox" checked={m.hidden} onChange={e => patchRow(i, { hidden: e.target.checked })} /> Place hidden</label>
          <Button size="sm" variant="secondary" onClick={() => edit({ ...draft, members: draft.members.filter((_, j) => j !== i) })}>Remove member</Button>
        </fieldset>)}
        <Button size="sm" disabled={!draft.name.trim() || !draft.members.length} onClick={() => void run(async () => {
          const id = baseRevision === null ? randomId() : selected;
          await api.saveEncounter(campaignId, mapId, id, baseRevision, draft);
          await groups.refetch(); choose(id); setStatus('Group saved.');
        })}>Save group</Button>
        <Button size="sm" variant="secondary" onClick={() => choose(selected)}>Cancel edit</Button>
      </>}
      {group && !draft && <>
        <p>{group.description}</p>
        <ul>{group.members.map((m, i) => <li key={m.kind + m.sourceId + i}><MemberReference campaignId={campaignId} member={m} gameSystem={gameSystem} /></li>)}</ul>
        {overlay && <Button size="sm" variant="secondary" onClick={() => { invalidate(); setPickingAnchor(!pickingAnchor); }}>
          {pickingAnchor ? 'Cancel square selection' : 'Choose square on map'}
        </Button>}
        <GridFields label="Anchor" value={anchor} onChange={p => { invalidate(); setAnchor(p); }} />
        <label className="block"><input type="checkbox" checked={physical} onChange={e => { invalidate(); setPhysical(e.target.checked); }} /> Use physical dice</label>
        {physical && group.members.map((m, i) => /d/i.test(m.quantity) && <Field key={i} label={'Die faces for ' + (m.name || 'member ' + (i + 1))}>
          {p => <Input {...p} value={faceText[i] ?? ''} onChange={e => { invalidate();
            const values = [...faceText]; values[i] = e.target.value; setFaceText(values);
          }} />}</Field>)}
        <Button size="sm" onClick={() => void run(async () => {
          setPickingAnchor(false); setReview(null);
          const faces = physical ? group.members.map((m, i) => /d/i.test(m.quantity) && faceText[i]?.trim()
            ? faceText[i].trim().split(/[\s,]+/).map(Number) : []) : undefined;
          const preview = await api.previewEncounter(campaignId, mapId, selected, anchor, faces);
          setReview({ ...preview, requestId: randomId() });
        })}>Preview placement</Button>
        {review && <section aria-label="Placement preview" className="space-y-2">
          <p>{review.tokens.length} creatures to place</p>
          <ol>{review.tokens.map((t, i) => <li key={i}>{t.name} ({t.position.x}, {t.position.y}) · {t.visible ? 'Visible' : 'Hidden'}</li>)}</ol>
          <Button size="sm" disabled={pickingAnchor || !review.tokens.length} onClick={() => void run(async () => {
            const { tokenIds } = await api.placeEncounter(campaignId, mapId, selected, anchor, review, review.requestId);
            setReview(null); setStatus(tokenIds.length + ' creatures placed.');
            await onPlaced();
          })}>Place reviewed creatures</Button>
        </section>}
      </>}
    </fieldset>
    {status && <p role="status">{status}</p>}
    {(error || groups.isError || sources.isError) && <p role="alert" className="text-danger-ink">{error || 'Could not load the encounter library.'}</p>}
  </aside>;
}
