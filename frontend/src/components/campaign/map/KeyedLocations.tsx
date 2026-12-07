import type { Token } from '@/types';
import RoomShareForm from './RoomShareForm';
import RoomReferences, { MAX_ROOM_REFERENCES, readRoomReferences } from './RoomReferences';
import { optionalStorage } from '@/utils/optionalStorage';
import RoomCollections from './RoomCollections';
import EncounterGroups from './EncounterGroups';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MapPin, X } from 'lucide-react';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { queryClient } from '@/lib/queryClient';
import DocumentReader from '@/components/documents/DocumentReader';
import Markdown from '@/components/common/Markdown';
import { socketClient } from '@/services/socket';
import { api } from '@/services/api';
import { apiErrorText } from '@/utils/errors';
import { randomId } from '@/utils/uuid';
import type { LocationDetails, MapLocation, MapLocationCommand, MapLocationDraft } from '@/types/mapLocations';

const detailsFields = {
  description: 'Room description',
  readAloud: 'Read-aloud text',
  notes: 'Private GM notes',
  hazards: 'Hazards',
  traps: 'Traps',
  secrets: 'Secrets',
  encounters: 'Encounters',
  treasure: 'Treasure',
} as const;

type Draft = { id: string; revision: number | null; room: MapLocationDraft };

function makeDraft(existing: MapLocation): Draft {
  const { id, revision, number, title, x, y, details, encounterGroupId } = existing;
  return { id, revision, room: { number, title, x, y, details, encounterGroupId } };
}

