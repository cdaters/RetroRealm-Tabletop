import LevelReview from './LevelReview';
import { ShadowdarkHpReview, ShadowdarkAcquisition } from './ShadowdarkAdvancement';
import { ShadowdarkWeapons } from './ShadowdarkWeapons';
import { ShadowdarkCasting } from './ShadowdarkCasting';
import { randomId } from '@/utils/uuid';
import { useId, type ReactNode } from 'react';
import type { ShadowdarkContentCategory } from '@/types/game-systems/shadowdark';
import { GameSystem } from '@/types';
import type { ShadowdarkCharacterData, ShadowdarkFeature, ShadowdarkStat } from '@/types/game-systems';
import { SHEET_LONG_TEXT_MAX, SHEET_NAME_MAX, SHEET_SHORT_TEXT_MAX } from '@/constants/sheetLimits';
import { formatModifier } from '@/utils/rules/fifthEdition';
import { shadowdarkArmorClass, shadowdarkCarryingAdjustment, shadowdarkModifier, shadowdarkSpellDC, shadowdarkTitle, shadowdarkXpThreshold } from '@/utils/rules/shadowdark';
import Button from '../../ui/Button';
import ListLimitNote, { listIsFull } from '../ListLimitNote';
import { rollTarget, type SheetRollHandler } from '../useSheetRolls';
import { COIN_TYPES, EmptySection, gearUse, Section } from './ShadowdarkLayout';

const stats = {
  str: 'Strength', dex: 'Dexterity', con: 'Constitution',
  int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma',
} satisfies Record<ShadowdarkStat, string>;
const statKeys = Object.keys(stats) as ShadowdarkStat[];
const identities = {
  characterName: 'Character name', ancestry: 'Ancestry', characterClass: 'Class', background: 'Background',
  alignment: 'Alignment', title: 'Title', deity: 'Deity', languages: 'Languages',
} as const;
const fieldClass = 'input-cozy block w-full min-w-0 text-sm';
const fields = 'grid grid-cols-2 gap-3 sm:grid-cols-3';
type Patch = (data: Partial<ShadowdarkCharacterData>) => void;

function TextValue({ label, value, change, max = SHEET_SHORT_TEXT_MAX, multiline, list }: {
  label: string;
  value?: string;
  change?: (value: string) => void;
  max?: number;
  multiline?: boolean;
  list?: string;
}) {
  if (!change) return value && <div className="min-w-0 text-sm">
    <div className="font-medium text-ink-secondary">{label}</div>
    <div className="whitespace-pre-wrap wrap-anywhere">{value}</div>
  </div>;
  return <label className="block min-w-0 text-sm font-medium">{label}
    {multiline
      ? <textarea className={fieldClass} rows={3} maxLength={max} value={value ?? ''} onChange={event => change(event.target.value)} />
      : <input className={fieldClass} list={list} maxLength={max} value={value ?? ''} onChange={event => change(event.target.value)} />}
  </label>;
}

function NumberValue({ label, value, change, min = 0, max = 999_999, placeholder }: {
  label: string;
  value?: number;
  change?: (value: number | undefined) => void;
  min?: number;
  max?: number;
  placeholder?: string;
}) {
  if (!change) return value !== undefined && <div className="text-sm">
    <span className="block text-ink-secondary">{label}</span>{value}
  </div>;
  const invalid = value !== undefined && (!Number.isInteger(value) || value < min || value > max);
  return <label className="block min-w-0 text-sm font-medium">{label}
    <input className={fieldClass} type="number" inputMode="numeric" value={value ?? ''} min={min} max={max} step={1}
      placeholder={placeholder} aria-invalid={invalid || undefined}
      onChange={event => { if (!event.currentTarget.validity.badInput) change(event.currentTarget.value === '' ? undefined : event.currentTarget.valueAsNumber); }} />
    {invalid && <span className="text-danger-ink">Whole number {min} to {max}.</span>}
  </label>;
}

