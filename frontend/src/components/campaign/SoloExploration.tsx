import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { api } from '@/services/api';
import type { RandomTableRoll } from '@/types/randomTables';
import { apiErrorText } from '@/utils/errors';

const procedures = ['Dungeon name', 'Room description', 'Environment', 'Encounter', 'Treasure', 'Location', 'Travel', 'Decider'];
const minutesPerDay = 1440;

function clockText(minute: number) {
  const day = Math.floor(minute / minutesPerDay) + 1;
  const hour = String(Math.floor((minute % minutesPerDay) / 60)).padStart(2, '0');
  return `Day ${day}, ${hour}:${String(minute % 60).padStart(2, '0')}`;
}

export default function SoloExploration({ campaignId, onSaved }: { campaignId: string; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const tables = useQuery({
    queryKey: ['solo-exploration-tables', campaignId], queryFn: () => api.randomTables(campaignId), enabled: open,
  });
  const clock = useQuery({
    queryKey: ['solo-game-time', campaignId], queryFn: () => api.soloGameTime(campaignId), enabled: open,
  });
  const [kind, setKind] = useState(procedures[0]);
  const [tableId, setTableId] = useState('');
  const [roll, setRoll] = useState<RandomTableRoll>();
  const [faces, setFaces] = useState<number[][]>([]);
  const [faceText, setFaceText] = useState('');
  const [interpretation, setInterpretation] = useState('');
  const [location, setLocation] = useState('');
  const [travel, setTravel] = useState('10');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setFeedback('');
    setError('');
    try { await work(); }
    catch (cause) { setError(apiErrorText(cause) ?? 'Could not finish this exploration action.'); }
    finally { setBusy(false); }
  }

  async function draw(manual?: number[][]) {
    if (!tables.data) return;
    const next = await api.rollRandomTable(campaignId, tables.data.revision, tableId, manual);
    setFaces(manual ?? []);
    setFaceText('');
    setRoll(next);
  }

  async function setTime(minute: number) {
    if (!clock.data) return;
    try { await api.soloGameTime(campaignId, { expectedMinute: clock.data.minute, minute }); }
    finally { await clock.refetch(); }
  }

  async function save() {
    const result = roll?.steps.map(step => `${step.name}: ${step.text} (dice ${step.faces.join(', ')})`) ?? [];
    await api.createNote(campaignId, `Exploration: ${kind}`, [
      clock.data?.minute == null ? '' : `Game time: ${clockText(clock.data.minute)}`,
      location.trim() ? `Location: ${location.trim()}` : '',
      ...result,
      interpretation.trim(),
    ].filter(Boolean).join('\n\n'));
    onSaved();
    setInterpretation('');
    setRoll(undefined);
    setFeedback('Saved to your private journal.');
  }

  const minute = clock.data?.minute;
  const travelMinutes = Number(travel);
  const canAdvance = Number.isSafeInteger(travelMinutes) && travelMinutes > 0 && (minute ?? 0) + travelMinutes <= 2147483647;

  return <details className="space-y-3 border-t border-moss-green/20 pt-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Exploration tools</summary>
    {open && <>
      <section aria-label="Game time" className="space-y-2">
        {clock.isPending && <p role="status">Loading game time…</p>}
        {clock.isError && <p role="alert" className="text-danger-ink">Could not load game time.</p>}
        {minute === null && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(() => setTime(0))}>
          Start game time
        </Button>}
        {minute != null && <form className="space-y-2" onSubmit={event => {
          event.preventDefault();
          if (canAdvance) void run(() => setTime(minute + travelMinutes));
        }}>
          <p aria-live="polite">{clockText(minute)}</p>
          <Field label="Minutes to advance">{props => <Input {...props} type="number" min="1" required value={travel}
            onChange={event => setTravel(event.target.value)} />}</Field>
          <Button size="sm" type="submit" disabled={busy || !canAdvance}>Advance game time</Button>
        </form>}
      </section>
      {error && <p role="alert" className="text-danger-ink">{error}</p>}
      {feedback && <p role="status">{feedback}</p>}
      <Field label="Exploration procedure">{props => <Select {...props} value={kind} disabled={busy}
        onChange={event => { setKind(event.target.value); setRoll(undefined); }}>
        {procedures.map(procedure => <option key={procedure}>{procedure}</option>)}
      </Select>}</Field>
      <Field label="Exploration table">{props => <Select {...props} value={tableId} disabled={busy} onChange={event => {
        setTableId(event.target.value);
        setRoll(undefined);
      }}>
        <option value="">Choose a table</option>
        {tables.data?.document.tables.map(table => <option key={table.id} value={table.id}>{table.name}</option>)}
      </Select>}</Field>
      {tables.isError && <p role="alert" className="text-danger-ink">Could not load the campaign tables.</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || !tableId} onClick={() => void run(() => draw())}>Roll exploration table</Button>
        <Button size="sm" variant="secondary" disabled={busy || !tableId} onClick={() => void run(() => draw([]))}>Enter exploration dice</Button>
      </div>
      {roll?.steps.map((step, index) => <p key={index}>{step.text} <span className="text-ink-muted">({step.faces.join(', ')})</span></p>)}
      {roll?.pending && <form className="space-y-2" onSubmit={event => {
        event.preventDefault();
        void run(() => draw([...faces, faceText.trim().split(/[\s,]+/).map(Number)]));
      }}>
        <Field label={`Enter ${roll.pending.count} dice from 1 to ${roll.pending.sides}`}>{props => <Input {...props} required
          value={faceText} onChange={event => setFaceText(event.target.value)} />}</Field>
        <Button size="sm" type="submit" disabled={busy}>Use these exploration dice</Button>
      </form>}
      <Field label="Where are you?">{props => <Input {...props} maxLength={160} value={location}
        onChange={event => setLocation(event.target.value)} />}</Field>
      <Field label="What did you discover?">{props => <Textarea {...props} maxLength={8000} value={interpretation}
        onChange={event => setInterpretation(event.target.value)} />}</Field>
      <Button size="sm" variant="secondary" disabled={busy || Boolean(roll?.pending)
        || (!interpretation.trim() && !roll?.steps.length)} onClick={() => void run(save)}>
        Save exploration entry
      </Button>
    </>}
  </details>;
}
