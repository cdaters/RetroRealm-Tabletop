import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, X } from 'lucide-react';
import api from '@/services/api';
import { useDebounce } from '@/hooks/useDebounce';
import type { Character } from '@/types';
import type { ShadowdarkContentCategory, ShadowdarkContentSnapshot } from '@/types/game-systems/shadowdark';
import { Button } from '@/components/ui';
import { Section } from './ShadowdarkLayout';

const labels: Record<ShadowdarkContentCategory, string> = {
  background: 'Background', alignment: 'Alignment', deity: 'Deity', language: 'Language', patron: 'Patron', spell: 'Spell',
  ancestry: 'Ancestry', class: 'Class', equipment: 'Equipment',
  'casting-profile': 'Casting profile', resource: 'Resource',
};

export function contentCategories(section: string): ShadowdarkContentCategory[] {
  switch (section) {
    case 'overview': return ['ancestry', 'class', 'background', 'alignment', 'deity', 'language'];
    case 'features': return ['patron'];
    case 'inventory': return ['equipment'];
    case 'magic': return ['casting-profile', 'resource', 'spell'];
    default: return [];
  }
}

const stateLabel = {
  available: 'Available',
  disabled: 'Source disabled here',
  unavailable: 'Source unavailable here',
  different: 'Different definition available',
};

function SnapshotLabel({ snapshot, label }: { snapshot: ShadowdarkContentSnapshot; label?: string }) {
  const def = snapshot.definition;
  return <>
    <span className="block font-semibold wrap-anywhere">{label ?? snapshot.definition.name}</span>
    <details className="mt-1 text-sm">
      <summary className="cursor-pointer">Source details</summary>
      <span className="block text-xs text-ink-secondary wrap-anywhere">
      {labels[snapshot.definition.category]} · {snapshot.source}{snapshot.sourceVersion && ` ${snapshot.sourceVersion}`}{def.page && ` · p. ${def.page}`} · Rev. {snapshot.definition.revision}
    </span>

      {def.category === 'spell' && <p>Tier {def.tier} · {def.lists.join(', ')} · {def.range} · {def.duration}</p>}
      {def.description && <p>{def.description}</p>}
      {def.category === 'class' && <>
        <p>Hit die {def.hitDie} · Weapons {def.weapons} · Armor {def.armor}</p>
        {def.features?.map(feature => <p key={feature.name}><strong>{feature.name}</strong> {feature.description}</p>)}
        {def.talentNote && <p>{def.talentNote}</p>}
        {def.talents?.map(talent => <p key={talent.roll}><strong>{talent.roll}</strong> {talent.effect}</p>)}
        {def.titles?.map(row => <p key={row.levels}>Levels {row.levels} · {Object.entries(row.titles).map(([alignment, title]) => `${alignment} ${title}`).join(' · ')}</p>)}
        {def.spellsKnown && <details><summary>Spells known by tier</summary>{def.spellsKnown.map((row, index) =>
          <p key={index}>Level {index + 1} · {row.join(' / ')}</p>)}</details>}
      </>}
    </details>
  </>;
}

export function ShadowdarkRecordedContent({ section, selections }: {
  section: string;
  selections: readonly ShadowdarkContentSnapshot[];
}) {
  const categories = contentCategories(section);
  const matching = selections.filter(snapshot => categories.includes(snapshot.definition.category));
  if (!matching.length) return null;
  return <Section title="Recorded content">
    <ul className="grid gap-2 sm:grid-cols-2">
      {matching.map(snapshot => <li key={snapshot.definition.id} className="rounded-md border border-ink/10 px-3 py-2 text-sm">
        <SnapshotLabel snapshot={snapshot} />
      </li>)}
    </ul>
  </Section>;
}