function Entries<T extends ShadowdarkFeature>({ title, singular, entries = [], change, extra, move }: {
  title: string;
  singular: string;
  entries?: T[];
  change?: (entries: T[]) => void;
  extra?: (entry: T, patch?: (entry: Partial<T>) => void) => ReactNode;
  move?: (index: number) => ReactNode;
}) {
  return <Section title={title}>
    {!entries.length && !change && <EmptySection>No {title.toLowerCase()} recorded.</EmptySection>}
    {entries.length > 0 && <ul className="divide-y divide-ink/10">
      {entries.map((entry, index) => {
        const patch = change && ((values: Partial<T>) => change(entries.map((row, at) => at === index ? { ...row, ...values } : row)));
        return <li key={index} className="space-y-2 py-2 first:pt-0 last:pb-0">
          {patch ? <label className="block text-sm font-medium">{singular} name
            <input className={fieldClass} maxLength={SHEET_SHORT_TEXT_MAX} value={entry.name ?? ''}
              onChange={event => patch({ ...entry, name: event.target.value })} />
          </label> : <strong className="block text-sm wrap-anywhere">{entry.name || singular}</strong>}
          {entry.talentRoll && <p className="text-xs">Level {entry.talentRoll.level} · dice {entry.talentRoll.dice.join(' + ')}{entry.talentRoll.choice && ` · ${entry.talentRoll.choice}`}{entry.talentRoll.statChange && ` · ${entry.talentRoll.statChange.before} → ${entry.talentRoll.statChange.after}`}</p>}
          {extra?.(entry, patch)}
          {(patch || entry.notes) && <details className="text-sm">
            <summary className="cursor-pointer rounded px-1 py-2 font-medium text-ink-secondary">Details{entry.name ? ` · ${entry.name}` : ''}</summary>
            <div className="px-1 pb-2">
              <TextValue label="Notes" value={entry.notes} max={SHEET_LONG_TEXT_MAX} multiline
                change={patch && (notes => patch({ ...entry, notes }))} />
              {move?.(index)}
            </div>
          </details>}
          {change && <Button type="button" size="sm" variant="ghost" onClick={() => change(entries.filter((_, at) => at !== index))}>
            Remove {entry.name || singular.toLowerCase()}
          </Button>}
        </li>;
      })}
    </ul>}
    {change && <>
      <Button type="button" variant="secondary" disabled={listIsFull(entries)}
        onClick={() => change([...entries, {} as T])}>Add {singular.toLowerCase()}</Button>
      <ListLimitNote full={listIsFull(entries)} />
    </>}
  </Section>;
}

function Abilities({ sheet, update, onRoll, onControlledCheck }: {
  sheet: ShadowdarkCharacterData;
  update?: Patch;
  onRoll?: SheetRollHandler;
  onControlledCheck?: (key: ShadowdarkStat) => Promise<void>;
}) {
  return <Section title="Ability scores">
    <div className="grid grid-cols-3 gap-2 lg:grid-cols-6">
      {statKeys.map(stat => {
        const score = sheet.stats?.[stat];
        const label = stats[stat];
        const modifier = score ? formatModifier(shadowdarkModifier(score)) : '—';
        const purpose = `${label} check`;
        const expression = `1d20${modifier}`;
        return <div key={stat} className="min-w-0 rounded-md border border-ink/10 bg-ink/5 px-2 py-2 text-center">
          <p className="text-xs font-bold tracking-wide text-ink-secondary">{stat.toUpperCase()}</p>
          {update ? <NumberValue label={label} value={score} min={1} max={99}
            change={value => update({ stats: { ...sheet.stats, [stat]: value } })} /> :
            <div className="text-sm font-medium"><span className="sr-only">{label} score </span>{score ?? '—'}</div>}
          {score && (onControlledCheck || onRoll) ? (
            <Button type="button" size="sm" variant="secondary" className="mt-1 min-h-11 w-full select-none text-base tabular-nums [-webkit-touch-callout:none]"
              aria-label={`${purpose} ${modifier}`}
              {...(!onControlledCheck && rollTarget(expression, purpose, GameSystem.SHADOWDARK))}
              onClick={() => { void (onControlledCheck ? onControlledCheck(stat) : onRoll?.(expression, purpose)); }}>{modifier}</Button>
          ) : <p className="mt-1 text-lg font-bold tabular-nums"><span className="sr-only">Modifier </span>{modifier}</p>}
        </div>;
      })}
    </div>
  </Section>;
}

