import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Button from '@/components/ui/Button';
import Markdown from '@/components/common/Markdown';
import { downloadTextFile } from '@/utils/download';
import { api } from '@/services/api';

export default function SoloJournalTimeline({ campaignId }: { campaignId: string }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState('');
  const list = useQuery({
    queryKey: ['notes', campaignId, 'solo-journal'],
    queryFn: () => api.listNotes(campaignId),
    enabled: open,
  });
  const entry = useQuery({
    queryKey: ['notes', campaignId, 'solo-journal', selected],
    queryFn: () => api.getNote(campaignId, selected),
    enabled: open && Boolean(selected),
  });
  const entries = list.data?.notes.filter(note => /^Journal: |^Exploration: |^Solo (Oracle|prompt)$/.test(note.title))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  return <details className="space-y-3" onToggle={event => {
    setOpen(event.currentTarget.open);
    if (event.currentTarget.open) void list.refetch();
  }}>
    <summary className="cursor-pointer font-semibold">Journal timeline</summary>
    {open && list.isPending && <p role="status">Loading journal…</p>}
    {list.isError && <p role="alert" className="text-danger-ink">Could not load your private journal.</p>}
    {entries?.length === 0 && <p>Your saved solo entries appear here.</p>}
    {entries?.length ? <ol aria-label="Solo journal entries" className="space-y-1">
      {entries.map(note => <li key={note.id} className="flex flex-wrap items-center gap-2">
        <time dateTime={note.createdAt}>{new Date(note.createdAt).toLocaleString()}</time>
        <Button type="button" variant="secondary" size="sm" aria-pressed={selected === note.id}
          onClick={() => setSelected(note.id)}>{note.title}</Button>
      </li>)}
    </ol> : null}
    {entry.isError && <p role="alert" className="text-danger-ink">Could not open that journal entry.</p>}
    {entry.data && <article aria-label="Selected journal entry" className="note-markdown">
      <h4>{entry.data.note.title}</h4>
      <Button type="button" variant="secondary" size="sm" onClick={() => {
        const note = entry.data?.note;
        if (note) downloadTextFile('solo-journal-entry.md', `# ${note.title}\n\n${note.content}\n`, 'text/markdown');
      }}>Download this entry</Button>
      <Markdown>{entry.data.note.content}</Markdown>
    </article>}
  </details>;
}
