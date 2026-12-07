import { useId, useState, type ReactNode } from 'react';
import { Backpack, BookOpen, ScrollText, Shield, Sparkles, Swords, UserRound } from 'lucide-react';
import type { ShadowdarkCharacterData } from '@/types/game-systems';
import { redSandsMountLoad, inventorySlots, shadowdarkGearCapacity, shadowdarkXpThreshold } from '@/utils/rules/shadowdark';
import { headerInk, toStoredHexColor } from '@/utils/themeColor';
import { SheetTabs, sheetTabPanel, type SheetTab } from '../SheetTabs';

export const COIN_TYPES = ['gp', 'sp', 'cp'] as const;
export function gearUse(sheet: ShadowdarkCharacterData) {
  const coins = COIN_TYPES.reduce((total, key) => total + (sheet.coins?.[key] ?? 0), 0);
  // Core p. 35. An explicit total, including zero, takes priority over quantity.
  const coinSlots = Math.max(0, Math.ceil((coins - 100) / 100));
  const rowSlots = inventorySlots(sheet.inventory ?? []);
  const itemSlots = rowSlots.reduce((total, slots) => total + slots, 0);
  const animal = sheet.travelAnimal;
  const procedure = animal?.kind === 'mount' && animal.redSands;
  const { capacity, riderSlots } = procedure ? redSandsMountLoad(procedure.strengthModifier, procedure.load)
    : { capacity: animal ? animal.manualSlots ?? null : shadowdarkGearCapacity(sheet.stats?.str, sheet.gearCapacityBonus), riderSlots: 0 };
  return { used: coinSlots + itemSlots + riderSlots, riderSlots, coinSlots, rowSlots, capacity };
}

export function ShadowdarkHeader({ sheet, name, portrait, owner, children, onEditPortrait }: {
  sheet: ShadowdarkCharacterData;
  name: string;
  portrait?: string | null;
  onEditPortrait?: () => void;
  owner?: string;
  children?: ReactNode;
}) {
  const color = toStoredHexColor(sheet.themeColor ?? '');
  const ink = color && headerInk(color);
  const animal = sheet.travelAnimal;
  const identity = animal ? [animal.kind === 'mount' ? 'Mount' : 'Companion', animal.handler && `Handler or rider · ${animal.handler}`].filter(Boolean) : [sheet.level === undefined ? undefined : `Level ${sheet.level}`,
    [sheet.ancestry, sheet.characterClass].filter(Boolean).join(' '), sheet.alignment].filter(Boolean);
  const portraitClass = `grid size-16 shrink-0 place-items-center overflow-hidden rounded-lg ring-1 ring-current/20 sm:size-24 ${ink ? ink.chip : 'bg-ink/10'}`;
  const picture = portrait ? <img src={portrait} alt="" className="size-full object-cover" /> : <UserRound aria-hidden="true" className="size-7 opacity-65" />;
  return <header data-sheet-header className={`flex flex-wrap items-center gap-3 rounded-t-lg p-3 sm:gap-4 sm:p-6 ${ink ? ink.text : 'bg-ink/10 text-ink'}`}
    style={color ? { backgroundColor: color } : undefined}>
    {onEditPortrait ? <button type="button" onClick={onEditPortrait} aria-label="Edit portrait"
      className={`relative ${portraitClass} focus-visible:ring-2`}>
      {picture}<span className="absolute inset-x-0 bottom-0 bg-black/75 py-0.5 text-center text-xs text-white">Edit portrait</span>
    </button> : <div className={portraitClass}>{picture}</div>}
    <div className="min-w-0 flex-1">
      <p className={`text-xs font-semibold tracking-wider uppercase ${ink ? ink.soft : 'text-ink-secondary'}`}>Shadowdark RPG</p>
      <h2 className="mt-1 text-xl leading-tight font-bold wrap-anywhere sm:text-3xl">{name}</h2>
      {identity.length > 0 && <p className="mt-1 text-sm wrap-anywhere">{identity.join(' · ')}</p>}
      {(sheet.title || sheet.background || owner) && <p className={`mt-1 text-sm wrap-anywhere ${ink ? ink.soft : 'text-ink-secondary'}`}>
        {[sheet.title, sheet.background, owner].filter(Boolean).join(' · ')}
      </p>}
    </div>
    {children}
  </header>;
}

