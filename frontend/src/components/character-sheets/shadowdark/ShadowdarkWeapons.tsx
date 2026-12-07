import { useState } from 'react';
import { GameSystem } from '@/types';
import type { ShadowdarkCharacterData as Sheet, ShadowdarkItem } from '@/types/game-systems/shadowdark';
import { shadowdarkTalentResult, shadowdarkWeaponRoll } from '@/utils/rules/shadowdark';
import { rollTarget, type SheetRollHandler } from '../useSheetRolls';
import { recordedIdentity } from './progression';
import Button from '../../ui/Button';

export function talentBenefits(sheet: Sheet) {
  const { characterClass } = recordedIdentity(sheet);
  return (sheet.talents ?? []).flatMap(row => {
    if (!characterClass || !row.talentRoll || row.talentRoll.level > (sheet.level ?? 0) ||
      row.source?.id !== characterClass.id || row.source.revision !== characterClass.revision) return [];
    const entry = shadowdarkTalentResult(characterClass.talents ?? [], row.talentRoll.dice);
    if (!entry || entry.roll !== row.source.entry) return [];
    return entry?.benefit ? [{ benefit: entry.benefit, choice: row.talentRoll.choice }] : [];
  });
}

function Weapon({ row, sheet, bonus, distinguishCopy, update, onRoll }: { distinguishCopy: boolean; bonus: number; row: ShadowdarkItem; sheet: Sheet;
  update?: (patch: Partial<Sheet>) => void; onRoll?: SheetRollHandler }) {
  const [ranged, setRanged] = useState(false);
  const [alternate, setAlternate] = useState(false);
  const [twoHands, setTwoHands] = useState(false);
  const def = row.equipment?.definition;
  if (def?.category !== 'equipment' || !def.weapon) return null;
  const { ancestry, characterClass } = recordedIdentity(sheet);
  const benefits = talentBenefits(sheet);
  const mastery = sheet.mastery ?? [];
  const allowed = !!characterClass?.weaponMastery && (sheet.level ?? 0) > 0;
  const limit = 1 + benefits.filter(b => b.benefit === 'extra-mastery').length;
  const mastered = allowed && mastery.slice(0, limit).includes(def.id);
  const mode = def.weapon.modes === 'ranged' || (def.weapon.modes === 'both' && ranged) ? 'ranged' : 'melee';
  const flexible = !!(mode === 'ranged' ? def.weapon.thrown || def.weapon.finesse : def.weapon.finesse);
  const stat = (mode === 'ranged') !== (flexible && alternate) ? 'dex' : 'str';
  const score = sheet.stats?.[stat];
  const mighty = mode === 'melee' && ancestry?.combatBenefit === 'melee-attack-damage' ? 1 : 0;
  const farsight = mode === 'ranged' && ancestry?.combatBenefit === 'ranged-or-casting' && sheet.ancestryChoice === 'ranged' ? 1 : 0;
  const talent = benefits.filter(b => b.benefit === 'attack' || (b.benefit === 'choose-melee-ranged' && b.choice === mode)).length;
  const roll = score !== undefined && sheet.level !== undefined && shadowdarkWeaponRoll({ level: sheet.level, score, mastered,
    weaponBonus: bonus, damage: (twoHands && def.weapon.versatile) || def.weapon.damage, ancestryAttack: mighty + farsight, ancestryDamage: mighty, talentAttack: talent });
  const name = row.name || def.name;
  return <div className="space-y-2 border-t border-ink/10 py-2 text-sm"><strong>{name}{distinguishCopy && row.itemId && <span className="font-normal"> · {row.itemId.slice(-8)}</span>}</strong>
    <div className="flex flex-wrap gap-3">
      {def.weapon.modes === 'both' && <label><input type="checkbox" checked={ranged} onChange={e => setRanged(e.target.checked)} /> Ranged attack</label>}
      {flexible && <label><input type="checkbox" checked={alternate} onChange={e => setAlternate(e.target.checked)} /> Use {mode === 'melee' ? 'DEX' : 'STR'}</label>}
      {def.weapon.versatile && <label><input type="checkbox" checked={twoHands} onChange={e => setTwoHands(e.target.checked)} /> Two-handed damage</label>}
      {update && allowed && <label><input type="checkbox" checked={mastered} disabled={!mastered && mastery.length >= limit}
        onChange={e => update({ mastery: e.target.checked ? [...mastery, def.id] : mastery.filter(id => id !== def.id) })} /> Master this weapon type</label>}
    </div>
    {roll && <><p>{stat.toUpperCase()} {roll.ability} · mastery +{roll.mastery} · ancestry +{mighty + farsight} to hit · talents +{talent} to hit{bonus > 0 && <> · weapon +{bonus} to hit and damage</>}</p>
      {onRoll ? <div className="flex flex-wrap gap-2">{[['Attack', roll.attack], ['Damage', roll.damage]].map(([action, expression]) => {
        const copy = distinguishCopy && row.itemId ? ' · ' + row.itemId.slice(-8) : '';
        const purpose = `${name}${copy} · ${action}`;
        return <Button key={action} type="button" size="sm" variant="secondary" {...(action === 'Attack' ? rollTarget(expression, purpose, GameSystem.SHADOWDARK) : {})}
          onClick={() => { void onRoll(expression, purpose); }}>{action} {expression}</Button>;
      })}</div> : <p>Attack {roll.attack} · damage {roll.damage}</p>}
    </>}
  </div>;
}

export function ShadowdarkWeapons({ sheet, update, onRoll, weaponBonuses }: { weaponBonuses?: Record<string, number>; sheet: Sheet; update?: (patch: Partial<Sheet>) => void; onRoll?: SheetRollHandler }) {
  const rows = sheet.inventory?.filter(r => r.equipped && (r.quantity ?? 1) > 0 && r.equipment?.definition.category === 'equipment' && r.equipment.definition.weapon);
  const displayName = (row: ShadowdarkItem) => row.name || row.equipment?.definition.name || '';
  const counts = new Map<string, number>();
  for (const row of rows ?? []) counts.set(displayName(row), (counts.get(displayName(row)) ?? 0) + 1);
  const { ancestry } = recordedIdentity(sheet);
  return <>
    {update && ancestry?.combatBenefit === 'ranged-or-casting' && <label className="block text-sm">Ancestry bonus
      <select className="input-cozy block w-full" value={sheet.ancestryChoice ?? ''} onChange={e => update({ ancestryChoice: (e.target.value || undefined) as Sheet['ancestryChoice'] })}>
        <option value="">Manual</option><option value="ranged">Ranged attacks</option><option value="casting">Spellcasting checks</option>
      </select></label>}
    {!!rows?.length && <h4 className="font-semibold">Equipped weapons</h4>}
    {rows?.map(row => <Weapon key={row.itemId} row={row} distinguishCopy={(counts.get(displayName(row)) ?? 0) > 1} sheet={sheet} bonus={(row.itemId && weaponBonuses?.[row.itemId]) || 0} update={update} onRoll={onRoll} />)}
    {update && !!sheet.mastery?.length && <details className="text-sm"><summary>Recorded weapon mastery</summary>{sheet.mastery.map(id =>
      <Button key={id} type="button" variant="ghost" size="sm" onClick={() => update({ mastery: sheet.mastery?.filter(entry => entry !== id) })}>Remove {id}</Button>)}</details>}
  </>;
}
