import { useState } from 'react';
import Button from '@/components/ui/Button';
import type { Token } from '@/types';
import type { EncounterMember, GridPoint } from '@/types/encounters';

export default function EncounterFromTokens({ tokens, onChoose, onVisibility }: {
  tokens: Token[];
  onVisibility: (ids: string[], visible: boolean) => void;
  onChoose: (members: EncounterMember[], anchor: GridPoint) => void;
}) {
  const [ids, setIds] = useState<string[]>([]);
  const creatures = tokens.filter(t => t.type === 'npc' && t.layer === 'token' && !t.characterId);
  const selected = creatures.filter(t => ids.includes(t.id));
  const linked = selected.filter((t): t is Token & { creatureTemplateId: string } => !!t.creatureTemplateId);
  const canPrepare = linked.length > 0 && linked.length === selected.length;
  if (!creatures.length) return null;
  function review() {
    if (!canPrepare) return;
    const anchor = {
      x: Math.min(...selected.map(t => Math.floor(t.position.x))),
      y: Math.min(...selected.map(t => Math.floor(t.position.y))),
    };
    const members = linked.map(t => ({
      kind: 'creature' as const, sourceId: t.creatureTemplateId, quantity: '1',
      name: t.name, hidden: !t.visible,
      offset: { x: Math.floor(t.position.x) - anchor.x, y: Math.floor(t.position.y) - anchor.y },
    }));
    onChoose(members, anchor);
  }
  return (
    <details>
      <summary className="cursor-pointer py-1">Prepare a group from map creatures</summary>
      <fieldset className="my-2 max-h-40 space-y-1 overflow-y-auto">
        <legend className="text-sm">Choose up to 32 map creatures</legend>
        {creatures.map(t => (
          <label key={t.id} className="block text-sm">
            <input type="checkbox" checked={ids.includes(t.id)} disabled={!ids.includes(t.id) && selected.length >= 32}
              onChange={event => {
                if (event.target.checked) setIds([...selected.map(creature => creature.id), t.id]);
                else setIds(ids.filter(id => id !== t.id));
              }} />
            {' '}{t.name} · ({t.position.x}, {t.position.y}){!t.visible && ' · Hidden'}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        {[true, false].map(visible => <Button key={String(visible)} type="button" size="sm" variant="secondary"
          disabled={!selected.some(token => token.visible !== visible)}
          onClick={() => onVisibility(selected.map(token => token.id), visible)}>
          {visible ? 'Reveal selected' : 'Hide selected'}
        </Button>)}
      </div>
      {selected.length > linked.length && <p className="text-sm">A reusable formation needs a library source for each creature.</p>}
      <Button type="button" size="sm" variant="secondary" disabled={!canPrepare} onClick={review}>Review selected formation</Button>
    </details>
  );
}
