import { useState } from 'react';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Textarea } from '@/components/ui/Input';
import { api } from '@/services/api';
import { apiErrorText } from '@/utils/errors';

export default function SoloJournalEntry({ campaignId, onSaved }: { campaignId: string; onSaved: () => void }) {
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [time, setTime] = useState('');
  const [narrative, setNarrative] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean }>();

  async function save() {
    setBusy(true);
    setFeedback(undefined);
    const body = [
      ...(time.trim() ? [`Game time: ${time.trim()}`] : []),
      ...(location.trim() ? [`Location: ${location.trim()}`] : []),
      narrative.trim(),
    ].filter(Boolean).join('\n\n');
    try {
      await api.createNote(campaignId, `Journal: ${title.trim()}`, body);
      onSaved();
      setTitle('');
      setLocation('');
      setTime('');
      setNarrative('');
      setFeedback({ text: 'Entry saved to your private Notes.', error: false });
    } catch (error) {
      setFeedback({ text: apiErrorText(error) ?? 'Could not save this journal entry.', error: true });
    } finally { setBusy(false); }
  }

  return <details className="space-y-3 border-t border-moss-green/20 pt-3">
    <summary className="cursor-pointer font-semibold">New journal entry</summary>
    <form className="space-y-3" onSubmit={event => { event.preventDefault(); void save(); }}>
      <Field label="Entry title">{props => <Input {...props} required maxLength={110} value={title}
        onChange={event => setTitle(event.target.value)} />}</Field>
      <Field label="Location">{props => <Input {...props} maxLength={160} value={location}
        onChange={event => setLocation(event.target.value)} />}</Field>
      <Field label="Game time">{props => <Input {...props} maxLength={120} value={time}
        onChange={event => setTime(event.target.value)} />}</Field>
      <Field label="What happened?">{props => <Textarea {...props} maxLength={95000} value={narrative}
        onChange={event => setNarrative(event.target.value)} />}</Field>
      <Button type="submit" size="sm" disabled={busy || !title.trim()}>Save journal entry</Button>
      {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    </form>
  </details>;
}
