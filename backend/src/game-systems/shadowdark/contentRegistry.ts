import { choiceGroups, resolveChoices } from './choiceResolution';
import { isDeepStrictEqual } from 'node:util';
import { contentManifestSchema, contentSnapshotSchema, type ContentCategory, type ContentDefinition, type ContentSnapshot } from './contentSchema';

function references(definition: ContentDefinition): Array<{ id: string; category: ContentCategory }> {
  const refs = definition.derivedFrom ? [{ id: definition.derivedFrom, category: definition.category }] : [];
  if (definition.category === 'class') {
    if (definition.castingProfile) refs.push({ id: definition.castingProfile, category: 'casting-profile' });
    for (const id of definition.resources ?? []) refs.push({ id, category: 'resource' });
  }
  return refs;
}

/** Check and order the whole graph before any candidate can be selected. */
function dependencyOrder(graph: ReadonlyMap<string, readonly string[]>): string[] {
  const order: string[] = [];
  const complete = new Set<string>();
  for (const root of graph.keys()) {
    if (complete.has(root)) continue;
    const path = new Set([root]);
    const stack = [{ id: root, next: 0 }];
    // Use a stack so a long chain of custom derivatives cannot exhaust the JS stack.
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const edge = graph.get(frame.id)?.[frame.next++];
      if (edge === undefined) {
        stack.pop();
        path.delete(frame.id);
        complete.add(frame.id);
        order.push(frame.id);
      } else if (path.has(edge)) {
        throw new Error(`Cyclic dependency: ${[...path, edge].join(' → ')}`);
      } else if (!complete.has(edge)) {
        path.add(edge);
        stack.push({ id: edge, next: 0 });
      }
    }
  }
  return order;
}

