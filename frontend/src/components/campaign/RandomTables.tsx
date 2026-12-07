import { useState } from 'react';
import { Dices } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { api } from '@/services/api';
import { apiErrorText } from '@/utils/errors';
import { pastedTablePreview, type PasteFormat } from '@/utils/tableImport/preview';
import { randomId } from '@/utils/uuid';
import { MessageType } from '@/types';
import type { RandomTable, RandomTableLibrary, RandomTableRoll, TableEntry } from '@/types/randomTables';

import TableCollections from './TableCollections';

export default function RandomTables({ campaignId, onUseResult, resultAction = 'Find encounter from result' }: { campaignId: string; resultAction?: string; onUseResult?: (text: string) => void }) {
  const { socket } = useWebSocket();
  const [open, setOpen] = useState(false);
  const [library, setLibrary] = useState<RandomTableLibrary>();
  const [selected, setSelected] = useState('');
  const [paste, setPaste] = useState('');
  const [pasteFormat, setPasteFormat] = useState<PasteFormat>('markdown');
  const [draft, setDraft] = useState<RandomTable>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [roll, setRoll] = useState<RandomTableRoll>();
  const [faces, setFaces] = useState<number[][]>([]);
  const [faceText, setFaceText] = useState('');
  const table = library?.document.tables.find(row => row.id === selected);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await work(); }
    catch (err) { setError(apiErrorText(err) ?? (err instanceof Error ? err.message : 'Could not complete the table action.')); }
    finally { setBusy(false); }
  }

  async function load() {
    setOpen(true);
    await run(async () => {
      const data = await api.randomTables(campaignId);
      setLibrary(data);
      setSelected(data.document.tables.some(row => row.id === selected) ? selected : data.document.tables[0]?.id ?? '');
      setDraft(undefined);
      setRoll(undefined);
    });
  }

  async function save(tables: RandomTable[], focus = selected) {
    if (!library) return;
    const stored = await api.saveRandomTables(campaignId, { revision: library.revision, document: { version: 1, tables } });
    setLibrary(stored);
    setSelected(stored.document.tables.some(row => row.id === focus) ? focus : stored.document.tables[0]?.id ?? '');
    setDraft(undefined);
    setRoll(undefined);
    setNotice('Tables saved.');
  }

  async function rollTable(manual?: number[][]) {
    if (!library || !table) return;
    const result = await api.rollRandomTable(campaignId, library.revision, table.id, manual);
    setFaces(manual ?? []);
    setRoll(result);
    setFaceText('');
  }

  async function share() {
    if (!socket || !roll || roll.pending) return;
    const content = ['Table result', ...roll.steps.map(step => `${step.name} (${step.total}): ${step.text}`)].join('\n');
    const result = await socket.sendChatMessage({ content, type: MessageType.GM, clientId: randomId() });
    if (!result.ok) throw new Error(result.error);
    setNotice('Shared in campaign chat.');
  }

  function updateEntry(index: number, patch: Partial<TableEntry>) {
    if (draft) setDraft({ ...draft, entries: draft.entries.map((entry, i) => i === index ? { ...entry, ...patch } : entry) });
  }

  return <>
    <Button variant="secondary" size="sm" onClick={() => void load()}><Dices size={16} /> Random tables</Button>
    <Modal open={open} onClose={() => { if (!busy) setOpen(false); }} title="Random tables" icon={Dices} size="lg">
      <div className="space-y-4">
        {error && <p role="alert" className="text-danger-ink">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {library && <>
          {!draft && <>
            <Field label="Table">{props => <Select {...props} value={selected} onChange={e => { setSelected(e.target.value); setRoll(undefined); }}>
              <option value="">Choose a table</option>
              {library.document.tables.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
            </Select>}</Field>
            {table?.description && <p>{table.description}</p>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={busy} onClick={() => setDraft({
                id: randomId(), name: '', kind: 'range', dice: 'd6', entries: [{ from: 1, to: 6, text: '' }],
              })}>New table</Button>
              {table && <>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => { setDraft(table); setRoll(undefined); }}>Edit table</Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(() => rollTable())}>Roll dice</Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(() => rollTable([]))}>Enter physical dice</Button>
              </>}
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => void load()}>Reload tables</Button>
            </div>
          </>}
          {draft && <>
            <Field label="Table name">{props => <Input {...props} value={draft.name} maxLength={100} onChange={e => setDraft({ ...draft, name: e.target.value })} />}</Field>
            <Field label="Description">{props => <Textarea {...props} value={draft.description ?? ''} maxLength={500} onChange={e => setDraft({ ...draft, description: e.target.value })} />}</Field>
            <Field label="Results by">{props => <Select {...props} value={draft.kind} onChange={e => {
              const kind = e.target.value === 'weighted' ? 'weighted' : 'range';
              const { id, name, description, entries } = draft;
              setDraft({
                id, name, description, kind, ...(kind === 'range' ? { dice: 'd6' } : {}),
                entries: entries.map(({ text, next }) => ({ text, next, ...(kind === 'weighted' ? { weight: 1 } : { from: 1, to: 6 }) })),
              });
            }}><option value="range">Dice ranges</option><option value="weighted">Weights</option></Select>}</Field>
            {draft.kind === 'range' && <Field label="Dice expression">{props => <Input {...props} value={draft.dice ?? ''} onChange={e => setDraft({ ...draft, dice: e.target.value })} />}</Field>}
            {draft.entries.map((entry, index) => <fieldset key={index} className="space-y-2 rounded border border-moss-green/30 p-3">
              <legend className="px-1">Result {index + 1}</legend>
              <div className="flex gap-2">
                {'weight' in entry
                  ? <Field label="Weight">{props => <Input {...props} type="number" min={1} value={entry.weight} onChange={e => updateEntry(index, { weight: Number(e.target.value) })} />}</Field>
                  : <>
                    <Field label="From">{props => <Input {...props} type="number" value={entry.from} onChange={e => updateEntry(index, { from: Number(e.target.value) })} />}</Field>
                    <Field label="Through">{props => <Input {...props} type="number" value={entry.to} onChange={e => updateEntry(index, { to: Number(e.target.value) })} />}</Field>
                  </>}
              </div>
              <Field label="Result text">{props => <Textarea {...props} value={entry.text} maxLength={1000} onChange={e => updateEntry(index, { text: e.target.value })} />}</Field>
              <Field label="Then roll another table">{props => <Select {...props} value={entry.next ?? ''} onChange={e => updateEntry(index, { next: e.target.value || undefined })}>
                <option value="">Finish here</option>
                {library.document.tables.filter(row => row.id !== draft.id).map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
              </Select>}</Field>
              <Button size="sm" variant="secondary" disabled={draft.entries.length === 1} onClick={() =>
                setDraft({ ...draft, entries: draft.entries.filter((_, i) => i !== index) })}>Remove result {index + 1}</Button>
            </fieldset>)}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" disabled={draft.entries.length >= 100} onClick={() =>
                setDraft({ ...draft, entries: [...draft.entries, { text: '', ...(draft.kind === 'weighted' ? { weight: 1 } : { from: 1, to: 1 }) }] })}>Add result</Button>
              <Button size="sm" disabled={busy} onClick={() => void run(() => save([
                ...library.document.tables.filter(row => row.id !== draft.id), draft,
              ], draft.id))}>Save table</Button>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => setDraft(undefined)}>Cancel</Button>
              {library.document.tables.some(row => row.id === draft.id) &&
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(() =>
                  save(library.document.tables.filter(row => row.id !== draft.id)))}>Delete table</Button>}
            </div>
          </>}
          {!draft && roll && <section aria-label="Table result" className="space-y-2">
            <ol aria-live="polite" className="space-y-2">
              {roll.steps.map((step, index) => <li key={index}>
                <strong>{step.name}</strong> ({step.faces.join(', ')} → {step.total})<p className="whitespace-pre-wrap">{step.text}</p>
              </li>)}
            </ol>
            {roll.pending ? <form className="space-y-2" onSubmit={e => {
              e.preventDefault();
              const input = faceText.trim().split(/[\s,]+/).map(Number);
              void run(() => rollTable([...faces, input]));
            }}>
              <Field label={`${roll.pending.name}: enter ${roll.pending.count} dice (1–${roll.pending.sides})`}>{props =>
                <Input {...props} value={faceText} required onChange={e => setFaceText(e.target.value)} placeholder="Space-separated dice faces" />}
              </Field>
              <Button size="sm" type="submit" disabled={busy}>Use these dice</Button>
            </form> : <Button size="sm" variant="secondary" disabled={busy || !socket || notice === 'Shared in campaign chat.'}
              onClick={() => void run(share)}>Share result in chat</Button>}
            {!roll.pending && onUseResult && roll.steps.length > 0 && <Button size="sm" variant="secondary" onClick={() => {
              onUseResult(roll.steps[roll.steps.length - 1].text); setOpen(false);
            }}>{resultAction}</Button>}
          </section>}
          {!draft && <div className="space-y-2 border-t border-moss-green/20 pt-3">
            <label className="block">
              Add tables from a file
              <input className="block max-w-full" type="file" accept=".json,application/json" disabled={busy}
                onChange={e => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  if (!file) return;
                  void run(async () => {
                    if (file.size > 256_000) throw new Error('Choose a table file smaller than 256 KB.');
                    const imported = JSON.parse(await file.text()) as RandomTableLibrary['document'];
                    if (imported.version !== 1 || !Array.isArray(imported.tables)) throw new Error('Choose a version 1 table file.');
                    await save([...library.document.tables, ...imported.tables], imported.tables[0]?.id);
                  });
                }} />
            </label>
            <details className="space-y-2">
              <summary className="cursor-pointer">Paste a table</summary>
              <p>For a two-column table, use a dice expression or Weight as the first heading. For plain text, put one equally likely result on each line.</p>
              <Field label="Pasted table format">{props => <Select {...props} value={pasteFormat}
                onChange={event => setPasteFormat(event.target.value as PasteFormat)}>
                <option value="markdown">Markdown</option><option value="csv">CSV</option>
                <option value="tsv">TSV</option><option value="text">Plain text</option>
              </Select>}</Field>
              <Field label="Table text">{props => <Textarea {...props} maxLength={125000} value={paste}
                onChange={event => setPaste(event.target.value)} />}</Field>
              <Button size="sm" disabled={busy || !paste.trim()} onClick={() => void run(async () => {
                const preview = pastedTablePreview(paste, pasteFormat, randomId());
                setDraft(preview);
                setRoll(undefined);
              })}>Review pasted table</Button>
            </details>
            <TableCollections key={campaignId + library.revision} campaignId={campaignId} library={library}
              onImported={stored => { setLibrary(stored); setRoll(undefined); setNotice('Selected collection tables imported.'); }} />
            <a className="underline" download="random-tables.json"
              href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(library.document, null, 2))}`}>Download table file</a>
          </div>}
        </>}
      </div>
    </Modal>
  </>;
}
