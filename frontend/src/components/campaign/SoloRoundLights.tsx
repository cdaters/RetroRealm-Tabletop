import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Button from '@/components/ui/Button';
import { api } from '@/services/api';
import { socketClient } from '@/services/socket';
import { apiErrorText } from '@/utils/errors';

export default function SoloRoundLights({ campaignId }: { campaignId: string }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['solo-round-lights', campaignId],
    queryFn: () => api.soloRoundLights(campaignId),
    refetchInterval: 5000,
    retry: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => socketClient.onSoloRound(update => {
    if (update.campaignId === campaignId) {
      void client.invalidateQueries({ queryKey: ['solo-round-lights', campaignId] });
    }
  }), [campaignId, client]);

  async function send(command: NonNullable<Parameters<typeof api.soloRoundLights>[1]>) {
    setBusy(true);
    setError('');
    try { await api.soloRoundLights(campaignId, command); }
    catch (cause) { setError(apiErrorText(cause) ?? 'Could not save the round clock.'); }
    finally { await query.refetch(); setBusy(false); }
  }

  const state = query.data;
  return <section aria-label="Round-based lights" className="space-y-2 border-t border-moss-green/20 pt-3">
    <h3 className="font-semibold">Round-based lights</h3>
    {query.isPending && <p role="status">Loading light clock…</p>}
    {(error || query.isError) && <p role="alert" className="text-danger-ink">{error || 'Could not load the round clock.'}</p>}
    {state && <>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={state.enabled} disabled={busy || state.combat}
          onChange={event => void send({ enabled: event.target.checked })} /> Use ten-round fuel
      </label>
      {state.enabled && <p aria-live="polite">Completed rounds: {state.round}</p>}
      {state.enabled && (state.recovery ? <>
        <p>The server lost the active encounter. End that encounter to resume exploration with the saved fuel.</p>
        <Button size="sm" disabled={busy} onClick={() => void send({ encounter: state.recovery! })}>Recover round clock</Button>
      </> : state.combat ? <p>Group initiative advances the light clock when both sides finish a round.</p>
        : <Button size="sm" disabled={busy}
            onClick={() => void send({ expectedRound: state.round })}>Complete exploration round {state.round + 1}</Button>)}
    </>}
  </section>;
}
