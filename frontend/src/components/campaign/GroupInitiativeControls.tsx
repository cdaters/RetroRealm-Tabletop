import { useState } from 'react';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Select } from '@/components/ui/Input';
import Modal from '@/components/ui/Modal';
import type { CombatState, GroupAdvance, GroupChecks, GroupStart, InitiativeSide } from '@/types';

const sides = ['party', 'opposition'] as const;
const names = { party: 'Party', opposition: 'Opposition' } as const;

type Props = {
  combat: CombatState;
  start: (input: GroupStart) => void;
  advance: (input: GroupAdvance) => void;
};

export default function GroupInitiativeControls({ combat, start, advance }: Props) {
  const group = combat.group;
  const needsChecks = !group || (group.policy === 'chaos' && group.turn !== group.first);
  const [open, setOpen] = useState(false);
  const [policy, setPolicy] = useState<'group' | 'chaos'>('group');
  const [first, setFirst] = useState<InitiativeSide | ''>('');
  const [checks, setChecks] = useState<GroupChecks>({ party: { tokenId: '', modifier: 0 }, opposition: { tokenId: '', modifier: 0 } });
  const entries = {
    party: combat.combatants.filter(entry => entry.type === 'player'),
    opposition: combat.combatants.filter(entry => entry.type === 'npc'),
  };

  function sendNext(input?: GroupChecks) {
    if (group) advance({ encounter: group.encounter, round: combat.round, turn: group.turn, checks: input });
  }

  function openChecks() {
    function forSide(side: InitiativeSide) {
      const previous = group?.checks[side];
      const tokenId = entries[side].some(entry => entry.tokenId === previous?.tokenId) ? previous?.tokenId : entries[side][0]?.tokenId;
      return { tokenId: tokenId ?? '', modifier: previous?.tokenId === tokenId ? previous?.modifier ?? 0 : 0 };
    }
    setChecks({ party: forSide('party'), opposition: forSide('opposition') });
    setFirst('');
    setOpen(true);
  }

  return <>
    <Button size="sm" variant="secondary" disabled={!entries.party.length || !entries.opposition.length}
      onClick={() => needsChecks ? openChecks() : sendNext()}>
      {!group ? 'Group initiative' : needsChecks ? 'Roll next round' : 'Next group'}
    </Button>
    {group && <span className="text-xs self-center">
      {group.policy === 'chaos' ? 'Chaos' : 'Groups'} · {group.checks.party.total} / {group.checks.opposition.total}
    </span>}
    <Modal open={open} onClose={() => setOpen(false)} title={group ? 'Roll next round' : 'Group initiative'}>
      <form className="space-y-3" onSubmit={event => {
        event.preventDefault();
        const input = { ...checks, ...(first ? { first } : {}) };
        if (group) sendNext(input);
        else start({ ...input, policy });
        setOpen(false);
      }}>
        {!group && <>
          <p>Enable SoloDark tools in Campaign Info before starting group initiative.</p>
          <Field label="Initiative policy">{props => <Select {...props} value={policy} onChange={e => setPolicy(e.target.value === 'chaos' ? 'chaos' : 'group')}>
            <option value="group">Group initiative</option><option value="chaos">Chaos Mode</option>
          </Select>}</Field>
        </>}
        {sides.map(side => <fieldset key={side} className="space-y-2">
          <legend className="font-semibold">{names[side]}</legend>
          <Field label={`${names[side]} representative`}>{props => <Select {...props} value={checks[side].tokenId}
            onChange={e => setChecks({ ...checks, [side]: { tokenId: e.target.value, modifier: 0 } })} required>
            <option value="">Choose a combatant</option>
            {entries[side].map(entry => <option key={entry.tokenId} value={entry.tokenId}>{entry.name}</option>)}
          </Select>}</Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={`${names[side]} modifier`}>{props => <Input {...props} type="number" min={-20} max={20} required
              value={checks[side].modifier} onChange={e => setChecks({ ...checks, [side]: { ...checks[side], modifier: Number(e.target.value) } })} />}</Field>
            <Field label={`${names[side]} d20 face`}>{props => <Input {...props} type="number" min={1} max={20} placeholder="Roll digitally"
              value={checks[side].face ?? ''} onChange={e => setChecks({ ...checks, [side]: { ...checks[side], face: e.target.value ? Number(e.target.value) : undefined } })} />}</Field>
          </div>
        </fieldset>)}
        <Field label="Who goes first?">{props => <Select {...props} value={first} onChange={e => setFirst(e.target.value as InitiativeSide | '')}>
          <option value="">Higher total</option><option value="party">Party (GM ruling)</option><option value="opposition">Opposition (GM ruling)</option>
        </Select>}</Field>
        <Button type="submit">Apply initiative</Button>
      </form>
    </Modal>
  </>;
}
