import type { ShadowdarkCharacterData as Sheet } from '@/types/game-systems/shadowdark';
import { recordedIdentity } from './progression';
import { talentBenefits } from './ShadowdarkWeapons';
import Button from '../../ui/Button';

export function ShadowdarkCasting({ sheet, update }: { sheet: Sheet; update?: (patch: Partial<Sheet>) => void }) {
  const { characterClass, ancestry } = recordedIdentity(sheet);
  const profile = sheet.contentSelections?.find(s => s.definition.id === characterClass?.castingProfile)?.definition;
  const resources = sheet.resources ?? [];
  const available = (sheet.contentSelections ?? []).map(s => s.definition).filter(d => d.category === 'resource' &&
    characterClass?.resources?.includes(d.id) && !resources.some(row => row.id === d.id));
  const castingBonus = talentBenefits(sheet).filter(b => b.benefit === 'casting').length +
    Number(ancestry?.combatBenefit === 'ranged-or-casting' && sheet.ancestryChoice === 'casting');
  return <div className="space-y-2 text-sm">
    {update && profile?.category === 'casting-profile' && <div>
      <p>{profile.name} · {profile.ability.toUpperCase()} · recorded feature bonus +{castingBonus}</p>
      <Button type="button" size="sm" variant="secondary" onClick={() => update({ castingStat: profile.ability, castingBonus })}
        disabled={sheet.castingStat === profile.ability && sheet.castingBonus === castingBonus}>Use profile and replace casting bonus</Button>
    </div>}
    {update && available.map(def => def.category === 'resource' && <Button key={def.id} type="button" size="sm" variant="secondary" disabled={resources.length >= 32}
      onClick={() => update({ resources: [...resources, { id: def.id, name: def.name, reset: def.reset, maximum: def.startingMaximum, current: def.startingMaximum }] })}>
      Track {def.name}</Button>)}
    {resources.map(row => {
      const change = (current: number, maximum = row.maximum) => update?.({ resources: resources.map(r => r.id === row.id ? { ...r, current, maximum } : r) });
      return <div key={row.id} className="space-y-1 border-t border-ink/10 py-2"><strong>{row.name} · {row.current} / {row.maximum}</strong>
        {update && <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="secondary" disabled={!row.current} onClick={() => change(row.current - 1)}>Spend one use</Button>
          <Button type="button" size="sm" variant="secondary" disabled={row.current === row.maximum} onClick={() => change(row.maximum)}>
            {row.reset === 'daily' ? 'Restore daily uses' : 'Restore uses'}</Button>
          <label>Maximum <input className="input-cozy w-20" type="number" min={1} max={999} value={row.maximum}
            onChange={e => { const max = e.target.valueAsNumber; if (Number.isInteger(max) && max >= 1 && max <= 999) change(Math.min(max, row.current), max); }} /></label>
          <Button type="button" size="sm" variant="ghost" onClick={() => update({ resources: resources.filter(r => r.id !== row.id) })}>Remove counter</Button>
        </div>}
      </div>;
    })}
  </div>;
}