export function ShadowdarkContentChoices({ character, section, selections, pending, isTemplate, choose, remove, field }: {
  character: Character;
  section: string;
  selections: readonly ShadowdarkContentSnapshot[];
  pending: readonly { id: string; revision: number }[];
  isTemplate?: boolean;
  choose: (snapshot: ShadowdarkContentSnapshot) => void;
  remove: (id: string) => void;
  field?: ShadowdarkContentCategory;
}) {
  const categories = field ? [field] : contentCategories(section);
  const [category, setCategory] = useState(categories[0]);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const query = useDebounce(search.trim(), 180);
  const controls = useId();
  const matching = selections.filter(snapshot => categories.includes(snapshot.definition.category));
  const catalog = useQuery({
    queryKey: ['shadowdark-content', character.id, character.updatedAt, character.campaignId, !!isTemplate, category, query],
    queryFn: () => isTemplate ? api.getShadowdarkTemplateContent(character.id, category, query)
      : api.getShadowdarkCharacterContent(character.id, category, query),
    enabled: open || matching.length > 0,
    staleTime: 0,
    retry: false,
  });
  if (!categories.length) return null;
  return <div className="space-y-2">
    {matching.length > 0 && <ul className="divide-y divide-ink/10">
      {matching.map(snapshot => {
        const id = snapshot.definition.id;
        const status = catalog.data?.status.find(item => item.id === id)?.state;
        const pendingSelection = pending.some(item => item.id === id);
        return <li key={id} className="flex items-center gap-2 py-2">
          <div className="min-w-0 flex-1 text-sm">
            <SnapshotLabel snapshot={snapshot} />
            {(pendingSelection || status) && <span className="mt-1 inline-block rounded bg-ink/5 px-2 py-0.5 text-xs font-medium">
              {pendingSelection ? 'Pending save' : status && stateLabel[status]}
            </span>}
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={() => remove(id)} aria-label={`Remove ${snapshot.definition.name} reference`}>
            <X className="size-4" aria-hidden="true" />
          </Button>
        </li>;
      })}
    </ul>}
    <Button type="button" variant="secondary" aria-expanded={open} aria-controls={open ? controls : undefined} onClick={() => setOpen(!open)}>
      <Search className="mr-1 size-4" aria-hidden="true" />{open ? 'Close content search' : field ? `Browse ${labels[field].toLowerCase()}` : 'Browse content'}
    </Button>
    {open && <div id={controls} className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        {categories.length > 1 && <label className="text-sm">Content type
          <select className="input-cozy block w-full" value={category} onChange={event => setCategory(event.target.value as ShadowdarkContentCategory)}>
            {categories.map(item => <option key={item} value={item}>{labels[item]}</option>)}
          </select>
        </label>}
        <label className="text-sm">Search by name or source
          <input className="input-cozy block w-full" type="search" value={search} maxLength={120} onChange={event => setSearch(event.target.value)} />
        </label>
      </div>
      {catalog.isError && <p role="alert" className="text-sm text-danger-ink">Content could not be loaded. Manual editing is available.</p>}
      {!catalog.data && catalog.isFetching && <p role="status" className="text-sm">Loading content…</p>}
      {catalog.data?.definitions.length === 0 && <p role="status" className="text-sm text-ink-secondary">No enabled content matches this search.</p>}
      {catalog.data?.definitions.length ? <ul className="divide-y divide-ink/10 rounded border border-ink/10">
        {catalog.data.definitions.map(snapshot => {
          const existing = selections.find(item => item.definition.id === snapshot.definition.id);
          const alreadySelected = category !== 'equipment' && existing?.definition.revision === snapshot.definition.revision;
          const verb = category === 'equipment' ? 'Review' : existing ? 'Choose revision' : 'Choose';
          return <li key={snapshot.definition.id} className="flex flex-wrap items-center justify-between gap-2 p-2.5 text-sm">
            <div className="min-w-0"><SnapshotLabel snapshot={snapshot} label={catalog.data.choiceLabels?.[snapshot.definition.id]} /></div>
            <Button type="button" variant="secondary" size="sm"
              disabled={query !== search.trim() || alreadySelected}
              aria-label={alreadySelected ? `${snapshot.definition.name} selected` : `${verb} ${snapshot.definition.name}`}
              onClick={() => choose(snapshot)}>{alreadySelected ? 'Selected' : verb}</Button>
          </li>;
        })}
      </ul> : null}
      {catalog.data?.more && <p className="text-sm text-ink-secondary">Refine the search to see more results.</p>}
    </div>}
  </div>;
}
