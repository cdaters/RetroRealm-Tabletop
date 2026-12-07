import { useState } from 'react';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { api } from '@/services/api';
import type { MapLocation, RoomCollectionFile, RoomCollectionChoice, RoomCollectionReview } from '@/types/mapLocations';
import { apiErrorMessage } from '@/utils/errors';

function displayValue(value: unknown): string {
  if (value === null || value === '' || (Array.isArray(value) && !value.length)) return 'None';
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

interface Props { campaignId: string; mapId: string; rooms: MapLocation[]; onImported: () => Promise<void>; onPrepareScene?: (id:string) => Promise<void> }

export default function RoomCollections({ campaignId, mapId, rooms, onImported, onPrepareScene }: Props) {
  const [mode, setMode] = useState<'import' | 'export'>('import');
  const [title, setTitle] = useState(''), [key, setKey] = useState(''), [author, setAuthor] = useState('');
  const [version, setVersion] = useState(1), [credits, setCredits] = useState('');
  const [chosen, setChosen] = useState<string[]>([]), [includeTreasure, setTreasure] = useState(true);
  const [file, setFile] = useState<RoomCollectionFile>(), [plan, setPlan] = useState<RoomCollectionReview>();
  const [decisions, setDecisions] = useState<RoomCollectionChoice[]>([]);
  const [includeScene,setIncludeScene] = useState(false);
  const [newScene,setNewScene] = useState(false);
  const [sceneKey,setSceneKey] = useState('first-session'), [sceneName,setSceneName] = useState('');
  const [preparedId,setPreparedId] = useState('');
  const choice = newScene ? {key:sceneKey,name:sceneName} : undefined;
  const [includeArtwork, setIncludeArtwork] = useState(false);
  const [includeEncounters, setIncludeEncounters] = useState(false);
  const [includeDocuments, setDocuments] = useState(false);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const exporting = mode === 'export';
  const choices = exporting ? rooms : file?.rooms ?? [];
  function clearReview() { setDecisions([]); if (exporting) setFile(undefined); setPlan(undefined); setMessage(''); }
  function changeMode(next: typeof mode) { setDecisions([]); setMode(next); setFile(undefined); setPlan(undefined); setChosen([]); setMessage(''); }
  async function run(action: () => Promise<void>) {
    setBusy(true); setMessage('');
    try { await action(); }
    catch (error) { setMessage(apiErrorMessage(error) ?? (error instanceof Error ? error.message : 'Could not read the room package.')); }
    finally { setBusy(false); }
  }
  return <details className="space-y-2 border-t pt-2"><summary>Portable room collections</summary>
    <fieldset disabled={busy} className="space-y-2">
      <div className="flex gap-2"><Button size="sm" variant="secondary" aria-pressed={!exporting} onClick={() => changeMode('import')}>Import rooms</Button>
        <Button size="sm" variant="secondary" aria-pressed={exporting} onClick={() => changeMode('export')}>Export rooms</Button></div>
      {exporting ? <fieldset className="space-y-2" onChange={clearReview}>
        <Field label="Package title">{p => <Input {...p} value={title} maxLength={100} onChange={e => setTitle(e.target.value)} />}</Field>
        <Field label="Package key">{p => <Input {...p} placeholder="copper-workshop" value={key} maxLength={48} onChange={e => setKey(e.target.value)} />}</Field>
        <Field label="Edition">{p => <Input {...p} type="number" min={1} max={999999} value={version} onChange={e => setVersion(Number(e.target.value))} />}</Field>
        <Field label="Author">{p => <Input {...p} value={author} maxLength={120} onChange={e => setAuthor(e.target.value)} />}</Field>
        <Field label="Credits and license">{p => <Input {...p} value={credits} maxLength={1000} onChange={e => setCredits(e.target.value)} />}</Field>
        <label className="block"><input type="checkbox" checked={includeDocuments} onChange={e => setDocuments(e.target.checked)} /> Include full linked text and Markdown documents</label>
        <label className="block"><input type="checkbox" checked={includeEncounters} onChange={e => setIncludeEncounters(e.target.checked)} /> Include linked encounters and their creature definitions</label>
        <label className="block"><input type="checkbox" checked={includeArtwork} onChange={e => setIncludeArtwork(e.target.checked)} /> Include linked room and token pictures</label>
        <label className="block"><input type="checkbox" checked={includeScene} onChange={e => setIncludeScene(e.target.checked)} /> Include this map’s base picture, grid and walls as a prepared scene</label>
        <p>Room packages include the selected rooms’ private GM text. Review the contents before sharing with another GM.</p>
      </fieldset> : <label>Room collection file<input type="file" accept=".json,application/json" className="block w-full"
        onChange={event => {
          const upload = event.currentTarget.files?.[0]; event.currentTarget.value = '';
          setDecisions([]); setNewScene(false); setPreparedId(''); setFile(undefined); setChosen([]); setPlan(undefined); setMessage('');
          if (upload) void run(async () => {
            if (upload.size > 256000) throw new Error('Choose a file of at most 256 KB.');
            const uploaded: unknown = JSON.parse(await upload.text());
            const review = await api.reviewRoomCollection(campaignId, mapId, uploaded, undefined, includeTreasure);
            const checked = uploaded as RoomCollectionFile;
            setSceneName(checked.scene?.name ?? ''); setFile(checked); setChosen(checked.rooms.map(r => r.id)); setPlan(review);
          });
        }} /></label>}
      {!exporting && file && <p>{file.metadata.title} · Edition {file.metadata.version} · {file.metadata.author} {file.metadata.attribution}</p>}
      {!exporting && file?.scene && <fieldset className="space-y-2" onChange={() => {setPlan(undefined);setPreparedId('');}}>
        <legend>{file.scene.name} · {file.scene.width} × {file.scene.height} squares</legend>
        <label><input type="checkbox" checked={newScene} onChange={e => setNewScene(e.target.checked)} /> Create a separate playable map</label>
        {newScene && <><Field label="Playable map name">{p => <Input {...p} value={sceneName} onChange={e => setSceneName(e.target.value)} />}</Field>
          <Field label="Instance key">{p => <Input {...p} value={sceneKey} pattern="[a-z0-9][a-z0-9-]{0,47}" onChange={e => setSceneKey(e.target.value)} />}</Field>
          <p>Use the same key to review this copy again. Choose another key for a separate group.</p></>}
      </fieldset>}
      {preparedId && onPrepareScene && <Button size="sm" onClick={() => void run(() => onPrepareScene(preparedId))}>Open prepared map</Button>}
      {!!file?.pictures?.length && <div className="flex flex-wrap gap-2" aria-label="Included artwork">{file.pictures.map(p =>
        <figure key={p.id}><img width={64} height={64} className="h-16 w-16 object-contain" src={'data:image/'+p.format+';base64,'+p.bytes} alt={p.name} /><figcaption className="text-xs">{p.name}</figcaption></figure>)}</div>}
      {choices.length > 0 && <fieldset><legend>Rooms to include</legend>{choices.map(r => <label className="block" key={r.id}>
        <input type="checkbox" checked={chosen.includes(r.id)} onChange={e => {
          clearReview(); setChosen(e.target.checked ? [...chosen, r.id] : chosen.filter(id => id !== r.id));
        }} /> {r.number}. {r.title}</label>)}</fieldset>}
      <label className="block"><input type="checkbox" checked={includeTreasure} onChange={e => { clearReview(); setTreasure(e.target.checked); }} /> Include linked treasure parcels</label>
      {exporting ? <>
        <Button size="sm" disabled={!chosen.length || !title.trim() || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(key)}
          onClick={() => void run(async () => setFile(await api.exportRoomCollection(campaignId, mapId, chosen, includeTreasure, key, { title, version, author, attribution: credits }, includeDocuments, includeEncounters, includeArtwork, includeScene)))}>
          Prepare room package</Button>
        {file && <section>{file.encounters && <p>Encounters · {file.encounters.groups.map(g => g.name).join(', ')}</p>}{!!file.documents?.length && <p>Documents · {file.documents.map(d => d.name).join(', ')}</p>}<p>Rooms · {file.rooms.map(r => r.title).join(', ')}</p><p>Treasure · {file.parcels.map(p => p.name).join(', ') || 'None'}</p>
          <a className="underline" download={key + '-rooms-v' + version + '.json'} href={'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(file))}>Download room package</a></section>}
      </> : file && <>
        <Button size="sm" variant="secondary" disabled={!chosen.length} onClick={() => void run(async () => {
          setDecisions([]);
          setPlan(await api.reviewRoomCollection(campaignId, mapId, file, chosen, includeTreasure, undefined, choice));
        })}>Review selected rooms</Button>
        {plan && <section aria-label="Room import preview"><ul>{plan.resources.map((row, i) => <li key={i}>
          {row.kind} · {row.title} · {row.status}{row.dependency && ' · Required link'}{row.use && (row.use === 'local' ? ' · Keeping installed' : ' · Using incoming')}
          {row.comparison && <details><summary>Compare {row.title}</summary>
            {row.changes?.map(change => <div key={change.field} className="my-2 text-sm">
              <strong>{change.field}</strong>
              <div>Installed <span className="whitespace-pre-wrap break-words">{displayValue(change.local)}</span></div>
              <div>Incoming <span className="whitespace-pre-wrap break-words">{displayValue(change.incoming)}</span></div>
            </div>)}
            <div className="flex flex-wrap gap-2">{(['local', 'incoming'] as const).map(use =>
              <Button size="sm" key={use} variant="secondary" aria-pressed={row.use === use}
                disabled={use === 'incoming' && !row.allowIncoming}
                onClick={() => void run(async () => {
                  const choices = [...decisions.filter(d => d.comparison !== row.comparison), { comparison: row.comparison!, use }];
                  const next = await api.reviewRoomCollection(campaignId, mapId, file, chosen, includeTreasure, undefined, choice, choices);
                  setPlan(next); setDecisions(choices);
                })}>{use === 'local' ? 'Keep installed' : 'Use incoming'}</Button>)}</div>
          </details>}</li>)}</ul>
          {plan.problem && <p role="alert">{plan.problem}</p>}
          {!plan.problem && (plan.recordOrigins || plan.resources.some(row => row.status === 'new' || row.use)) ? <Button size="sm" onClick={() => void run(async () => {
            const result = await api.reviewRoomCollection(campaignId, mapId, file, chosen, includeTreasure, plan.review, choice, decisions);
            if (result.sceneId) setPreparedId(result.sceneId);
            setPlan(undefined); setDecisions([]);
            setMessage(result.updated || decisions.length ? `${result.updated ?? 0} updated · ${result.added} added to this map.`
              : result.added ? result.added + ' resources added to this map.' : 'Collection origins recorded.'); await onImported();
          })}>{plan.resources.every(row => row.status === 'installed') ? 'Record collection origins' : 'Import reviewed rooms and treasure'}</Button> : null}
        </section>}
      </>}
      {message && <p role="status">{message}</p>}
    </fieldset>
  </details>;
}
