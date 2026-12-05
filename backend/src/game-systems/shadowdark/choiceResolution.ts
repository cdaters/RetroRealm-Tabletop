import { isDeepStrictEqual } from 'node:util';
import type { ContentManifest, ContentSnapshot, ContentPack } from './contentSchema';

type AliasGroup = NonNullable<ContentManifest['choiceGroups']>[number];
type Guidance = NonNullable<ContentPack['generation']>[number];

// These edition identifiers and revision pairs were checked against each other.
// A new edition or revision must be reviewed before it joins an existing choice.
const publishedAncestries: AliasGroup[] = ['dwarf', 'elf', 'goblin', 'halfling', 'half-orc', 'human'].map(slug =>
  ['sd-core', 'sd-quickstart'].map(pack => ({ id: `${pack}:ancestry:${slug}`, revision: 2 }))
);

function comparable(snapshot: ContentSnapshot) {
  const { id: _id, revision: _revision, page: _page, description, ...mechanics } = snapshot.definition;
  return { ...mechanics, description: description?.replace(/\(pg\. \d+\)/g, '(page reference)') };
}

export function choiceGroups(configured: AliasGroup[] | undefined) {
  const groups = configured ?? publishedAncestries;
  const seen = new Set<string>();
  for (const group of groups) {
    for (const { id } of group) {
      if (seen.has(id) || id.split(':')[1] !== group[0].id.split(':')[1])
        throw Error('A choice group must contain distinct, same-category identifiers used in no other group.');
      seen.add(id);
    }
  }
  return groups;
}

/** Resolve only authorized candidates. Exact-ID reads and recorded snapshots
 * never pass through this function. Supplemental guidance may be absent in an
 * abridged source; two different supplied rules must remain separate. */
export function resolveChoices(candidates: ContentSnapshot[], groups: AliasGroup[], guidance: Map<string, Guidance>) {
  const available = new Map(candidates.map(s => [s.definition.id, s]));
  const aliases = new Map<string, string>();
  for (const group of groups) {
    const representatives: { snapshot: ContentSnapshot; rules?: Omit<Guidance, 'id'> }[] = [];
    for (const { id, revision } of group) {
      const entry = available.get(id);
      if (entry?.definition.revision !== revision) continue;
      const supplied = guidance.get(id);
      const rules = supplied ? { ...supplied, id: '' } : undefined;
      const match = representatives.find(other =>
        isDeepStrictEqual(comparable(entry), comparable(other.snapshot)) &&
        (!rules || !other.rules || isDeepStrictEqual(rules, other.rules)));
      if (match) {
        aliases.set(id, match.snapshot.definition.id);
        // An abridged preferred edition cannot bridge two conflicting tables.
        match.rules ??= rules;
      } else representatives.push({ snapshot: entry, rules });
    }
  }
  const visible = candidates.filter(s => !aliases.has(s.definition.id));
  const byName = new Map<string, ContentSnapshot[]>();
  for (const s of visible) {
    const key = s.definition.category + ':' + s.definition.name.toLowerCase();
    const rows = byName.get(key);
    if (rows) rows.push(s);
    else byName.set(key, [s]);
  }
  const labels: Record<string, string> = {};
  for (const rows of byName.values()) {
    if (rows.length === 1) continue;
    for (const s of rows) {
      const sharedSource = rows.some(other => other !== s && other.source === s.source);
      labels[s.definition.id] = `${s.definition.name} (${sharedSource ? s.definition.id : s.source})`;
    }
  }
  return { visible, aliases, labels };
}
