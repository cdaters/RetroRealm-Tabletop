import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '@/services/api';
import Button from '@/components/ui/Button';
import { apiErrorMessage } from '@/utils/errors';
import type { CampaignSources } from '@/types/shadowdark-library';

function SourceForm({ id, listing, reload }: { id: string; listing: CampaignSources; reload: () => Promise<unknown> }) {
  const [selected, setSelected] = useState(listing.packs.filter(p => p.enabled).map(p => p.id));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { await api.changeShadowdarkSources(id, listing.revision, selected); await reload(); }
    catch (error) { setError(apiErrorMessage(error) ?? 'Source settings could not be saved.'); }
    finally { setBusy(false); }
  }
  return <fieldset disabled={busy} className="space-y-2">
    <legend className="font-semibold">Shadowdark character sources</legend>
    {listing.packs.length === 0 && <p className="text-sm">An administrator can share packs from the Content Library.</p>}
    {listing.packs.map(pack => <label key={pack.id} className="flex items-center gap-2"><input type="checkbox" checked={selected.includes(pack.id)}
      disabled={!listing.managed} onChange={e => setSelected(e.target.checked ? [...selected, pack.id] : selected.filter(id => id !== pack.id))} />
      {pack.name} · v{pack.version}{pack.enabled && <span className="text-sm text-ink-secondary">{pack.available} available</span>}</label>)}
    {listing.packs.length > 0 && (listing.managed ? <Button type="button" variant="secondary" size="sm" onClick={() => void save()}>Confirm campaign sources</Button>
      : <p>Ask an administrator to enable managed content.</p>)}
    {error && <p role="alert">{error} <Button type="button" variant="ghost" onClick={() => void reload()}>Reload</Button></p>}
  </fieldset>;
}

export default function ShadowdarkSourceSettings({ campaignId }: { campaignId: string }) {
  const query = useQuery({ queryKey: ['shadowdark-sources', campaignId], queryFn: () => api.shadowdarkCampaignSources(campaignId), retry: false });
  if (!query.data) return <p role="status">{query.isError ? 'Could not load character sources.' : 'Loading character sources…'}</p>;
  return <SourceForm key={query.data.revision} id={campaignId} listing={query.data} reload={query.refetch} />;
}
