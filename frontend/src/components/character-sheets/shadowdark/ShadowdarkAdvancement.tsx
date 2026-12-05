import { recordedIdentity } from './progression';
import { digitalRoll } from './builder/generation';
import { useState } from 'react';
import type { ShadowdarkCharacterData as Sheet, ShadowdarkContentSnapshot, ShadowdarkFeature, ShadowdarkHpRecord, ShadowdarkStat } from '@/types/game-systems/shadowdark';
import { shadowdarkLevelHp, shadowdarkModifier, shadowdarkTalentAllowance, shadowdarkTalentResult } from '@/utils/rules/shadowdark';
import { SHEET_SHORT_TEXT_MAX } from '@/constants/sheetLimits';
import Button from '../../ui/Button';
import { listIsFull } from '../ListLimitNote';

type Definition = ShadowdarkContentSnapshot['definition'];
type Patch = (value: Partial<Sheet>) => void;

function RollInput({ label, value, max, change }: {
  label: string; value: string; max: number; change: (value: string) => void;
}) {
  return <label className="block text-sm">{label}
    <input type="number" className="input-cozy block w-full" value={value} step={1} min={1} max={max}
      inputMode="numeric" onChange={e => change(e.target.value)} />
  </label>;
}

export function ShadowdarkHpReview({ sheet, update }: { sheet: Sheet; update?: Patch }) {
  const { ancestry, characterClass } = recordedIdentity(sheet);
  const level = sheet.level;
  const history = sheet.hpRecords ?? [];
  const last = history.find(r => r.level === level);
  const [first, setFirst] = useState(String(last?.rolls[0] ?? ''));
  const [second, setSecond] = useState(String(last?.rolls[1] ?? ''));
  const [previous, setPrevious] = useState(String(last?.baseline || ''));
  const die = Number(characterClass?.hitDie?.slice(1)) as ShadowdarkHpRecord['die'];
  const advantage = !!ancestry?.hitDieAdvantage && level !== 0;
  const candidate = level !== undefined && (level > 1 || sheet.stats?.con !== undefined) && {
    level, baseline: level > 1 ? Number(previous) : 0, die: level === 0 ? undefined : die,
    ancestryBonus: level <= 1 ? ancestry?.startingHpBonus ?? 0 : 0,
    constitutionModifier: level <= 1 ? shadowdarkModifier(sheet.stats!.con!) : 0,
    advantage, rolls: level === 0 ? [] : (advantage ? [Number(first), Number(second)] : [Number(first)]),
  };
  const maximum = candidate ? shadowdarkLevelHp(candidate) : undefined;
  if (!update && !history.length) return null;
  return <details className="text-sm"><summary className="cursor-pointer py-2">Hit point rolls and advancement</summary>
    {history.map(record => <p key={record.level}>Level {record.level} · prior {record.baseline} · rolls {record.rolls.join(', ') || 'none'}
      {' · CON '}{record.constitutionModifier} · ancestry +{record.ancestryBonus} · calculated maximum {record.maximum}</p>)}
    {update && <div className="space-y-2">
      {level === undefined || level > 10 || (level !== 0 && !die) ? <p>Record the level and choose a class with a hit die for levels 1–10.</p> : <>
        {level > 1 && <RollInput label="Maximum before this level" max={999999} value={previous} change={setPrevious} />}
        {level > 0 && <div className="grid grid-cols-2 gap-2"><RollInput label={`Hit die (d${die})`} max={die!} value={first} change={setFirst} />
          {advantage && <RollInput label="Second hit die (advantage)" max={die!} value={second} change={setSecond} />}</div>}
        {candidate && <p>Constitution {candidate.constitutionModifier} · ancestry +{candidate.ancestryBonus}
          {maximum !== undefined && ` · proposed maximum ${maximum}`}</p>}
        <Button type="button" size="sm" variant="secondary" disabled={maximum === undefined} onClick={() => {
          if (!candidate || maximum === undefined) return;
          update({ hp: { ...sheet.hp, maximum }, hpRecords: [...history.filter(r => r.level !== level), { ...candidate, maximum }].sort((a, b) => a.level - b.level) });
        }}>Record roll and replace maximum</Button>
      </>}
    </div>}
  </details>;
}

function FeatureAcquisition({ sheet, update, group, definition }: {
  sheet: Sheet; update: Patch; group: 'ancestryAbilities' | 'abilities';
  definition: Extract<Definition, { category: 'ancestry' | 'class' }>;
}) {
  const rows = sheet[group] ?? [];
  const available = definition.features?.filter(f => !rows.some(r => r.source?.id === definition.id && r.source.entry === f.name)) ?? [];
  if (!available.length) return null;
  return <details className="text-sm"><summary className="cursor-pointer py-2">{definition.name} features</summary>
    <ul className="space-y-2">{available.map(f => <li key={f.name}>
      <p><strong>{f.name}</strong> · {f.description}</p>
      <Button type="button" variant="secondary" size="sm" disabled={listIsFull(rows)} onClick={() => update({
        [group]: [...rows, { name: f.name, notes: f.description, source: { id: definition.id, revision: definition.revision, entry: f.name } }],
      })}>Record {f.name}</Button>
    </li>)}</ul>
  </details>;
}