export function KeyedLocations({ campaignId, mapId, viewerId, mapTokens, zoom, pan, gridSize, mapHeight, gameSystem, onPlaced, onPrepareScene }: {
  onPrepareScene?: (id:string) => Promise<void>;
  mapTokens: Token[]; viewerId: string; gridSize: number; mapHeight: number; gameSystem?: string | null; onPlaced: () => Promise<void>;
  campaignId: string; mapId: string; zoom: number; pan: { x: number; y: number };
}) {
  const pinKey = `retrorealm.room-references.${viewerId}.${campaignId}.${mapId}`;
  const [pinned, setPinned] = useState(() => readRoomReferences(pinKey));
  function remember(ids: string[]) {
    setPinned(ids);
    optionalStorage.setItem(pinKey, JSON.stringify(ids));
  }
  const overlay = useRef<HTMLDivElement>(null);
  const [encounter, setEncounter] = useState<{ id?: string; x: number; y: number }>();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState<{ title: string; text: string }>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [readingDocument, setReadingDocument] = useState(false);
  const query = useQuery({
    queryKey: ['keyed-locations', campaignId, mapId, viewerId],
    queryFn: () => api.keyedLocations(campaignId, mapId),
    enabled: open || pinned.length > 0,
    retry: false,
  }, queryClient);
  const groups = useQuery({ queryKey: ['encounters', campaignId, mapId], queryFn: () => api.encounterGroups(campaignId, mapId), enabled: open && !!draft }, queryClient);
  const docs = useQuery({
    queryKey: ['location-documents', campaignId],
    queryFn: async () => {
      const [shared, personal] = await Promise.all([
        api.listCampaignDocuments(campaignId), api.listAssets({ type: 'DOCUMENT', scope: 'USER', limit: 100 }),
      ]);
      const byId = new Map(shared.documents.map(doc => [doc.id, {
        id: doc.id, name: doc.name, filename: doc.filename, canEdit: doc.canEdit,
      }]));
      for (const item of personal.assets) {
        if (!byId.has(item.id)) byId.set(item.id, { id: item.id, name: item.name, filename: item.filename, canEdit: true });
      }
      return [...byId.values()];
    },
    enabled: open,
  }, queryClient);
  const artwork = useQuery({
    queryKey: ['location-artwork', campaignId],
    queryFn: () => api.listAssets({ type: 'MAP', campaignId, usable: true, limit: 100 }),
    enabled: open,
  }, queryClient);
  const linkedId = draft?.room.details.document?.id;
  const listedDocument = docs.data?.find(doc => doc.id === linkedId);
  const olderDocument = useQuery({
    queryKey: ['location-document', campaignId, linkedId],
    enabled: open && !!linkedId && docs.isSuccess && !listedDocument,
    retry: false,
    queryFn: async () => {
      const { asset } = await api.getAsset(linkedId!);
      return asset.type === 'DOCUMENT' ? { id: asset.id, name: asset.name, filename: asset.filename, canEdit: !!asset.canChange } : null;
    },
  }, queryClient);
  const linkedDocument = listedDocument ?? olderDocument.data;
  const locations = query.data?.locations ?? [];
  const current = locations.find(location => location.id === draft?.id);
  const needle = search.trim().toLowerCase();
  const matching = locations.filter(location => `${location.number} ${location.title}`.toLowerCase().includes(needle));

  const references = query.isSuccess ? pinned.flatMap(id => {
    const location = locations.find(row => row.id === id);
    return location ? [location] : [];
  }) : [];
  const hasUnsavedDraft = !!draft && (!current || JSON.stringify(makeDraft(current).room) !== JSON.stringify(draft.room));
  function select(location: MapLocation) {
    setDraft(makeDraft(location));
    setError('');
    setSharing(undefined);
    setConfirmDelete(false);
    setPicking(false);
  }

  function detail(patch: Partial<LocationDetails>) {
    setDraft(current => current && ({ ...current, room: { ...current.room, details: { ...current.room.details, ...patch } } }));
  }

  function room(patch: Partial<MapLocationDraft>) {
    setDraft(current => current && ({ ...current, room: { ...current.room, ...patch } }));
  }

  async function send(command: MapLocationCommand) {
    setBusy(true);
    setError('');
    try {
      const { location } = await api.saveKeyedLocation(campaignId, mapId, command);
      await query.refetch();
      if (location) select(location);
      else { setDraft(undefined); setConfirmDelete(false); }
    } catch (cause) { setError(apiErrorText(cause) ?? 'Could not save this location.'); }
    finally { setBusy(false); }
  }

  return <div ref={overlay} className="pointer-events-none absolute inset-0 z-10">
    {open && locations.map(location => <button key={location.id} type="button" title={location.title}
      aria-label={`Open location ${location.number}, ${location.title}`}
      className="pointer-events-auto absolute grid h-8 min-w-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-ink/70 bg-paper px-1 text-sm font-semibold text-brand-ink shadow-sm focus-visible:ring-2"
      style={{ left: location.x * zoom + pan.x, top: location.y * zoom + pan.y }}
      onClick={() => select(location)}>{location.number}</button>)}
    {picking && <button aria-label="Place location marker" type="button"
      className="pointer-events-auto absolute inset-0 cursor-crosshair"
      onClick={event => {
        const box = event.currentTarget.getBoundingClientRect();
        if (event.detail > 0) room({ x: (event.clientX - box.left - pan.x) / zoom, y: (event.clientY - box.top - pan.y) / zoom });
        setPicking(false);
      }} />}
    <div className="pointer-events-auto absolute left-4 top-24 z-10 max-w-[calc(100%-1.5rem)]">
      {encounter ? <EncounterGroups mapTokens={mapTokens} campaignId={campaignId} mapId={mapId} gameSystem={gameSystem}
        initialGroupId={encounter.id} initialAnchor={{ x: encounter.x, y: encounter.y }} onPlaced={onPlaced}
        overlay={overlay.current} gridSize={gridSize} mapHeight={mapHeight} zoom={zoom} pan={pan}
        onClose={() => setEncounter(undefined)} />
        : !open ? <div className="flex flex-wrap gap-1"><Button size="sm" variant="secondary" onClick={() => setOpen(true)}><MapPin size={16} /> Keyed locations</Button>
          <Button size="sm" variant="secondary" onClick={() => setEncounter({ x: 0, y: 0 })}>Encounters</Button></div>
        : <aside aria-label="Keyed locations" className="glass-panel max-h-[65vh] w-80 max-w-full space-y-3 overflow-auto bg-paper p-3 text-ink">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">Keyed locations</h3>
            <Button variant="secondary" size="sm" aria-label="Close keyed locations" disabled={busy} onClick={() => {
              setPicking(false);
              setOpen(false);
            }}><X size={16} /></Button>
          </div>
          {query.isPending && <p role="status">Loading locations…</p>}
          {(query.isError || error) && <p role="alert" className="text-danger-ink">{error || 'Could not load this map’s locations.'}</p>}
          <Field label="Find location">{props => <Input {...props} value={search} onChange={event => setSearch(event.target.value)} />}</Field>
          <div className="flex flex-wrap gap-1">
            {matching.map(location => <Button key={location.id} variant="secondary" size="sm" disabled={busy}
              onClick={() => select(location)}>{location.number}. {location.title}</Button>)}
          </div>
          <Button size="sm" disabled={busy} onClick={() => {
            const number = Array.from({ length: 999 }, (_, i) => i + 1).find(next => !locations.some(location => location.number === next)) ?? 1;
            const details: LocationDetails = {
              description: '', readAloud: '', notes: '', hazards: '', traps: '', secrets: '', encounters: '', treasure: '',
              status: 'prepared', document: null, artworkId: null, relatedIds: [],
            };
            setDraft({ id: randomId(), revision: null, room: { number, title: '', x: 0, y: 0, details } });
            setSharing(undefined);
            setConfirmDelete(false);
            setPicking(false);
          }}>New location</Button>
            {!draft && <RoomCollections onPrepareScene={onPrepareScene} campaignId={campaignId} mapId={mapId} rooms={locations} onImported={async () => {
              await query.refetch();
              await Promise.all([docs.refetch(), artwork.refetch(), ...['treasure-parcels', 'encounters', 'encounter-sources'].map(key =>
                queryClient.invalidateQueries({queryKey:[key,campaignId]}))]);
            }} />}
          {draft && <form className="space-y-2 border-t border-moss-green/20 pt-2" onSubmit={event => {
            event.preventDefault();
            void send({ action: 'save', ...draft });
          }}>
            <Field label="Location number">{props => <Input {...props} type="number" min={1} max={999} value={draft.room.number}
              required onChange={event => room({ number: Number(event.target.value) })} />}</Field>
            <Field label="Location name">{props => <Input {...props} value={draft.room.title} maxLength={100}
              required onChange={event => room({ title: event.target.value })} />}</Field>
            <div className="flex gap-2">
              <Field label="Map X">{props => <Input {...props} type="number" min={0} step="any" value={Math.round(draft.room.x)}
                required onChange={event => room({ x: Number(event.target.value) })} />}</Field>
              <Field label="Map Y">{props => <Input {...props} type="number" min={0} step="any" value={Math.round(draft.room.y)}
                required onChange={event => room({ y: Number(event.target.value) })} />}</Field>
            </div>
            <Button type="button" size="sm" variant="secondary" aria-pressed={picking} onClick={() => setPicking(!picking)}>
              {picking ? 'Cancel placement' : 'Choose marker position'}
            </Button>
            {picking && <p role="status">Click the map to place the marker.</p>}
            {(Object.keys(detailsFields) as Array<keyof typeof detailsFields>).map(key =>
              <Field key={key} label={detailsFields[key]}>{props => <Textarea {...props} maxLength={12000}
                value={draft.room.details[key]} onChange={event => detail({ [key]: event.target.value })} />}</Field>)}
            <Field label="Status">{props => <Select {...props} value={draft.room.details.status}
              onChange={event => detail({ status: event.target.value as LocationDetails['status'] })}>
              <option value="prepared">Prepared</option><option value="visited">Visited</option><option value="completed">Completed</option>
            </Select>}</Field>
            <Field label="Prepared encounter">{props => <Select {...props} value={draft.room.encounterGroupId ?? ''}
              onChange={e => room({ encounterGroupId: e.target.value || null })}><option value="">None</option>
              {groups.data?.groups.filter(g => g.campaignId === campaignId).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </Select>}</Field>
            {draft.room.encounterGroupId && <Button type="button" size="sm" variant="secondary" onClick={() =>
              setEncounter({ id: draft.room.encounterGroupId!, x: Math.floor(draft.room.x / gridSize),
                y: mapHeight - 1 - Math.floor(draft.room.y / gridSize) })}>Review linked encounter</Button>}
            <Field label="Linked campaign document">{props => <Select {...props} value={draft.room.details.document?.id ?? ''}
              onChange={event => detail({ document: event.target.value ? { id: event.target.value, heading: '' } : null })}>
              <option value="">Choose a document</option>
              {!listedDocument && olderDocument.data && <option value={olderDocument.data.id}>{olderDocument.data.name}</option>}
              {docs.data?.map(doc => <option value={doc.id} key={doc.id}>{doc.name}</option>)}
            </Select>}</Field>
            {draft.room.details.document && <Field label="Document heading">{props => <Input {...props} maxLength={160}
              value={draft.room.details.document?.heading} onChange={event => {
                if (draft.room.details.document) detail({ document: { ...draft.room.details.document, heading: event.target.value } });
              }} />}</Field>}
            {linkedDocument && <Button type="button" size="sm" variant="secondary" onClick={() => setReadingDocument(true)}>Open linked document</Button>}
            <Field label="Associated map artwork">{props => <Select {...props} value={draft.room.details.artworkId ?? ''}
              onChange={event => detail({ artworkId: event.target.value || null })}>
              <option value="">Choose artwork</option>
              {artwork.data?.assets.map(asset => <option value={asset.id} key={asset.id}>{asset.name}</option>)}
            </Select>}</Field>
            {draft.room.details.artworkId && <img className="max-h-32 rounded"
              src={api.getAssetUrl(draft.room.details.artworkId, 'maps')} alt="Location artwork" />}
            {locations.filter(location => location.id !== draft.id).length > 0 && <Field label="Related locations">{props =>
              <Select {...props} multiple value={draft.room.details.relatedIds} onChange={event =>
                detail({ relatedIds: Array.from(event.target.selectedOptions, option => option.value) })}>
                {locations.filter(location => location.id !== draft.id).map(location =>
                  <option key={location.id} value={location.id}>{location.number}. {location.title}</option>)}
              </Select>}</Field>}
            <Button type="submit" size="sm" disabled={busy || !draft.room.title.trim()}>Save location</Button>
          </form>}
          {draft && current && <div className="space-y-2 border-t border-moss-green/20 pt-2">
            <Button type="button" size="sm" variant="secondary"
              disabled={!pinned.includes(current.id) && references.length >= MAX_ROOM_REFERENCES}
              onClick={() => remember(pinned.includes(current.id) ? pinned.filter(id => id !== current.id) : [...references.map(r => r.id), current.id])}>
              {pinned.includes(current.id) ? 'Unpin location reference' : 'Pin location reference'}
            </Button>
            {current.recoveredDiscovery && !sharing && <p className="text-sm">Recovered discovery awaits your audience review.</p>}
            {!sharing && <Button size="sm" variant="secondary" disabled={busy} onClick={() =>
              setSharing(current.published ?? current.recoveredDiscovery ?? { title: current.title, text: current.details.readAloud })}>Review discovery to share</Button>}
            {sharing && <RoomShareForm key={current.id + current.revision} campaignId={campaignId} mapId={mapId} room={current}
              initial={sharing} busy={busy} onShare={(discovery, review) => send({ action: 'share', id: current.id, revision: current.revision, discovery, review })} />}
            {current.published && <Button size="sm" variant="secondary" disabled={busy} onClick={() =>
              void send({ action: 'retract', id: current.id, revision: current.revision })}>Retract discovery</Button>}
            {confirmDelete ? <Button size="sm" variant="danger" disabled={busy} onClick={() =>
              void send({ action: 'delete', id: current.id, revision: current.revision })}>Confirm remove location</Button>
              : <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmDelete(true)}>Remove location</Button>}
          </div>}
        </aside>}
    </div>
    <RoomReferences rooms={references} editing={busy || (open && hasUnsavedDraft)}
      onClose={id => remember(pinned.filter(value => value !== id))}
      onOpen={location => { select(location); setOpen(true); setEncounter(undefined); }} />
    {readingDocument && linkedDocument && <DocumentReader isOpen onClose={() => setReadingDocument(false)}
      documentId={linkedDocument.id} name={linkedDocument.name} filename={linkedDocument.filename}
      canEdit={linkedDocument.canEdit} heading={draft?.room.details.document?.heading} />}
  </div>;
}

