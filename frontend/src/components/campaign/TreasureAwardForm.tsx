import { ShareDetails } from './TreasureAwardHistory';
import { useState } from 'react';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Select } from '@/components/ui/Input';
import { api } from '@/services/api';
import { apiErrorText } from '@/utils/errors';
import { randomId } from '@/utils/uuid';
import type { AwardPlan, AwardReview, AwardSummary, TreasureParcel, TreasureWorkspace } from '@/types/treasure';

export default function TreasureAwardForm({ campaignId, parcel, workspace, roster, onRosterChange, xpOverride, onApplied }: {
  roster: string[]; onRosterChange: (ids: string[]) => void;
  campaignId: string; parcel: TreasureParcel; workspace: TreasureWorkspace; xpOverride: number | null; onApplied: () => Promise<unknown>;
}) {
  const [remainder, setRemainder] = useState('');
  const [items, setItems] = useState<Record<number, string>>({});
  const [review, setReview] = useState<{ result: AwardReview; plan: AwardPlan; requestId: string }>();
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [receipt, setReceipt] = useState<AwardSummary>();
  const recipients = workspace.characters.filter(c => roster.includes(c.id));
  const options = recipients.map(c => <option key={c.id} value={c.id}>{c.name}</option>);
  function invalidate() { setReview(undefined); setReceipt(undefined); setError(''); }
  const plan: AwardPlan = { id: parcel.id, revision: parcel.revision, recipients: recipients.map(c => c.id),
    remainderTo: roster.includes(remainder) ? remainder : null,
    itemRecipients: parcel.contents.items.map((_, i) => roster.includes(items[i]) ? items[i] : null), xpOverride };
  async function perform(confirm: boolean) {
    setBusy(true); setError('');
    try {
      if (confirm && review) {
        const result = await api.treasureAward(campaignId, review.plan, { requestId: review.requestId, digest: review.result.digest });
        setReceipt(result.summary); setReview(undefined); await onApplied();
      } else {
        setReview(undefined); setReceipt(undefined);
        setReview({ result: await api.treasureAward(campaignId, plan), plan, requestId: randomId() });
      }
    } catch (cause) { setError(apiErrorText(cause) ?? 'Could not complete the sheet award.'); }
    finally { setBusy(false); }
  }
  return <details className="border-t pt-2"><summary className="cursor-pointer font-semibold">Award to character sheets</summary>
    <fieldset disabled={busy} className="mt-2 space-y-2">
      {!workspace.characters.length && <p>No eligible Shadowdark character sheets in this campaign.</p>}
      {workspace.characters.map(c => <label key={c.id} className="block"><input type="checkbox" checked={roster.includes(c.id)}
        onChange={e => { invalidate(); onRosterChange(e.target.checked ? [...roster, c.id] : roster.filter(id => id !== c.id)); }} /> {c.name}</label>)}
      {recipients.length > 0 && <>
        <Field label="Remaining coins">{p => <Select {...p} value={plan.remainderTo ?? ''} onChange={e => { invalidate(); setRemainder(e.target.value); }}>
          <option value="">Leave unassigned</option>{options}</Select>}</Field>
        {parcel.contents.items.map((item, i) => <Field key={i} label={'Give ' + item.count + ' × ' + item.name + ' to'}>{p =>
          <Select {...p} value={plan.itemRecipients[i] ?? ''} onChange={e => { invalidate(); setItems({ ...items, [i]: e.target.value }); }}>
            <option value="">Leave unassigned</option>{options}</Select>}</Field>)}
        <Button size="sm" variant="secondary" onClick={() => void perform(false)}>Preview sheet updates</Button>
      </>}
      {review && JSON.stringify(review.plan) === JSON.stringify(plan) && <section aria-label="Sheet update preview">
        <ShareDetails summary={review.result.summary} />
        {parcel.contents.items.some((_, i) => !review.plan.itemRecipients[i]) && <p>Items left unassigned · {parcel.contents.items
          .filter((_, i) => !review.plan.itemRecipients[i]).map(item => item.count + ' × ' + item.name).join(', ')}</p>}
        <Button size="sm" onClick={() => void perform(true)}>Apply reviewed awards</Button>
      </section>}
      {receipt && <section role="status"><strong>Awards recorded</strong><ShareDetails summary={receipt} /></section>}
      {error && <p role="alert" className="text-danger-ink">{error}</p>}
    </fieldset>
  </details>;
}
