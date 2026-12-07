import { useState } from 'react';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Select } from '@/components/ui/Input';
import { api } from '@/services/api';
import { apiErrorText } from '@/utils/errors';
import type { RandomTableLibrary, RandomTableRoll } from '@/types/randomTables';

interface PromptDrawProps {
  label: 'Verb' | 'Noun';
  campaignId: string;
  library: RandomTableLibrary;
  id: string;
  select: (id: string) => void;
  initial?: RandomTableRoll;
  disabled: boolean;
  reportBusy: (busy: boolean) => void;
  onResult: (result: RandomTableRoll | undefined) => void;
}

function PromptDraw({ label, campaignId, library, id, select, initial, disabled, reportBusy, onResult }: PromptDrawProps) {
  const [roll, setRoll] = useState(initial);
  const [faces, setFaces] = useState<number[][]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function draw(manual?: number[][]) {
    setBusy(true);
    reportBusy(true);
    setError('');
    onResult(undefined);
    try {
      const result = await api.rollRandomTable(campaignId, library.revision, id, manual);
      setRoll(result);
      setFaces(manual ?? []);
      setText('');
      if (!result.pending) onResult(result);
    } catch (err) {
      setError(apiErrorText(err) ?? 'Could not roll this prompt.');
    } finally {
      setBusy(false);
      reportBusy(false);
    }
  }

  return <section className="space-y-2 rounded border border-moss-green/20 p-3" aria-label={`${label} prompt`}>
    <Field label={`${label} table`}>{props => <Select {...props} value={id} disabled={busy || disabled} onChange={event => {
      select(event.target.value);
      setRoll(undefined);
      onResult(undefined);
    }}>
      <option value="">Choose a table</option>
      {library.document.tables.map(table => <option key={table.id} value={table.id}>{table.name}</option>)}
    </Select>}</Field>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="secondary" disabled={!id || busy || disabled} onClick={() => void draw()}>Roll {label.toLowerCase()}</Button>
      <Button size="sm" variant="secondary" disabled={!id || busy || disabled} onClick={() => void draw([])}>Enter physical dice</Button>
    </div>
    {error && <p role="alert" className="text-danger-ink">{error}</p>}
    {roll?.steps.map((step, i) => <p key={i} aria-live="polite">{step.text} <span className="text-ink-muted">({step.faces.join(', ')} → {step.total})</span></p>)}
    {roll?.pending && <form className="space-y-2" onSubmit={event => {
      event.preventDefault();
      void draw([...faces, text.trim().split(/[\s,]+/).map(Number)]);
    }}>
      <Field label={`Enter ${roll.pending.count} dice from 1 to ${roll.pending.sides} for ${roll.pending.name}`}>{props =>
        <Input {...props} required value={text} onChange={event => setText(event.target.value)} />}
      </Field>
      <Button size="sm" type="submit" disabled={busy || disabled}>Use these dice</Button>
    </form>}
  </section>;
}

export default function SoloPrompts({ campaignId, onSaved }: { campaignId: string; onSaved: () => void }) {
  const [library, setLibrary] = useState<RandomTableLibrary>();
  const [verb, setVerb] = useState<RandomTableRoll>();
  const [noun, setNoun] = useState<RandomTableRoll>();
  const [verbId, setVerbId] = useState('');
  const [nounId, setNounId] = useState('');
  const [verbBusy, setVerbBusy] = useState(false);
  const [nounBusy, setNounBusy] = useState(false);
  const [generated, setGenerated] = useState<{ count: number; verb: RandomTableRoll; noun: RandomTableRoll }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await work(); }
    catch (err) { setError(apiErrorText(err) ?? 'Could not complete the prompt action.'); }
    finally { setBusy(false); }
  }
  async function load() {
    const tables = await api.randomTables(campaignId);
    setLibrary(tables);
    if (tables.revision !== library?.revision) {
      setVerb(undefined);
      setNoun(undefined);
      setSaved(false);
      setGenerated(undefined);
      setVerbId('');
      setNounId('');
    }
  }
  async function generate() {
    if (!library || !verbId || !nounId) return;
    const [verb, noun] = await Promise.all([verbId, nounId].map(id => api.rollRandomTable(campaignId, library.revision, id)));
    if (verb.pending || noun.pending) throw new Error('Could not finish the prompt rolls.');
    setGenerated(prior => ({ count: (prior?.count ?? 0) + 1, verb, noun }));
    setVerb(verb);
    setNoun(noun);
    setSaved(false);
  }
  async function record() {
    if (!verb || !noun) return;
    const render = (roll: RandomTableRoll) => roll.steps
      .map(step => `${step.text} [${step.name}, dice ${step.faces.join(', ')}, total ${step.total}]`).join('\n');
    await api.createNote(campaignId, 'Solo prompt', `Verb\n\n${render(verb)}\n\nNoun\n\n${render(noun)}\n\nYour interpretation\n\n`);
    setSaved(true);
    onSaved();
  }
  return <section aria-label="Narrative prompts" className="space-y-3 border-t border-moss-green/20 pt-3">
    <h3 className="font-semibold">Narrative prompts</h3>
    <p>Draw a verb and a noun from your campaign’s tables. Decide what they mean for the scene.</p>
    <Button size="sm" variant="secondary" disabled={busy || verbBusy || nounBusy} onClick={() => void run(load)}>
      {library ? 'Reload prompt tables' : 'Choose prompt tables'}
    </Button>
    {error && <p role="alert" className="text-danger-ink">{error}</p>}
    {library && (library.document.tables.length === 0 ? <p>Add a table under Campaign Info → Random tables first.</p> :
      <>
        <div className="grid gap-3 sm:grid-cols-2">
          <PromptDraw key={`verb-${library.revision}-${generated?.count}`} label="Verb" campaignId={campaignId} library={library}
            id={verbId} select={setVerbId} initial={generated?.verb} disabled={busy} reportBusy={setVerbBusy}
            onResult={result => { setVerb(result); setSaved(false); }} />
          <PromptDraw key={`noun-${library.revision}-${generated?.count}`} label="Noun" campaignId={campaignId} library={library}
            id={nounId} select={setNounId} initial={generated?.noun} disabled={busy} reportBusy={setNounBusy}
            onResult={result => { setNoun(result); setSaved(false); }} />
        </div>
        <Button size="sm" disabled={busy || verbBusy || nounBusy || !verbId || !nounId}
          onClick={() => void run(generate)}>Generate prompt</Button>
      </>)}
    {verb && noun && <Button size="sm" variant="secondary" disabled={busy || saved} onClick={() => void run(record)}>
      Save prompt to private notes
    </Button>}
    {saved && <p role="status">Saved to your private Notes. Add your interpretation there.</p>}
  </section>;
}
