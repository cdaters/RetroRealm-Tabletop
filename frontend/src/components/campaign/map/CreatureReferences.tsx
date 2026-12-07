import { useEffect, useImperativeHandle, useState, type Ref } from 'react';
import Button from '@/components/ui/Button';
import type { GameSystem, Position, Token } from '@/types';
import { StatBlockViewer } from '../npc-stat-blocks';

export interface CreatureReferenceActions {
  open: (tokenId: string) => boolean;
}

interface Props {
  actionsRef?: Ref<CreatureReferenceActions>;
  tokens: Token[];
  selectedId?: string;
  hoveredId?: string;
  system: GameSystem | null;
  onEdit?: (token: Token) => void;
  onRoll: (token: Token, at: Position) => void;
}

// Mounted only on the GM's own map. Store identities so edits and removal
// appear immediately, without retaining a stale copy of a creature's stats.
export default function CreatureReferences({ tokens, selectedId, hoveredId, system, onEdit, onRoll, actionsRef }: Props) {
  const [pinned, setPinned] = useState<string[]>([]);
  const [modifier, setModifier] = useState(false);
  useEffect(() => {
    const key = (event: KeyboardEvent) => setModifier(event.ctrlKey || event.metaKey);
    const clear = () => setModifier(false);
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
      window.removeEventListener('blur', clear);
    };
  }, []);

  const find = (id: string | undefined) => tokens.find(t => t.id === id && (t.type === 'npc' || (!t.type && !t.characterId)) && t.statBlock);
  const selected = find(selectedId);
  const hovering = modifier ? find(hoveredId) : undefined;
  const open = pinned.map(find).filter((t): t is Token => !!t);
  const canPin = open.length < 4;
  const pin = (id: string) => setPinned([...open.map(t => t.id).filter(value => value !== id), id]);
  useImperativeHandle(actionsRef, () => ({
    open(id) {
      if (open.some(t => t.id === id)) return true;
      if (!canPin || !find(id)) return false;
      pin(id);
      return true;
    },
  }));
  const preview = hovering && !open.some(t => t.id === hovering.id) ? hovering : undefined;
  const target = selected && !open.some(t => t.id === selected.id) ? selected : undefined;
  if (!open.length && !preview && !target) return null;
  return <aside aria-label="Creature references" className="absolute right-2 top-14 z-30 max-h-[65%] w-80 max-w-[calc(100%-1rem)] space-y-2 overflow-y-auto">
    {target && <Button size="sm" disabled={!canPin} onClick={() => pin(target.id)}>
      {canPin ? `Pin stat block · ${target.name}` : 'Close a reference to pin another'}
    </Button>}
    {(preview ? [preview, ...open] : open).map(token => <section aria-label={token.name} key={token.id}
      className="glass-panel space-y-2 bg-parchment p-3 shadow-lg">
      <StatBlockViewer statBlock={token.statBlock!} tokenName={token.name} gameSystem={system} />
      {token.hp && <p className="text-sm">Current HP · {token.hp.current} / {token.hp.max}</p>}
      {!!token.conditions?.length && <p className="text-sm">Conditions · {token.conditions.join(', ')}</p>}
      <div className="flex flex-wrap gap-2">
        {token.id === preview?.id ? <Button size="sm" disabled={!canPin} onClick={() => pin(token.id)}>Pin</Button>
          : <Button size="sm" variant="secondary" onClick={() => setPinned(ids => ids.filter(id => id !== token.id))}>Close reference</Button>}
        {system && !token.characterId && <Button size="sm" variant="secondary" onClick={event => {
          const bounds = event.currentTarget.getBoundingClientRect();
          onRoll(token, { x: bounds.left, y: bounds.bottom });
        }}>Roll dice</Button>}
        {onEdit && <Button size="sm" variant="secondary" onClick={() => onEdit(token)}>Edit creature</Button>}
      </div>
    </section>)}
  </aside>;
}