type SectionId = 'overview' | 'combat' | 'inventory' | 'features' | 'magic' | 'notes';
const tabs: SheetTab<SectionId>[] = [
  { id: 'overview', label: 'Overview', icon: UserRound },
  { id: 'combat', label: 'Combat', icon: Swords },
  { id: 'inventory', label: 'Inventory', icon: Backpack },
  { id: 'features', label: 'Features', icon: Shield },
  { id: 'magic', label: 'Magic', icon: Sparkles },
  { id: 'notes', label: 'Notes', icon: BookOpen },
];

export function ShadowdarkSections({ sheet, editing, render }: {
  sheet: ShadowdarkCharacterData;
  editing?: boolean;
  render: (section: SectionId) => ReactNode;
}) {
  const id = useId();
  const [selected, setSelected] = useState<SectionId>('overview');
  const available = editing || sheet.resources?.length || sheet.castingStat || sheet.castingBonus !== undefined || sheet.spells?.length ||
    sheet.contentSelections?.some(item => item.definition.category === 'casting-profile' || item.definition.category === 'resource')
    ? tabs : tabs.filter(tab => tab.id !== 'magic');
  const active = available.some(tab => tab.id === selected) ? selected : 'overview';
  return <>
    <SheetTabs compact id={id} tabs={available} active={active} onSelect={setSelected} underline={toStoredHexColor(sheet.themeColor ?? '') ?? 'var(--color-brand)'} />
    <div data-sheet-body {...sheetTabPanel(id, active)} className="min-w-0 space-y-4 p-3 sm:p-5">{render(active)}</div>
  </>;
}

export function ShadowdarkSummary({ sheet }: { sheet: ShadowdarkCharacterData }) {
  const gear = gearUse(sheet);
  const xpThreshold = shadowdarkXpThreshold(sheet.level);
  const hp = sheet.hp?.current ?? sheet.hp?.maximum;
  const facts = [
    { label: 'Hit points', value: `${hp ?? '—'} / ${sheet.hp?.maximum ?? '—'}`, color: 'text-danger-ink' },
    { label: 'Armor class', value: sheet.ac ?? '—' },
    ...(sheet.travelAnimal ? [
      { label: 'Cargo carried', value: gear.used - gear.riderSlots },
      ...(gear.riderSlots ? [{ label: 'Rider allowance used', value: gear.riderSlots }] : []),
    ] : [
      { label: 'Level', value: sheet.level ?? '—' },
      { label: 'XP', value: xpThreshold ? `${sheet.xp ?? '—'} / ${xpThreshold}` : sheet.xp ?? '—' },
    ]),
    { label: 'Gear slots', value: `${gear.used} / ${gear.capacity ?? '—'}`, color: gear.capacity !== null && gear.used > gear.capacity ? 'text-warning-ink' : undefined },
    ...(!sheet.travelAnimal && sheet.luckToken !== undefined ? [{ label: 'Luck', value: sheet.luckToken ? 'Held' : 'None' }] : []),
  ];
  return <dl aria-label="Character summary" className={`grid grid-cols-3 gap-px border-y border-ink/10 bg-ink/10 ${sheet.luckToken === undefined ? 'sm:grid-cols-5' : 'sm:grid-cols-6'}`}>
    {facts.map(({ label, value, color }) => <div key={label} className="min-w-0 bg-paper px-2 py-2.5 text-center sm:px-3">
      <dt className="text-xs font-semibold text-ink-secondary">{label}</dt>
      <dd className={`mt-0.5 text-lg leading-tight font-bold tabular-nums wrap-anywhere ${color ?? ''}`}>{value}</dd>
    </div>)}
  </dl>;
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="min-w-0 overflow-hidden rounded-lg border border-ink/15">
    <h3 className="border-b border-ink/10 bg-ink/5 px-3 py-2 text-sm font-semibold sm:px-4">{title}</h3>
    <div className="space-y-3 p-3 sm:p-4">{children}</div>
  </section>;
}

export function EmptySection({ children }: { children: ReactNode }) {
  return <p className="flex items-start gap-2 text-sm text-ink-secondary">
    <ScrollText className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{children}
  </p>;
}