export function createContentRegistry(input: unknown) {
  const parsed = contentManifestSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`${issue.path.join('.') || 'Manifest'}: ${issue.message}`);
  }
  const manifest = parsed.data;
  const packs = new Map(manifest.packs.map(pack => [pack.id, pack]));
  if (packs.size !== manifest.packs.length) throw new Error('Duplicate pack identifier or conflicting pack versions');

  const shareable = new Set(manifest.browserShareable);
  if (shareable.size !== (manifest.browserShareable?.length ?? 0)) throw new Error('Duplicate browser source');
  const localPacks = new Set([...packs.keys(), ...manifest.personal, ...Object.values(manifest.campaigns ?? {}).flat()]);
  const profiles = new Map(Object.entries({ personal: manifest.personal, ...manifest.campaigns }));
  for (const [profile, sources] of profiles) {
    if (new Set(sources).size !== sources.length) throw new Error(`${profile}: duplicate enabled source`);
    // Keep absent source IDs in the profile so a restored pack can be used again.
  }

  const definitions = new Map<string, ContentSnapshot>();
  const dependencies = new Map<string, string[]>();
  for (const pack of packs.values()) {
    const ids = new Set<string>();
    const required: string[] = [];
    for (const dep of pack.dependencies ?? []) {
      if (ids.has(dep.packId)) throw new Error(`${pack.id}: duplicate dependency ${dep.packId}`);
      ids.add(dep.packId);
      const installed = packs.get(dep.packId);
      if (!installed && dep.optional) continue;
      if (!installed || installed.version < dep.minimumVersion) {
        throw new Error(`${pack.id}: requires ${dep.packId} version ${dep.minimumVersion} or higher`);
      }
      required.push(dep.packId);
    }
    dependencies.set(pack.id, required);
    const creatureIds = new Set<string>();
    for (const creature of pack.creatures ?? []) {
      if (!creature.id.startsWith(`${pack.id}:creature:`)) throw new Error(`${creature.id}: expected creature in ${pack.id}`);
      if (creatureIds.has(creature.id)) throw new Error(`${creature.id}: duplicate creature`);
      creatureIds.add(creature.id);
    }
    const magicIds = new Set<string>();
    for (const item of pack.magicItems ?? []) {
      if (!item.id.startsWith(pack.id + ':magic-item:') || magicIds.has(item.id))
        throw new Error(item.id + ': expected a distinct magic-item identifier in ' + pack.id);
      magicIds.add(item.id);
    }
    for (const definition of pack.definitions) {
      if (!definition.id.startsWith(`${pack.id}:`)) throw new Error(`${definition.id}: expected namespace ${pack.id}`);
      if (definitions.has(definition.id)) throw new Error(`${definition.id}: duplicate definition or conflicting revisions`);
      definitions.set(definition.id, {
        schemaVersion: 1, packId: pack.id, packVersion: pack.version, source: pack.name,
        attribution: pack.attribution, ...(pack.sourceVersion && { sourceVersion: pack.sourceVersion }), definition,
      });
    }
  }
  const groups = choiceGroups(manifest.choiceGroups);
  const guidance = new Map(manifest.packs.flatMap(pack => (pack.generation ?? []).map(entry => [entry.id, entry] as const)));
  const packOrder = dependencyOrder(dependencies);

  const edges = new Map<string, string[]>();
  for (const [id, entry] of definitions) {
    edges.set(id, references(entry.definition).map(ref => {
      const target = definitions.get(ref.id);
      if (!target) throw new Error(`${id}: missing definition ${ref.id}`);
      if (target.definition.category !== ref.category) throw new Error(`${id}: expected ${ref.id} to be ${ref.category}`);
      if (target.packId !== entry.packId && !dependencies.get(entry.packId)?.includes(target.packId)) {
        throw new Error(`${id}: declare a dependency on ${target.packId} before referencing ${ref.id}`);
      }
      return ref.id;
    }));
  }
  const order = dependencyOrder(edges);
  function enabledSources(profile: string, browser = false) {
    const sources = profiles.get(profile) ?? (browser ? [] : undefined);
    if (!sources) throw new Error(`No source profile for ${profile}`);
    const enabled = new Set(sources);
    const enabledPacks = new Set<string>();
    for (const id of packOrder) {
      if (enabled.has(id) && (!browser || shareable.has(id)) && (packs.get(id)!.dependencies ?? []).every(dep => dep.optional || enabledPacks.has(dep.packId))) {
        enabledPacks.add(id);
      }
    }
    return enabledPacks;
  }
  function choices(profile: string, browser = false) {
    const enabledPacks = enabledSources(profile, browser);
    const available = new Set<string>();
    for (const id of order) {
      const { packId } = definitions.get(id)!;
      if (enabledPacks.has(packId) && edges.get(id)!.every(ref => available.has(ref))) available.add(id);
    }
    return available;
  }

  return {
    discover(profile: string) {
      const available = choices(profile);
      const enabled = new Set(profiles.get(profile));
      const sourceIds = [...new Set([...packs.keys(), ...enabled])].sort();
      return {
        sources: sourceIds.map(id => {
          const pack = packs.get(id);
          return { id, enabled: enabled.has(id), ...(pack ? { name: pack.name, version: pack.version } : { missing: true }) };
        }),
        definitions: [...available].sort().map(id => contentSnapshotSchema.parse(definitions.get(id))),
      };
    },
    gmMagicItems(profile: string) {
      const enabled = enabledSources(profile, true);
      return manifest.packs.filter(pack => enabled.has(pack.id)).flatMap(pack => (pack.magicItems ?? []).map(item => ({
        ...item, source: pack.name, packVersion: pack.version, sourceVersion: pack.sourceVersion, attribution: pack.attribution,
      })));
    },
    creaturePacks(profile: string) {
      const enabled = enabledSources(profile, true);
      return manifest.packs.filter(pack => enabled.has(pack.id) && pack.creatures?.length);
    },
    builderPage(profile: string, offset: number) {
      const enabled = choices(profile, true);
      const { aliases, labels } = resolveChoices([...enabled].map(id => definitions.get(id)!), groups, guidance);
      const ids = [...enabled].sort();
      const entries = ids.slice(offset, offset + 32).map(id => {
        const { definition, source, packId, packVersion } = definitions.get(id)!;
        return { id, name: definition.name, category: definition.category, revision: definition.revision,
          choiceOf: aliases.get(id), choiceLabel: labels[id], source, packId, packVersion, guidance: guidance.get(id),
          ...(definition.category === 'equipment' && { capability: definition.capability, weaponMode: definition.weapon?.modes }),
          ...(definition.category === 'spell' && { tier: definition.tier, lists: definition.lists }),
          ...(definition.category === 'class' && { hitDie: definition.hitDie, spellsKnown: definition.spellsKnown?.[0] }),
          ...(definition.category === 'ancestry' && { advantage: definition.hitDieAdvantage, extraTalents: definition.extraStartingTalents }) };
      });
      return { entries, next: offset + entries.length < ids.length ? offset + entries.length : null };
    },
    browserCounts(profile: string) {
      const counts = new Map<string, number>();
      for (const id of choices(profile, true)) {
        const pack = definitions.get(id)!.packId;
        counts.set(pack, (counts.get(pack) ?? 0) + 1);
      }
      return counts;
    },
    browserSearch(profile: string, query: string, category?: ContentCategory) {
      const available = choices(profile, true);
      const matches = [...available].map(id => definitions.get(id)!).filter(({ definition, source }) =>
        (!category || category === definition.category) && `${definition.name} ${source}`.toLowerCase().includes(query));
      const { visible, labels } = resolveChoices(matches, groups, guidance);
      visible.sort((a, b) => a.definition.name.localeCompare(b.definition.name) || a.definition.id.localeCompare(b.definition.id));
      return { definitions: visible.slice(0, 24), choiceLabels: Object.fromEntries(visible.slice(0, 24).filter(s => labels[s.definition.id]).map(s => [s.definition.id, labels[s.definition.id]])), more: visible.length > 24 };
    },
    browserChoice(profile: string, id: string, revision: number) {
      const value = definitions.get(id);
      return value?.definition.revision === revision && choices(profile, true).has(id) ? value : undefined;
    },
    browserStatus(profile: string, snapshots: readonly ContentSnapshot[]) {
      const available = choices(profile, true);
      return snapshots.map(({ packId, definition }) => {
        const current = definitions.get(definition.id);
        const state = !shareable.has(packId) || !current ? 'unavailable' : !available.has(definition.id) ? 'disabled'
          : current.definition.revision !== definition.revision ? 'different'
          : isDeepStrictEqual(current.definition, definition) ? 'available' : 'different';
        return { id: definition.id, state };
      });
    },
    isLocalPrivatePack(id: string) {
      return localPacks.has(id) && !shareable.has(id);
    },
    select(profile: string, ids: readonly string[]) {
      const available = choices(profile);
      return ids.map(id => {
        if (!available.has(id)) throw new Error(`${id}: unavailable for new selections in ${profile}`);
        return contentSnapshotSchema.parse(definitions.get(id));
      });
    },
    status(profile: string, snapshots: readonly ContentSnapshot[]) {
      const available = choices(profile);
      return snapshots.map(snapshot => {
        const id = snapshot.definition.id;
        const current = definitions.get(id);
        const availability = !current ? 'missing' : available.has(id) ? 'available' : 'disabled';
        const revision = !current ? undefined : current.definition.revision !== snapshot.definition.revision
          ? 'different' : isDeepStrictEqual(current.definition, snapshot.definition) ? 'same' : 'conflict';
        return { snapshot, availability, revision, currentRevision: current?.definition.revision };
      });
    },
  };
}