function AnimalCargo({ sheet, update }: { sheet: ShadowdarkCharacterData; update?: Patch }) {
  const animal = sheet.travelAnimal;
  const set = (travelAnimal: ShadowdarkCharacterData['travelAnimal']) => update?.({ travelAnimal });
  if (!update && !animal) return null;
  const rules = animal?.kind === 'mount' && animal.redSands;
  return <div className="space-y-2">
    {update ? <label className="block text-sm">Inventory belongs to
      <select className={fieldClass} value={animal?.kind ?? 'character'} onChange={e => {
        const kind = e.target.value;
        set(kind === 'mount' || kind === 'companion' ? { kind, handler: animal?.handler, notes: animal?.notes, manualSlots: animal?.manualSlots } : undefined);
      }}><option value="character">Character</option><option value="mount">Mount</option><option value="companion">Companion</option></select>
    </label> : <p>{animal?.kind === 'mount' ? 'Mount cargo' : 'Companion inventory'}</p>}
    {animal && <>
      <TextValue label="Handler or rider" value={animal.handler} change={update && (handler => set({ ...animal, handler }))} />
      {animal.kind === 'mount' && (update ? <label className="block text-sm"><input type="checkbox" checked={!!rules}
        onChange={e => set({ ...animal, redSands: e.target.checked ? { load: 'led' } : undefined })} /> Use Red Sands mount rules</label>
        : rules && <p>Red Sands mount rules</p>)}
      {animal.kind === 'mount' && rules ? <>
        <NumberValue label="Mount Strength modifier" min={-10} max={20} value={rules.strengthModifier}
          change={update && (strengthModifier => set({ ...animal, redSands: { ...rules, strengthModifier } }))} />
        {update ? <label className="block text-sm">Mount load<select className={fieldClass} value={rules.load}
          onChange={e => set({ ...animal, redSands: { ...rules, load: e.target.value as typeof rules.load } })}>
          <option value="led">Led without rider</option><option value="ridden">Carrying a rider</option><option value="wagon">Pulling a wagon</option>
        </select></label> : <p>{ { led: 'Led without rider', ridden: 'Carrying a rider', wagon: 'Pulling a wagon' }[rules.load] }</p>}
        {rules.load === 'wagon' && <p>Half movement while pulling the wagon.</p>}
      </> : <NumberValue label="Cargo allowance in slots" value={animal.manualSlots} max={999} change={update && (manualSlots => set({ ...animal, manualSlots }))} />}
      {animal.kind === 'companion' && (update ? <label className="block text-sm"><input type="checkbox" checked={!!animal.pcInjuryProcedure}
        onChange={e => set({ ...animal, pcInjuryProcedure: e.target.checked })} /> Use the optional PC dying procedure at zero HP</label>
        : animal.pcInjuryProcedure && <p>Uses the PC dying procedure at zero HP.</p>)}
      <TextValue label="Animal training and procedures" max={SHEET_LONG_TEXT_MAX} multiline value={animal.notes} change={update && (notes => set({ ...animal, notes }))} />
    </>}
  </div>;
}

