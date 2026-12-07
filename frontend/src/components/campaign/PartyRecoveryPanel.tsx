import { useCallback, useEffect, useState } from 'react';
import api, { type PartyReview, type PartyReviewEntry } from '@/services/api';
import type { CampaignMembership } from '@/types';
import { apiErrorMessage } from '@/utils/errors';
import Button from '@/components/ui/Button';

function Entry({ entry, campaignId, members, characters, refresh }: {
  entry: PartyReviewEntry; campaignId: string; members: CampaignMembership[]; characters: PartyReview['characters']; refresh: () => Promise<void>;
}) {
  const [action, setAction] = useState(''), [target, setTarget] = useState('');
  const [controllers, setControllers] = useState<Record<number,string>>({});
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const names = new Map(members.map(m => [m.userId, m.user?.displayName ?? m.userId]));
  async function apply() {
    setBusy(true); setError('');
    try {
      const choices = entry.controllerSlots.map(slot => ({ slot, playerId: controllers[slot] || null }));
      await api.resolveParty(campaignId, entry.id, action === 'exclude' ? { action } :
        action === 'link' ? { action, characterId: target, controllers: choices } : { action: 'create', ownerId: target, controllers: choices });
      await refresh();
    } catch (e) { setError(apiErrorMessage(e) ?? 'Could not apply the party review.'); }
    finally { setBusy(false); }
  }
  return <fieldset disabled={busy} className="space-y-2 border-t py-3">
    <legend className="text-sm font-semibold">{entry.name} · source owner {entry.ownerSlot}</legend>
    <p className="text-xs">{entry.tokens} tokens · {entry.items} inventory entries · {entry.magic} tracked magic items · {entry.lights} carried lights</p>
    <select aria-label={'Recovery choice for '+entry.name} value={action} onChange={e => { setAction(e.target.value); setTarget(''); }}>
      <option value="">Leave privately pending</option><option value="create">Restore a separate sheet and inventory</option>
      {!entry.lights && <option value="link">Link tokens to an existing sheet and discard the archived inventory</option>}
      <option value="exclude">Exclude this sheet, inventory and token assignments</option>
    </select>
    {['create','link'].includes(action) && <>
      <select aria-label={action === 'create' ? 'Destination owner' : 'Destination sheet'} value={target} onChange={e => setTarget(e.target.value)}>
        <option value="">Choose {action === 'create' ? 'an owner' : 'a sheet'}</option>
        {action === 'create' ? members.filter(m => m.role !== 'SPECTATOR').map(m => <option key={m.userId} value={m.userId}>{names.get(m.userId)}</option>) :
          characters.map(c => <option key={c.id} value={c.id}>{c.name} · {names.get(c.userId)} · {c.id.slice(-8)}</option>)}
      </select>
      {entry.controllerSlots.map(slot => <label key={slot} className="block text-sm">Token controller {slot}{' '}
        <select value={controllers[slot] ?? ''} onChange={e => setControllers({ ...controllers, [slot]: e.target.value })}>
          <option value="">No player control</option>{members.filter(m => m.role === 'PLAYER').map(m => <option key={m.userId} value={m.userId}>{names.get(m.userId)}</option>)}
        </select></label>)}
    </>}
    {action && <Button type="button" variant="secondary" disabled={busy || (action !== 'exclude' && !target)} onClick={apply}>Apply reviewed choice</Button>}
    {error && <p role="alert">{error}</p>}
  </fieldset>;
}
export default function PartyRecoveryPanel({ campaignId, members }: { campaignId: string; members: CampaignMembership[] }) {
  const [review, setReview] = useState<PartyReview>(), [error, setError] = useState('');
  const refresh = useCallback(async () => { setReview(await api.getPartyRecovery(campaignId)); setError(''); }, [campaignId]);
  useEffect(() => { void refresh().catch(e => setError(apiErrorMessage(e) ?? 'Could not load party recovery.')); }, [refresh]);
  if (error) return <p role="alert">{error} <button onClick={() => void refresh().catch(() => {})}>Retry</button></p>;
  if (!review?.entries.length) return null;
  return <section className="space-y-2"><h3 className="font-semibold">Review imported party</h3>
    <p className="text-sm">Invite each owner first. Sheets stay private until you apply a choice. Select token controllers separately.</p>
    {review.entries.map(entry => <Entry key={entry.id} {...{ entry, campaignId, members, refresh }} characters={review.characters} />)}
  </section>;
}
