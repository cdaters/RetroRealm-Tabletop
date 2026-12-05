import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '@/services/api';
import Button from '@/components/ui/Button';
import type { InstalledPack, LibraryListing, PackSummary } from '@/types/shadowdark-library';
import { apiErrorMessage } from '@/utils/errors';

function PackDetails({ pack }: { pack: PackSummary }) {
  return <div className="space-y-1 text-sm">
    <h3 className="text-base font-semibold">{pack.name} · v{pack.version}</h3>
    <p>{pack.attribution}</p>
    <p>{pack.count} definitions · Schema {pack.schemaVersion} · {pack.categories.join(', ')}</p>
    {pack.dependencies.length > 0 && <p>Requires {pack.dependencies.map(dep =>
      `${dep.packId} v${dep.minimumVersion}+${dep.optional ? ' (optional)' : ''}`).join(', ')}</p>}
  </div>;
}

function PackSettings({ pack, save, busy, managed }: {
  pack: InstalledPack; busy: boolean; managed: boolean; save: (shared: boolean, personal: boolean) => void;
}) {
  const [shared, setShared] = useState(pack.shareable);
  const [personal, setPersonal] = useState(pack.personal);
  return <article className="space-y-3 rounded-lg border border-ink/15 bg-paper p-4">
    <PackDetails pack={pack} />
    <p className="text-sm text-ink-secondary">{pack.available} available for personal characters · Selected in {pack.campaigns} campaign profiles</p>
    <label className="flex items-center gap-2"><input type="checkbox" checked={shared} onChange={e => {
      setShared(e.target.checked);
      if (!e.target.checked) setPersonal(false);
    }} />Allow browser sharing</label>
    <label className="flex items-center gap-2"><input type="checkbox" checked={personal} disabled={!shared}
      onChange={e => setPersonal(e.target.checked)} />Enable for personal characters and templates</label>
    <Button type="button" size="sm" variant="secondary" disabled={busy || (managed && shared === pack.shareable && personal === pack.personal)}
      onClick={() => save(shared, personal)}>Confirm source settings</Button>
  </article>;
}

function LibraryEditor({ library, reload }: { library: LibraryListing; reload: () => Promise<unknown> }) {
  const [preview, setPreview] = useState<{ file: unknown; pack: PackSummary; previousVersion: number | null }>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try { await work(); }
    catch (error) { setMessage(apiErrorMessage(error) ?? (error instanceof Error ? error.message : 'Library change failed.')); }
    finally { setBusy(false); }
  }
  async function previewFile(file: File) {
    setPreview(undefined);
    if (file.size > 900 * 1024) throw new Error('Choose one pack file of 900 KiB or less.');
    let candidate: unknown;
    try { candidate = JSON.parse(await file.text()); }
    catch { throw new Error('Choose a valid JSON pack file.'); }
    const result = await api.importShadowdarkPack(library.revision, candidate, false);
    setPreview({ file: candidate, ...result });
  }
  return <section className="space-y-4">
    <h2 className="text-xl font-semibold">Shadowdark Content Library</h2>
    {!library.managed && <p className="text-sm">Your first confirmed change saves the current catalog in the instance database. Subsequent edits and backups use that copy.</p>}
    <label className="block text-sm font-medium">Preview a local pack
      <input className="mt-1 block max-w-full" type="file" accept=".json,application/json" disabled={busy}
        onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void run(() => previewFile(file)); }} />
    </label>
    {preview && <section className="space-y-2 rounded border border-ink/20 p-3">
      <p className="font-medium">{preview.previousVersion ? `Update from v${preview.previousVersion}` : 'New pack'} · Validation passed</p>
      <PackDetails pack={preview.pack} />
      <Button type="button" disabled={busy} onClick={() => void run(async () => {
        await api.importShadowdarkPack(library.revision, preview.file, true);
        await reload();
      })}>Confirm {preview.previousVersion ? 'update' : 'installation'}</Button>
    </section>}
    {message && <div role="alert">{message} <Button type="button" variant="ghost" onClick={() => void reload()}>Reload library</Button></div>}
    {!library.packs.length && <p>No packs installed.</p>}
    <div className="grid gap-3 lg:grid-cols-2">{library.packs.map(pack =>
      <PackSettings key={pack.id} pack={pack} managed={library.managed} busy={busy} save={(shared, personal) => void run(async () => {
        await api.changeShadowdarkPolicy(library.revision, pack.id, shared, personal);
        await reload();
      })} />)}</div>
  </section>;
}

export default function ShadowdarkLibraryPanel() {
  const query = useQuery({ queryKey: ['admin-shadowdark-library'], queryFn: () => api.shadowdarkLibrary(), retry: false });
  if (query.isError) return <p role="alert">Could not load the content library. <Button onClick={() => void query.refetch()}>Retry</Button></p>;
  if (!query.data) return <p role="status">Loading content library…</p>;
  return <LibraryEditor key={query.data.revision} library={query.data} reload={query.refetch} />;
}