function Inventory({ sheet, update, picker }: { sheet: ShadowdarkCharacterData; update?: Patch; picker?: ReactNode }) {
  const { used, capacity, coinSlots, rowSlots, riderSlots } = gearUse(sheet);
  const rows = sheet.inventory ?? [];
  const change = update && ((inventory: typeof rows) => update({ inventory }));
  return <>
    <Section title="Gear and currency">
      <p className={`text-sm font-semibold ${capacity !== null && used > capacity ? 'text-warning-ink' : ''}`}>
        {used} / {capacity ?? '—'} gear slots used{riderSlots > 0 && ' (10 for rider and carried gear)'}{coinSlots > 0 && ` (${coinSlots} from coins)`}
      </p>
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {COIN_TYPES.map(coin => <NumberValue key={coin} label={coin.toUpperCase()} value={sheet.coins?.[coin]}
          change={update && (value => update({ coins: { ...sheet.coins, [coin]: value } }))} />)}
      </div>
      <AnimalCargo sheet={sheet} update={update} />
      {!sheet.travelAnimal && <NumberValue label="Gear capacity adjustment" value={sheet.gearCapacityBonus} min={-99} max={99}
        change={update && (gearCapacityBonus => update({ gearCapacityBonus }))} />}
    </Section>
    <Section title="Inventory">
      {picker}
      {rows.length === 0 && !change && <EmptySection>No gear recorded.</EmptySection>}
      {rows.length > 0 && !change && <div className="grid grid-cols-[minmax(0,1fr)_4rem_4rem] gap-2 border-b border-ink/15 pb-2 text-xs font-semibold text-ink-secondary">
        <span>Item</span><span>Quantity</span><span>Total slots</span>
      </div>}
      <ul className="divide-y divide-ink/10">
        {rows.map((row, index) => {
          const patch = change && ((values: Partial<typeof row>) => change(rows.map((value, at) => at === index ? { ...value, ...values } : value)));
          const definition = row.equipment?.definition;
          return <li key={row.itemId ?? index} className="py-2">
            <div className={patch
              ? 'grid grid-cols-2 items-start gap-2 text-sm [&>:first-child]:col-span-2 sm:grid-cols-[minmax(0,1fr)_6rem_6rem] sm:[&>:first-child]:col-span-1'
              : 'grid grid-cols-[minmax(0,1fr)_4rem_4rem] items-start gap-2 text-sm sm:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem]'}>
              {patch ? <TextValue label="Item name" value={row.name} change={name => patch({ name })} />
                : <strong className="wrap-anywhere">{row.name || 'Unnamed item'}</strong>}
              {patch ? <>
                <NumberValue label="Quantity" value={row.quantity} placeholder="1" change={quantity => patch({ quantity })} />
                <NumberValue label="Total slots" value={row.slots} placeholder={String(rowSlots[index])} change={slots => patch({ slots })} />
              </> : <>
                <span className="tabular-nums">{row.quantity ?? 1}</span>
                <span className="tabular-nums">{rowSlots[index]}</span>
              </>}
            </div>
            {row.itemId && <span className="text-xs text-ink-secondary">{row.equipped ? 'Equipped' : 'Carried'}</span>}
            {(patch || row.notes || row.equipment) && <details className="text-sm">
              <summary className="cursor-pointer rounded px-1 py-2 text-ink-secondary">Item details{row.name ? ` · ${row.name}` : ''}</summary>
              {definition?.category === 'equipment' && <div className="space-y-1 py-1">
                <p>{definition.name} · {row.equipment?.source} · Rev. {definition.revision}</p>
                <p>{definition.slots} slots per {definition.unitsPerSlot ?? 1} {definition.unit ?? 'unit'}{definition.firstBackpackFree && ' · first backpack free'}{row.slots !== undefined && ' · whole-row override applied'}</p>
                {definition.description && <p>{definition.description}</p>}
                {definition.capability && <p>{definition.capability}{definition.fuelType && ` · ${definition.fuelType}`}</p>}
              </div>}
              {patch && <label className="flex items-center gap-2 py-1"><input type="checkbox" checked={row.equipped ?? false}
                onChange={e => patch({ itemId: row.itemId ?? randomId(), equipped: e.target.checked })} /> Equipped</label>}
              <TextValue label="Item notes" value={row.notes} max={SHEET_LONG_TEXT_MAX} multiline change={patch && (notes => patch({ notes }))} />
              {change && <Button type="button" size="sm" variant="ghost" onClick={() => change(rows.filter((_, at) => at !== index))}>Remove {row.name || 'item'}</Button>}
            </details>}
          </li>;
        })}
      </ul>
      {change && <>
        <p className="text-xs text-ink-secondary">Total slots applies to the whole row. Leave it blank for the catalog rule or manual quantity. Enter 0 for free gear.</p>
        <Button type="button" variant="secondary" disabled={listIsFull(rows)} onClick={() => change([...rows, { itemId: randomId() }])}>Add item</Button>
        <ListLimitNote full={listIsFull(rows)} />
      </>}
    </Section>
  </>;
}