export function LocationDiscoveries({ campaignId, mapId, viewerId }: { campaignId: string; mapId: string; viewerId: string }) {
  const query = useQuery({
    queryKey: ['location-discoveries', campaignId, mapId, viewerId],
    queryFn: () => api.locationDiscoveries(campaignId, mapId),
    retry: false,
  }, queryClient);
  const refetch = query.refetch;
  useEffect(() => {
    const refresh = () => { void refetch(); };
    return socketClient.onLocationDiscoveries(update => {
      if (update.campaignId === campaignId && update.mapId === mapId) refresh();
    }, refresh);
  }, [campaignId, mapId, refetch]);
  const discoveries = query.data?.discoveries;
  if (query.isError || !discoveries?.length) return null;
  return <details className="glass-panel pointer-events-auto absolute left-4 top-24 z-10 z-10 max-h-[60vh] w-72 max-w-[calc(100%-1.5rem)] overflow-auto bg-paper p-3">
    <summary className="cursor-pointer font-semibold">Discoveries</summary>
    {discoveries.map(discovery => <article key={discovery.id} className="note-markdown space-y-1 py-2">
      <h4 className="font-semibold">{discovery.title}</h4>
      <Markdown>{discovery.text}</Markdown>
      {discovery.picture && <img alt={discovery.title} src={`/api/campaigns/${campaignId}/maps/${mapId}/location-discoveries?picture=${discovery.picture}`} />}
    </article>)}
  </details>;
}
