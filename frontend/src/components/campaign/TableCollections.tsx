import { useState } from 'react';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { api } from '@/services/api';
import type { RandomTable, RandomTableLibrary, TableCollectionFile, TableCollectionMetadata, TableCollectionPreview } from '@/types/randomTables';
import { apiErrorText } from '@/utils/errors';

interface Props {
  campaignId: string;
  library: RandomTableLibrary;
  onImported: (stored: RandomTableLibrary) => void;
}

function TableVersion({ label, table, names }: { label: string; table: RandomTable; names: Map<string, string> }) {
  return <section className="space-y-1 rounded border border-ink/20 p-2" aria-label={label}>
    <h4 className="font-semibold">{label} · {table.name}</h4>
    <p>{table.kind === 'range' ? table.dice : 'Weighted results'}</p>
    {table.description && <p>{table.description}</p>}
    <ol>{table.entries.map((entry, index) => <li key={index}>
      {'weight' in entry ? 'Weight ' + entry.weight : entry.from === entry.to ? entry.from : entry.from + '–' + entry.to}
      {' · '}{entry.text}{entry.next && ' → ' + (names.get(entry.next) ?? entry.next)}
    </li>)}</ol>
  </section>;
}

export default function TableCollections({ campaignId, library, onImported }: Props) {
  const [mode, setMode] = useState<'import' | 'export'>('import');
  const [metadata, setMetadata] = useState<TableCollectionMetadata>({ title: '', version: 1, author: '', attribution: '' });
  const [packageKey, setPackageKey] = useState('');
  const [choices, setChoices] = useState<Record<string, 'local' | 'incoming'>>({});
  const [file, setFile] = useState<TableCollectionFile>();
  const [preview, setPreview] = useState<TableCollectionPreview>();
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(task: () => Promise<void>) {
    setError(''); setBusy(true);
    try { await task(); }
    catch (err) { setError(apiErrorText(err) ?? (err instanceof Error ? err.message : 'Could not read the collection.')); }
    finally { setBusy(false); }
  }
  function selectMode(value: 'export' | 'import') {
    setChoices({}); setMode(value); setFile(undefined); setPreview(undefined); setChosen([]); setError('');
  }
  function changeMetadata(value: Partial<TableCollectionMetadata>) {
    setMetadata(previous => ({ ...previous, ...value })); setFile(undefined);
  }
  const exporting = mode === 'export';
  const tables = exporting ? library.document.tables : file?.document.tables ?? [];
  const installedNames = new Map(library.document.tables.map(t => [t.id, t.name]));
  const incomingNames = new Map(preview?.resources.map(r => [r.localId, r.name]));
  return <details className="space-y-2">
    <summary className="cursor-pointer">Portable table collections</summary>
    <fieldset disabled={busy} className="space-y-2">
      <Button size="sm" variant="secondary" aria-pressed={!exporting} onClick={() => selectMode('import')}>Import collection</Button>
      <Button size="sm" variant="secondary" aria-pressed={exporting} onClick={() => selectMode('export')}>Export collection</Button>
      {exporting ? <>
        <Field label="Collection title">{p => <Input {...p} maxLength={100} value={metadata.title} onChange={e => changeMetadata({ title: e.target.value })} />}</Field>
        <Field label="Package key (optional)">{p => <Input {...p} maxLength={48} placeholder="e.g. copper-workshop" value={packageKey}
          onChange={e => { setPackageKey(e.target.value); setFile(undefined); }} />}</Field>
        <p className="text-sm">Reuse the same key for later editions. Leave it blank for a version 1 file.</p>
        <Field label="Collection version">{p => <Input {...p} type="number" min={1} max={999999} value={metadata.version}
          onChange={e => changeMetadata({ version: Number(e.target.value) })} />}</Field>
        <Field label="Author">{p => <Input {...p} maxLength={120} value={metadata.author} onChange={e => changeMetadata({ author: e.target.value })} />}</Field>
        <Field label="Source credits and license">{p => <Input {...p} maxLength={1000} value={metadata.attribution} onChange={e => changeMetadata({ attribution: e.target.value })} />}</Field>
      </> : <label className="block">Collection file<input type="file" accept=".json,application/json" className="block w-full" onChange={event => {
        const upload = event.currentTarget.files?.[0];
        setChoices({}); event.currentTarget.value = ''; setFile(undefined); setPreview(undefined); setChosen([]);
        if (upload) void run(async () => {
          if (upload.size > 256000) throw new Error('Choose a collection file of at most 256 KB.');
          const uploaded: unknown = JSON.parse(await upload.text());
          const plan = await api.previewTableCollection(campaignId, uploaded);
          // Only display file content once the server has validated the entire manifest.
          setFile(uploaded as TableCollectionFile); setChosen(plan.resources.map(r => r.id)); setPreview(plan);
        });
      }} /></label>}
      {!exporting && file && <p>{file.metadata.title} · Version {file.metadata.version}{file.origin && ' · ' + file.origin.key}
        {file.metadata.author && ` · ${file.metadata.author}`}{file.metadata.attribution && ` · ${file.metadata.attribution}`}</p>}
      {tables.length > 0 && <fieldset className="max-h-48 space-y-1 overflow-y-auto"><legend>Include tables</legend>
        {tables.map(t => <label className="block" key={t.id}><input type="checkbox" checked={chosen.includes(t.id)} onChange={e => {
          setChoices({}); setChosen(e.target.checked ? [...chosen, t.id] : chosen.filter(id => id !== t.id)); setPreview(undefined);
          if (exporting) setFile(undefined);
        }} /> {t.name}</label>)}
      </fieldset>}
      {exporting ? <>
        <Button size="sm" disabled={!chosen.length || !metadata.title.trim() || (!!packageKey && !/^[a-z0-9][a-z0-9-]{0,47}$/.test(packageKey))} onClick={() => void run(async () => {
          setFile(await api.exportTableCollection(campaignId, chosen, metadata, packageKey || undefined));
        })}>Prepare collection file</Button>
        {file && <div><p>Included tables · {file.document.tables.map(t => t.name).join(', ')}</p>
          <a className="underline" download={`table-collection-${file.collectionId.slice(0, 8)}-v${file.metadata.version}.json`}
            href={'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(file))}>Download collection</a></div>}
      </> : file && <>
        <Button size="sm" disabled={!chosen.length} onClick={() => void run(async () => {
          setChoices({}); setPreview(await api.previewTableCollection(campaignId, file, chosen));
        })}>Review selected tables</Button>
        {preview && <section aria-label="Collection import preview"><ul>{preview.resources.map(r => <li key={r.id}>
          {r.name} · {r.status === 'present' ? 'Already installed' : r.status === 'conflict' ? 'Conflict' : 'New'}
          {r.dependency && ' · Required by a selected table'}
          {r.current && r.incoming && <details><summary>Compare {r.name}</summary>
            <div className="grid gap-2 sm:grid-cols-2">
              <TableVersion label="Installed" table={r.current} names={installedNames} />
              <TableVersion label="Incoming" table={r.incoming} names={incomingNames} />
            </div>
            <label>Version to use for {r.name}<select value={choices[r.id] ?? ''} className="input-cozy block"
              onChange={event => {
                const value = event.target.value;
                const next = { ...choices };
                if (value === 'local' || value === 'incoming') next[r.id] = value;
                else delete next[r.id];
                setChoices(next);
                setPreview({ ...preview, combined: null, problem: 'Review your choices before applying them.' });
              }}><option value="">Choose a version</option><option value="local">Keep installed table</option>
              <option value="incoming">Use incoming table</option></select></label>
          </details>}</li>)}</ul>
          {preview.resources.some(r => r.status === 'conflict') && <Button size="sm" variant="secondary"
            disabled={preview.resources.some(r => r.status === 'conflict' && !choices[r.id])}
            onClick={() => void run(async () => setPreview(await api.previewTableCollection(campaignId, file, chosen, {
              revision: preview.revision, decisions: Object.entries(choices).map(([id, use]) => ({ id, use })),
            })))}>Review conflict choices</Button>}
          {!preview.problem && !preview.combined && preview.resources.length > 0 && <p>No changes to apply.</p>}
          {preview.problem && <p role="alert">{preview.problem}</p>}
          {preview.combined && <Button size="sm" onClick={() => void run(async () => {
            if (preview.combined) onImported(await api.saveRandomTables(campaignId, { revision: preview.revision, document: preview.combined }));
          })}>Import reviewed tables</Button>}
        </section>}
      </>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </details>;
}
