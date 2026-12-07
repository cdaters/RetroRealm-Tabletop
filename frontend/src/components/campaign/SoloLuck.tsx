import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Select } from '@/components/ui/Input';
import { api } from '@/services/api';
import type { SoloLuckAction, SoloLuckCommand, SoloLuckState } from '@/types/soloLuck';
import { apiErrorText } from '@/utils/errors';
import { randomId } from '@/utils/uuid';

export default function SoloLuck({ campaignId }: { campaignId: string }) {
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ['solo-luck', campaignId],
    queryFn: () => api.soloLuck(campaignId),
    enabled: open,
    retry: false,
  });
  return <details className="space-y-3 border-t border-moss-green/20 pt-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Solo party and luck</summary>
    {open && query.isPending && <p role="status">Loading party luck…</p>}
    {query.isError && <p role="alert" className="text-danger-ink">Could not load party luck.</p>}
    {open && query.data && <LuckPanel state={query.data} submit={async command => {
      await api.soloLuck(campaignId, command);
      await query.refetch();
    }} refresh={() => query.refetch()} />}
  </details>;
}

function LuckPanel({ state, submit, refresh }: {
  state: SoloLuckState; submit: (command: SoloLuckCommand) => Promise<void>; refresh: () => Promise<unknown>;
}) {
  const [draftParty, setDraftParty] = useState<string[]>();
  const [newCharacters, setNewCharacters] = useState<string[]>([]);
  const [characterId, setCharacterId] = useState('');
  const [label, setLabel] = useState('');
  const [expression, setExpression] = useState('1d20');
  const [physical, setPhysical] = useState(false);
  const [faceText, setFaceText] = useState('');
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const party = draftParty ?? state.party.filter(id => state.characters.some(character => character.id === id));
  const selected = state.characters.filter(character => state.party.includes(character.id));
  const currentCharacter = selected.find(character => character.id === characterId) ?? selected[0];
  const activeRoll = state.events.find(event => event.commandId === state.latestRoll);
  const chooseFaces = () => physical ? faceText.trim().split(/[\s,]+/).map(Number) : undefined;

  async function send(input: SoloLuckAction) {
    setBusy(true);
    setError('');
    try {
      await submit({ ...input, commandId: randomId(), revision: state.revision });
      if (input.action === 'party') { setDraftParty(undefined); setNewCharacters([]); }
      if (input.action === 'roll' || input.action === 'reroll') setFaceText('');
    } catch (cause) {
      setError(apiErrorText(cause) ?? 'Could not save party luck.');
      await refresh();
    } finally { setBusy(false); }
  }

  return <div className="space-y-3">
    {error && <p role="alert" className="text-danger-ink">{error}</p>}
    <fieldset className="space-y-2" disabled={busy}>
      <legend>Choose your campaign characters</legend>
      {!state.characters.length && <p>Add a Shadowdark character you own to this campaign to form a party.</p>}
      {state.characters.map(character => <div key={character.id} className="space-y-1">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={party.includes(character.id)} onChange={event => {
            setDraftParty(event.target.checked ? [...party, character.id] : party.filter(id => id !== character.id));
            if (!event.target.checked) setNewCharacters(current => current.filter(id => id !== character.id));
          }} /> {character.name}
        </label>
        {party.includes(character.id) && !state.starts.includes(character.id) && <label className="ml-5 flex items-center gap-2">
          <input type="checkbox" checked={newCharacters.includes(character.id)} onChange={event =>
            setNewCharacters(current => event.target.checked ? [...current, character.id] : current.filter(id => id !== character.id))} />
          Give {character.name} starting luck
        </label>}
      </div>)}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!party.length} onClick={() => void send({ action: 'party', enabled: true, party, newCharacters })}>
          {state.enabled ? 'Save party' : 'Enable SoloDark luck'}
        </Button>
        {state.enabled && <Button size="sm" variant="secondary" onClick={() => void send({ action: 'party', enabled: false, party, newCharacters: [] })}>
          Disable SoloDark luck
        </Button>}
      </div>
    </fieldset>

    {state.enabled && <>
      <p aria-live="polite">Party luck: {state.balance} / {state.party.length}</p>
      <ul aria-label="Solo party" className="space-y-1">
        {selected.map(character => <li key={character.id}>
          <Link className="underline" to={`/characters/${character.id}/edit`} target="_blank" rel="noopener">{character.name}</Link>
          {character.level !== undefined && ` · Level ${character.level}`}
          {character.hp?.current !== undefined && ` · HP ${character.hp.current} / ${character.hp.maximum ?? '—'}`}
          {character.ac !== undefined && ` · AC ${character.ac}`}
          {character.conditions?.length ? <p>Conditions: {character.conditions.join(', ')}</p> : null}
          {character.lights?.map((light, index) => <p key={index}>
            {light.name}
            {light.remainingRounds !== undefined && ` · ${light.remainingRounds} rounds`}
            {light.remainingMs !== undefined && ` · ${Math.ceil(light.remainingMs / 60_000)} min`}
            {light.covered && ' · Covered'}
          </p>)}
          {character.inventory?.length ? <details>
            <summary className="cursor-pointer">Equipment</summary>
            <ul>{character.inventory.map((item, index) =>
              <li key={index}>{item.name} × {item.quantity}</li>)}</ul>
          </details> : null}
        </li>)}
      </ul>
      <form className="space-y-2" onSubmit={event => {
        event.preventDefault();
        if (currentCharacter) void send({ action: 'roll', characterId: currentCharacter.id, label, expression, faces: chooseFaces() });
      }}>
        <h4 className="font-semibold">Gameplay roll</h4>
        <p>Use this for rolls that happen during play. Oracle, talent and character creation rolls use their own tools.</p>
        <Field label="Rolling character">{props => <Select {...props} value={currentCharacter?.id ?? ''}
          onChange={event => setCharacterId(event.target.value)}>
          {selected.map(character => <option key={character.id} value={character.id}>{character.name}</option>)}
        </Select>}</Field>
        <Field label="What are you rolling for?">{props => <Input {...props} required maxLength={80} value={label}
          onChange={event => setLabel(event.target.value)} />}</Field>
        <Field label="Dice expression">{props => <Input {...props} required maxLength={200} value={expression}
          onChange={event => setExpression(event.target.value)} />}</Field>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={physical} onChange={event => setPhysical(event.target.checked)} /> Enter physical dice
        </label>
        {physical && <Field label="Die faces in expression order">{props => <Input {...props} required value={faceText} maxLength={500}
          onChange={event => setFaceText(event.target.value)} />}</Field>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" type="submit" disabled={busy || !currentCharacter}>{physical ? 'Record dice' : 'Roll dice'}</Button>
          {activeRoll && <Button size="sm" type="button" variant="secondary"
            disabled={busy || !state.balance || (physical && !faceText.trim())}
            onClick={() => void send({ action: 'reroll', rollId: activeRoll.commandId, faces: chooseFaces() })}>Spend luck to reroll</Button>}
        </div>
      </form>
      {activeRoll?.detail.result && <p role="status">
        {activeRoll.detail.character} · {activeRoll.detail.label} · {activeRoll.detail.result.total}
        {activeRoll.detail.spent ? ' · Rerolled' : ''}{activeRoll.detail.earned ? ' · Earned one luck' : ''}
      </p>}
      <details className="space-y-2">
        <summary className="cursor-pointer">Adjust luck or view history</summary>
        <form className="space-y-2" onSubmit={event => {
          event.preventDefault();
          void send({ action: 'adjust', delta: Number(delta), reason });
        }}>
          <Field label="Add or remove luck">{props => <Input {...props} type="number" step="1" required value={delta}
            onChange={event => setDelta(event.target.value)} />}</Field>
          <Field label="Reason">{props => <Input {...props} required maxLength={200} value={reason}
            onChange={event => setReason(event.target.value)} />}</Field>
          <Button size="sm" type="submit" disabled={busy}>Save adjustment</Button>
        </form>
        <ol aria-label="Luck history" className="space-y-1">
          {state.events.map(event => <li key={event.commandId}>
            <time dateTime={event.recordedAt}>{new Date(event.recordedAt).toLocaleString()}</time>
            {' · '}{event.detail.label ?? event.detail.reason ?? 'Party settings'}{' · '}
            {event.detail.result ? `Rolled ${event.detail.result.total} · ` : ''}{event.detail.balance} luck
          </li>)}
        </ol>
      </details>
    </>}
  </div>;
}