const featureSections = {
  ancestryAbilities: ['Ancestry abilities', 'Ancestry ability'],
  abilities: ['Class abilities', 'Class ability'],
  talents: ['Talents', 'Talent'],
  acquiredFeatures: ['Acquired features', 'Feature'],
} as const;
type FeatureKey = keyof typeof featureSections;

export function ShadowdarkFields({ sheet, weaponBonuses, weaponRollsReady = true, section = 'inventory', update, onRoll, onControlledCheck, picker, building }: {
  sheet: ShadowdarkCharacterData;
  weaponRollsReady?: boolean;
  weaponBonuses?: Record<string, number>;
  building?: boolean;
  picker?: (category: ShadowdarkContentCategory) => ReactNode;
  section?: 'overview' | 'combat' | 'inventory' | 'features' | 'magic' | 'notes';
  update?: Patch;
  onRoll?: SheetRollHandler;
  onControlledCheck?: (stat: ShadowdarkStat) => Promise<void>;
}) {
  const alignmentList = useId();
  const recordedClass = sheet.contentSelections?.find(item => item.definition.category === 'class')?.definition;
  const suggestedTitle = recordedClass?.category === 'class' && recordedClass.name === sheet.characterClass
    ? shadowdarkTitle(recordedClass.titles, sheet.level, sheet.alignment) : undefined;
  const threshold = shadowdarkXpThreshold(sheet.level);
  const carrying = recordedClass?.category === 'class' && recordedClass.name === sheet.characterClass && (sheet.level ?? 0) >= 1
    ? shadowdarkCarryingAdjustment(recordedClass.carryingAdjustment, sheet.stats?.con) : undefined;
  const wornArmor = section === 'combat' ? sheet.inventory?.filter(row => row.equipped && (row.quantity ?? 1) > 0 &&
    row.equipment?.definition.category === 'equipment' && ['armor', 'shield'].includes(row.equipment.definition.capability ?? '')) : undefined;
  const armor = section === 'combat' ? shadowdarkArmorClass(sheet.stats?.dex, sheet.inventory ?? []) : undefined;
  switch (section) {
    case 'overview': return <>
      <Abilities sheet={sheet} update={update} onRoll={onRoll} onControlledCheck={onControlledCheck} />
      {(update || sheet.deity || sheet.languages) && <Section title={update ? "Identity" : "Deity and languages"}>
        <div className={fields}>
          {(Object.keys(identities) as Array<keyof typeof identities>).filter(key => update || key === "deity" || key === "languages").map(key =>
            <div key={key} className="min-w-0 space-y-1"><TextValue label={identities[key]} value={sheet[key]}
              max={key === 'characterName' ? SHEET_NAME_MAX : SHEET_SHORT_TEXT_MAX}
              change={update && (value => update({ [key]: value }))} list={update && key === 'alignment' ? alignmentList : undefined} />
              {key === 'title' && update && suggestedTitle && suggestedTitle !== sheet.title && <Button type="button" size="sm" variant="secondary"
                onClick={() => update({ title: suggestedTitle })}>Use class title · {suggestedTitle}</Button>}
              {key === 'characterClass' ? picker?.('class') : key === 'languages' ? picker?.('language')
                : key !== 'characterName' && key !== 'title' && picker?.(key)}</div>)}
          {update && <datalist id={alignmentList}>{['Lawful', 'Neutral', 'Chaotic'].map(name => <option key={name} value={name} />)}</datalist>}
          {update && <TextValue label="Player" value={sheet.playerName} />}
          {update && <>
            <NumberValue label="Level" value={sheet.level} max={99} change={level => update({ level })} />
            <div><NumberValue label="XP" value={sheet.xp} change={xp => update({ xp })} />
              {threshold && <p className="mt-1 text-xs text-ink-secondary">{threshold} XP to gain a level</p>}
              {sheet.level === 0 && <p className="mt-1 text-xs text-ink-secondary">Advance after surviving the first adventure.</p>}</div>
          </>}
        </div>
      </Section>}
    </>;
    case 'combat': return <Section title="Combat record">
      <div className={fields}>
        <NumberValue label="Current HP" value={sheet.hp?.current ?? (update ? undefined : sheet.hp?.maximum)}
          change={update && (current => update({ hp: { ...sheet.hp, current } }))} />
        <NumberValue label="Maximum HP" value={sheet.hp?.maximum} change={update && (maximum => update({ hp: { ...sheet.hp, maximum } }))} />
        <NumberValue label="Armor Class" value={sheet.ac} change={update && (ac => update({ ac }))} />
      </div>
      <ShadowdarkWeapons weaponBonuses={weaponBonuses} sheet={sheet} update={update} onRoll={weaponRollsReady ? onRoll : undefined} />
      {sheet.externalImport && <details><summary>Imported source record</summary><pre className="max-h-48 overflow-auto whitespace-pre-wrap">{sheet.externalImport.original}</pre></details>}
      {update && !building && <LevelReview key={sheet.level} sheet={sheet} update={update} />}
      <ShadowdarkHpReview key={[sheet.level, sheet.ancestry, sheet.characterClass].join('/')} sheet={sheet} update={update} />
      {update && <details className="text-sm"><summary className="cursor-pointer py-2">Review AC from equipped inventory</summary>
        {armor ? <div className="space-y-2">
          <p>{armor.armor || 'Unarmored'} · base {armor.base}{armor.usesDexterity && ` · DEX ${formatModifier(armor.dex)}`}
            {armor.shieldName && ` · ${armor.shieldName} +${armor.shield}`} · calculated AC {armor.value}</p>
          <p>Include any custom armor, talent or magic adjustment in your manual AC.</p>
          <Button type="button" variant="secondary" size="sm" disabled={sheet.ac === armor.value}
            onClick={() => update({ ac: armor.value })}>Use calculated AC</Button>
        </div> : <p>Review your Dexterity and equipped items. Use manual AC when gear has custom or conflicting armor rules.</p>}
      </details>}
      {update && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={sheet.luckToken ?? false}
        onChange={event => update({ luckToken: event.target.checked })} /> Holding a luck token</label>}
      {!!wornArmor?.length && <div><h4 className="font-semibold">Equipped armor and shields</h4>
          {wornArmor.map((row, index) => <p key={row.itemId ?? index}>{row.name || row.equipment?.definition.name}</p>)}</div>}
      <h4 className="font-semibold">Manual combat record</h4>
      <div className={fields}>
        <TextValue label="Armor" value={sheet.armor} change={update && (armor => update({ armor }))} />
        <TextValue label="Shield" value={sheet.shield} change={update && (shield => update({ shield }))} />
      </div>
      <TextValue label="Weapons and combat notes" value={sheet.weapons} max={SHEET_LONG_TEXT_MAX} multiline
        change={update && (weapons => update({ weapons }))} />
      {!update && !sheet.weapons && !sheet.armor && !sheet.shield && <EmptySection>No manual combat notes recorded.</EmptySection>}
    </Section>;
    case 'inventory': return <>
      <Inventory sheet={sheet} update={update} picker={picker?.('equipment')} />
      {update && !sheet.travelAnimal && carrying !== undefined && <Section title="Class carrying adjustment">
        <p className="text-sm">Positive Constitution modifier · +{carrying}. Current adjustment · {sheet.gearCapacityBonus ?? 0}.</p>
        <Button type="button" size="sm" variant="secondary" disabled={sheet.gearCapacityBonus === carrying}
          onClick={() => update({ gearCapacityBonus: carrying })}>Use class adjustment</Button>
      </Section>}
    </>;
    case 'features': {
      const keys = Object.keys(featureSections) as FeatureKey[];
      return <div className="grid gap-3 lg:grid-cols-2">
        {update && <ShadowdarkAcquisition sheet={sheet} update={update} />}
        {picker?.('patron')}
        {keys.map(key => <Entries key={key} title={featureSections[key][0]} singular={featureSections[key][1]} entries={sheet[key]}
          change={update && (entries => update({ [key]: entries }))}
          move={update && (index => <label className="mt-2 block text-sm">Move feature
            <select className={fieldClass} value="" onChange={event => {
              const target = event.target.value as FeatureKey;
              const entry = sheet[key]?.[index];
              if (entry && target) update({ [key]: sheet[key]?.filter((_, at) => at !== index), [target]: [...(sheet[target] ?? []), entry] });
            }}>
              <option value="">Choose a group</option>
              {keys.filter(target => target !== key && !listIsFull(sheet[target] ?? [])).map(target =>
                <option key={target} value={target}>{featureSections[target][0]}</option>)}
            </select>
          </label>)} />)}
      </div>;
    }
    case 'magic': {
      const score = sheet.castingStat && sheet.stats?.[sheet.castingStat];
      return <>
        <Section title="Spellcasting">
          {picker?.('casting-profile')}{picker?.('resource')}{picker?.('spell')}
          <ShadowdarkCasting sheet={sheet} update={update} />
          <div className={fields}>
            {update ? <label className="block text-sm font-medium">Casting ability
              <select className={fieldClass} value={sheet.castingStat ?? ''}
                onChange={event => update({ castingStat: (event.target.value || undefined) as ShadowdarkStat | undefined })}>
                <option value="">None recorded</option>
                {statKeys.map(stat => <option key={stat} value={stat}>{stats[stat]}</option>)}
              </select>
            </label> : <TextValue label="Casting ability" value={sheet.castingStat && stats[sheet.castingStat]} />}
            <NumberValue label="Spellcasting bonus" value={sheet.castingBonus} min={-99} max={99}
              change={update && (castingBonus => update({ castingBonus }))} />
          </div>
        </Section>
        <Entries title="Spells" singular="Spell" entries={sheet.spells} change={update && (spells => update({ spells }))}
          extra={(spell, patch) => {
            const dc = spell.tier && shadowdarkSpellDC(spell.tier);
            const purpose = `Cast ${spell.name} (DC ${dc})`;
            const expression = score && `1d20${formatModifier(shadowdarkModifier(score) + (sheet.castingBonus ?? 0))}`;
            return <div className="flex flex-wrap items-end gap-3">
              <NumberValue label="Tier" value={spell.tier} min={1} max={5} change={patch && (tier => patch({ tier }))} />
              {dc && <span className="text-sm font-semibold text-spirit-ink">DC {dc}</span>}
              {patch ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={spell.lost ?? false}
                onChange={event => patch({ lost: event.target.checked })} /> Lost</label>
                : spell.lost && <span className="text-sm text-danger-ink">Lost</span>}
              {!update && !spell.lost && onRoll && expression && dc && spell.name &&
                <Button type="button" variant="secondary" {...rollTarget(expression, purpose, GameSystem.SHADOWDARK)}
                  onClick={() => { void onRoll(expression, purpose); }}>{purpose}</Button>}
            </div>;
          }} />
      </>;
    }
    case 'notes': return <Section title="Character notes">
      {!update && !sheet.notes ? <EmptySection>No notes recorded.</EmptySection> :
        <TextValue label="Character notes" value={sheet.notes} max={SHEET_LONG_TEXT_MAX} multiline
          change={update && (notes => update({ notes }))} />}
    </Section>;
  }
}
