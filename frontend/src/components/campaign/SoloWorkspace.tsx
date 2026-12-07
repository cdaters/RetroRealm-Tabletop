import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Compass } from 'lucide-react';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Select, Textarea } from '@/components/ui/Input';
import Modal from '@/components/ui/Modal';
import { api } from '@/services/api';
import { apiErrorText } from '@/utils/errors';
import SoloExploration from './SoloExploration';
import SoloLuck from './SoloLuck';
import SoloRoundLights from './SoloRoundLights';
import SoloPrompts from './SoloPrompts';
import SoloJournalTimeline from './SoloJournalTimeline';
import SoloJournalEntry from './SoloJournalEntry';
import type { OracleOdds, OracleResult } from '@/types/soloOracle';

export default function SoloWorkspace({ campaignId }: { campaignId: string }) {
  const query = useQueryClient();
  const refreshJournal = () => { void query.invalidateQueries({ queryKey: ['notes', campaignId, 'solo-journal'] }); };
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [question, setQuestion] = useState('');
  const [odds, setOdds] = useState<OracleOdds>('even');
  const [physical, setPhysical] = useState(false);
  const [faceText, setFaceText] = useState('');
  const [recorded, setRecorded] = useState(false);
  const [result, setResult] = useState<OracleResult>();

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await work(); }
    catch (err) { setError(apiErrorText(err) ?? (err instanceof Error ? err.message : 'Could not open the solo workspace.')); }
    finally { setBusy(false); }
  }
  async function load() {
    setOpen(true);
    await run(async () => setEnabled((await api.soloWorkspace(campaignId)).enabled));
  }
  async function choose(value: boolean) {
    const setting = await api.setSoloWorkspace(campaignId, value);
    setEnabled(setting.enabled);
    setResult(undefined);
    setRecorded(false);
  }
  async function ask() {
    const faces = physical ? faceText.trim().split(/[\s,]+/).map(Number) : undefined;
    setResult(await api.askSoloOracle(campaignId, question, odds, faces));
    setRecorded(false);
  }

  async function record() {
    if (!result) return;
    const answer = result.answer + (result.turnabout ? ', but…' : '') + (result.extreme ? ' (extreme)' : '');
    await api.createNote(campaignId, 'Solo Oracle', [
      result.question,
      `Odds: ${result.odds}. Dice: ${result.faces.join(', ')}. Kept: ${result.kept}.`,
      `Result: ${answer}.`,
      'Your interpretation',
    ].join('\n\n'));
    setRecorded(true);
    refreshJournal();
  }

  return <>
    <Button size="sm" variant="secondary" onClick={() => void load()}><Compass size={16} /> Solo workspace</Button>
    <Modal open={open} onClose={() => { if (!busy) setOpen(false); }} title="Solo workspace" icon={Compass}>
      <div className="space-y-4">
        {error && <p role="alert" className="text-danger-ink">{error}</p>}
        {enabled === undefined && !busy && <Button variant="secondary" onClick={() => void load()}>Try again</Button>}
        {enabled === false && <>
          <p>Ask the SoloDark Oracle a yes-or-no question in this Shadowdark campaign.</p>
          <p>Initiative, lighting and luck follow the campaign’s usual rules.</p>
          <Button disabled={busy} onClick={() => void run(() => choose(true))}>Enable SoloDark tools</Button>
        </>}
        {enabled && <>
          <form className="space-y-3" onSubmit={event => { event.preventDefault(); void run(ask); }}>
            <h3 className="font-semibold">Oracle</h3>
            <p>Ask a question in positive terms. Aim for up to three questions about one situation.</p>
            <Field label="Question">{props => <Textarea {...props} required maxLength={500} value={question}
              placeholder="Is anyone waiting by the gate?" onChange={event => setQuestion(event.target.value)} />}</Field>
            <Field label="Odds of yes">{props => <Select {...props} value={odds}
              onChange={event => setOdds(event.target.value as OracleOdds)}>
              <option value="unlikely">Unlikely · Lower of two</option>
              <option value="even">Even chance · One die</option>
              <option value="likely">Likely · Higher of two</option>
            </Select>}</Field>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={physical} onChange={event => setPhysical(event.target.checked)} />
              Enter physical dice
            </label>
            {physical && <Field label={odds === 'even' ? 'Enter one d20 face' : 'Enter both d20 faces'}>{props =>
              <Input {...props} required value={faceText} placeholder={odds === 'even' ? '12' : '4 17'}
                onChange={event => setFaceText(event.target.value)} />}
            </Field>}
            <Button type="submit" disabled={busy || !question.trim()}>{physical ? 'Read the dice' : 'Roll the Oracle'}</Button>
          </form>
          {result && <section aria-label="Oracle result" aria-live="polite" className="space-y-2 border-t border-moss-green/20 pt-3">
            <p>{result.question}</p>
            <p>Dice {result.faces.join(', ')} · Kept {result.kept}</p>
            <p className="font-semibold capitalize">{result.answer}{result.turnabout && ', but…'}</p>
            {result.extreme && <p>Extreme outcome</p>}
            {result.answer === 'twist' && <p>Choose an unexpected change or use a prompt to interpret it.</p>}
            <Button size="sm" variant="secondary" disabled={busy || recorded} onClick={() => void run(record)}>
              Save answer to private notes
            </Button>
            {recorded && <p role="status">Saved to your private Notes.</p>}
          </section>}
          {open && <>
            <SoloRoundLights campaignId={campaignId} />
            <SoloLuck campaignId={campaignId} />
          </>}
          <SoloPrompts campaignId={campaignId} onSaved={refreshJournal} />
          <SoloJournalEntry campaignId={campaignId} onSaved={refreshJournal} />
          {open && <>
            <SoloExploration campaignId={campaignId} onSaved={refreshJournal} />
            <SoloJournalTimeline campaignId={campaignId} />
          </>}
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(() => choose(false))}>Disable SoloDark tools</Button>
        </>}
      </div>
    </Modal>
  </>;
}