export function ShadowdarkAcquisition({ sheet, update }: { sheet: Sheet; update: Patch }) {
  const { ancestry, characterClass } = recordedIdentity(sheet);
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [choice, setChoice] = useState('');
  const [applyStat, setApplyStat] = useState(false);
  const [target, setTarget] = useState('');
  const level = sheet.level ?? 0;
  const allowance = shadowdarkTalentAllowance(level, ancestry?.extraStartingTalents);
  const talents = sheet.talents ?? [];
  const acquired = talents.filter(t => t.talentRoll?.level === level).length;
  const dice: [number, number] = [Number(first), Number(second)];
  const result = shadowdarkTalentResult(characterClass?.talents ?? [], dice);
  const manual = target !== '' ? talents[Number(target)] : undefined;
  const repeated = result?.duplicate === 'reroll' && talents.some(t => t.source?.id === characterClass?.id && t.source?.entry === result.roll);
  const chooseMode = result?.benefit === 'choose-melee-ranged';
  const stat = result?.statIncrease?.find(ability => ability === choice);
  const before = stat && sheet.stats?.[stat];
  const statChange = stat && before !== undefined && before <= 97 && applyStat ? { stat, before, after: before + 2 } : undefined;
  const missingChoice = (!!result?.statIncrease && (!stat || (applyStat && !statChange))) || chooseMode && choice !== 'melee' && choice !== 'ranged';
  function recordTalent() {
    if (!result || !characterClass || repeated || missingChoice || acquired >= allowance || manual?.talentRoll || (!manual && listIsFull(talents))) return;
    const row: ShadowdarkFeature = { ...manual, name: manual?.name || `${characterClass.name} talent (${result.roll})`, notes: manual?.notes ?? result.effect,
      source: { id: characterClass.id, revision: characterClass.revision, entry: result.roll }, talentRoll: { level, dice, choice: choice.trim() || undefined, statChange } };
    update({ ...(statChange && { stats: { ...sheet.stats, [statChange.stat]: statChange.after } }), talents: manual ? talents.map((t, at) => at === Number(target) ? row : t) : [...talents, row] });
    setFirst(''); setSecond(''); setChoice(''); setTarget(''); setApplyStat(false);
  }
  return <div className="space-y-2">
    {ancestry && <FeatureAcquisition sheet={sheet} update={update} group="ancestryAbilities" definition={ancestry} />}
    {characterClass && level > 0 && <FeatureAcquisition sheet={sheet} update={update} group="abilities" definition={characterClass} />}
    {!!characterClass?.talents?.length && allowance > 0 && <details className="text-sm"><summary className="cursor-pointer py-2">Class talent rolls · {acquired}/{allowance} at level {level}</summary>
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-2"><RollInput label="First talent die" max={6} value={first} change={setFirst} />
          <RollInput label="Second talent die" max={6} value={second} change={setSecond} /></div>
        <Button type="button" size="sm" variant="secondary" onClick={() => {
          const [a,b] = digitalRoll(2,6); setFirst(String(a)); setSecond(String(b));
        }}>Roll talent dice</Button>
        {result && <p>{result.effect}</p>}{characterClass.talentNote && <p>{characterClass.talentNote}</p>}
         {repeated && <p>Reroll this duplicate result.</p>}
        {result?.statIncrease ? <>
          <label className="block">Talent ability<select className="input-cozy block w-full" value={choice} onChange={e => setChoice(e.target.value as ShadowdarkStat)}>
            <option value="">Choose</option>{result.statIncrease.map(key => <option key={key} value={key}>{key.toUpperCase()}</option>)}</select></label>
          <label><input type="checkbox" checked={applyStat} onChange={e => setApplyStat(e.target.checked)} /> Apply +2 to the recorded score{before !== undefined && ` (${before} → ${before + 2})`}</label>
        </> : chooseMode ? <label className="block">Attack bonus applies to<select className="input-cozy block w-full" value={choice} onChange={e => setChoice(e.target.value)}>
          <option value="">Choose</option><option value="melee">Melee</option><option value="ranged">Ranged</option>
        </select></label> : <label className="block">Choice or GM ruling<input className="input-cozy block w-full" value={choice} maxLength={SHEET_SHORT_TEXT_MAX} onChange={e => setChoice(e.target.value)} /></label>}
        <label className="block">Talent entry<select className="input-cozy block w-full" value={target} onChange={e => setTarget(e.target.value)}>
          <option value="">Add a talent</option>{talents.map((t, index) => !t.talentRoll && <option key={index} value={index}>Link row {index + 1} · {t.name || 'Unnamed'}</option>)}
        </select></label>
        <Button type="button" size="sm" variant="secondary" disabled={!result || repeated || missingChoice || acquired >= allowance || (!manual && listIsFull(talents))} onClick={recordTalent}>Record talent roll</Button>
      </div>
    </details>}
  </div>;
}
