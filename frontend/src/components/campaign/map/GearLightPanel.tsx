import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { socketClient } from '@/services/socket';
import api from '@/services/api';
import { randomId } from '@/utils/uuid';
import { apiErrorMessage } from '@/utils/errors';
import type { GearLightCommand, GearLightView } from '@/types/gearLights';
import Button from '../../ui/Button';
import Modal from '../../ui/Modal';

type Intent = Omit<GearLightCommand, 'commandId' | 'tokenId' | 'characterVersion'>;
type Source = GearLightView['sources'][number];

function remaining(source: Source, serverNow: number) {
  return source.remainingRounds ?? Math.max(0, source.deadline ? source.deadline - serverNow : source.remainingMs);
}

export function GearLightPanel({ actorId, campaignId, mapId, tokenId, initialSourceId, initialSection, gm, close }: {
  actorId: string; campaignId: string; mapId: string; tokenId: string; initialSourceId?: string; initialSection?: 'supplies' | 'sources'; gm: boolean; close: () => void;
}) {
  const query = useQuery({ queryKey: ['gear-lights', campaignId, mapId, tokenId, actorId, gm], queryFn: () => api.getGearLights(campaignId, mapId, tokenId),
    refetchInterval: 10000, retry: false });
  const refetch = query.refetch;
  useEffect(() => socketClient.onSoloRound(update => {
    if (update.campaignId === campaignId) void refetch();
  }), [campaignId, refetch]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<GearLightCommand>();
  const [now, setNow] = useState(Date.now);
  const [independent, setIndependent] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [oil, setOil] = useState('');
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const data = query.data;
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (focused || !data || (!initialSourceId && !initialSection)) return;
    const row = document.getElementById(initialSourceId ? 'gear-source-' + initialSourceId : 'gear-' + initialSection);
    if (row) { row.focus(); setFocused(true); }
  }, [data, initialSourceId, initialSection, focused]);
  const mode = independent && (gm || data?.independent) ? 'independent' : 'shared';
  const allowedOil = data?.supplies.filter(row => row.kind === 'oil') ?? [];
  const oilItemId = allowedOil.find(row => row.itemId === oil)?.itemId ?? allowedOil[0]?.itemId;
  const recipientId = data?.recipients.find(r => r.id === recipient)?.id;
  async function send(command: GearLightCommand) {
    setBusy(true); setError('');
    try {
      await api.useGearLight(campaignId, mapId, command);
      setRetry(undefined);
    } catch (cause) {
      setError(apiErrorMessage(cause) || 'Could not confirm the equipment action.');
      setRetry(isAxiosError(cause) && (!cause.response || cause.response.status >= 500) ? command : undefined);
    } finally {
      await query.refetch(); setBusy(false);
    }
  }
  function act(intent: Intent) {
    if (data) void send({ ...intent, characterVersion: data.characterVersion, tokenId, commandId: randomId() });
  }
  async function policy(value: boolean) {
    setBusy(true); setError('');
    try { await api.setGearLightPolicy(campaignId, mapId, value); await query.refetch(); }
    catch (cause) { setError(apiErrorMessage(cause) || 'Could not change clock policy.'); }
    finally { setBusy(false); }
  }
  return <Modal open onClose={close} title="Carried Light" closeDisabled={busy}>
    {(error || query.isError) && <p role="alert" className="text-sm text-danger-ink">{error || 'Equipment is unavailable. Check the active map and token control.'}</p>}
    {retry && <Button disabled={busy} onClick={() => void send(retry)}>Retry the same action</Button>}
    {query.isLoading && <p role="status">Loading equipment…</p>}
    {data && !query.isError && <fieldset disabled={busy || !!retry} className="min-w-0 space-y-4">
      {gm && <div><Button size="sm" variant="secondary" onClick={() => void policy(!data.independent)}> {data.independent ? 'Use shared clocks for players' : 'Allow independent player clocks'}</Button></div>}
      {(gm || data.independent) && <label className="block text-sm"><input type="checkbox" checked={independent} onChange={e => setIndependent(e.target.checked)} /> Start an independent clock</label>}
      <h3 id="gear-supplies" data-autofocus={!initialSourceId && initialSection === 'supplies' ? '' : undefined} tabIndex={-1} className="font-semibold">Light supplies</h3>
      <p className="text-sm">Equipment uses {data.itemSlots} gear slots.</p>
      {!!allowedOil.length && <label className="block text-sm">Oil supply<select className="input-cozy block w-full" value={oilItemId} onChange={e => setOil(e.target.value)}>
        {allowedOil.map(row => <option key={row.itemId} value={row.itemId}>{row.name} × {row.quantity}</option>)}</select></label>}
      {data.supplies.filter(row => row.kind !== 'oil').map(row => <div key={row.itemId} className="flex flex-wrap items-center justify-between gap-2">
        <span>{row.name} × {row.quantity}{row.kind === 'lantern' && !oilItemId && <small className="block">One oil flask is needed to light this lantern.</small>}</span><Button size="sm" disabled={row.kind === 'lantern' && !oilItemId}
          onClick={() => act({ action: 'light', itemId: row.itemId, mode, ...(row.kind === 'lantern' && { oilItemId }) })}>
          {row.kind === 'lantern' ? 'Light with one oil flask' : 'Light one torch'}</Button></div>)}
      {!data.supplies.length && <p>No light supplies in this inventory.</p>}
      {!!data.recipients.length && <label className="block text-sm">Transfer to<select className="input-cozy block w-full" value={recipientId ?? ''} onChange={e => setRecipient(e.target.value)}>
        <option value="">Choose nearby token</option>{data.recipients.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
      <h3 id="gear-sources" data-autofocus={!initialSourceId && initialSection === 'sources' ? '' : undefined} tabIndex={-1} className="font-semibold">Carried and dropped lights</h3>
      {!data.sources.length && <p>No carried or reachable dropped lights.</p>}
      {data.sources.map(source => {
        const ms = remaining(source, data.serverTime + Math.max(0, now - query.dataUpdatedAt));
        const seconds = Math.ceil(ms / 1000);
        const target = { sourceId: source.id, revision: source.revision, clockRevision: source.clockRevision };
        const button = (label: string, intent: Intent, disabled = false) => <Button size="sm" variant="secondary" disabled={disabled} onClick={() => act({ ...intent, ...target })}>{label}</Button>;
        return <section key={source.id} id={'gear-source-' + source.id} data-autofocus={initialSourceId === source.id ? '' : undefined} tabIndex={-1} className="space-y-2 border-t border-ink/15 py-2"><h3 className="font-semibold">{source.name} · {source.held ? 'Carried' : 'On the ground'}</h3>
          {source.radiusSquares !== undefined && <p className="text-sm">Radius {source.radiusSquares} squares{source.sharedClock === undefined ? '' : source.sharedClock ? ' · Shared clock' : ' · Independent clock'}</p>}
          <p className="tabular-nums">{ms === 0 ? 'Fuel exhausted' : source.remainingRounds !== undefined
            ? `${source.remainingRounds} ${source.remainingRounds === 1 ? 'round' : 'rounds'} remaining`
            : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} fuel remaining`}</p>
          {source.kind === 'lantern' && source.held && <p className="text-sm text-ink-secondary">
            {!ms ? (oilItemId ? 'Refuel with one oil flask, then choose Relight. Cover and Uncover are available while it burns.' : 'An oil flask is needed to refuel this lantern.')
              : !source.lit ? 'Relight the lantern to use its cover.' : source.enabled ? 'Uncovered. Cover the lantern to hide its light while fuel continues to burn.' : 'Covered. Uncover the lantern to illuminate the map.'}
          </p>}
          <div className="flex flex-wrap gap-2">{source.held ? <>
            {source.lit && ms > 0 && button('Douse', { action: 'douse' })}
            {source.kind === 'lantern' && source.lit && ms > 0 && button(source.enabled ? 'Cover' : 'Uncover', { action: source.enabled ? 'cover' : 'uncover' })}
            {source.kind === 'lantern' && ms === 0 && button('Refuel with one flask', { action: 'refuel', oilItemId }, !oilItemId)}
            {!source.lit && ms > 0 && button('Relight', { action: 'relight', mode })}
            {source.kind === 'torch' && !ms && button('Discard spent torch', { action: 'discard' })}
            {source.kind === 'lantern' && button('Empty and stow lantern', { action: 'stow' })}
            {button('Drop', { action: 'drop' })}{button('Transfer', { action: 'transfer', targetTokenId: recipientId }, !recipientId)}
          </> : button('Pick up', { action: 'pickup' })}</div></section>;
      })}
    </fieldset>}
  </Modal>;
}
