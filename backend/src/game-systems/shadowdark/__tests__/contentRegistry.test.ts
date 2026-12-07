import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createContentRegistry } from '../contentRegistry';
import { contentManifestSchema, contentSelectionsSchema } from '../contentSchema';
import { runContentCommand } from '../../../scripts/shadowdark-content';
import { shadowdarkCharacterDataSchema } from '../../../validators/game-systems/shadowdark.schema';

const examples = resolve(__dirname, '../../../../../Examples/ShadowdarkRegistry');
const manifestFile = join(examples, 'manifest.json');
const sheetFile = join(examples, 'sheet.json');
const fixture = () => contentManifestSchema.parse(JSON.parse(readFileSync(manifestFile, 'utf8')));
const ancestry = 'glass-marsh:ancestry:reedkin';
const prism = 'salt-studio:equipment:prism';
const derivative = 'salt-studio:equipment:wide-prism';
const campaign = '1c350b5b-b2dc-477a-a97a-449d25cedf41';

describe('offline Shadowdark content registry', () => {
  it('discovers both sources, keeps explicit profiles, and resolves a custom derivative separately', () => {
    const registry = createContentRegistry(fixture());
    expect(registry.discover('personal').definitions).toHaveLength(6);
    expect(registry.discover(campaign).definitions).toHaveLength(2);
    expect(() => registry.select(campaign, [ancestry])).toThrow('unavailable for new selections');
    expect(() => registry.select('fictitious', [prism])).toThrow('No source profile');
    const [original, custom] = registry.select('personal', [prism, derivative]);
    expect(original.definition).toMatchObject({ slots: 1 });
    expect(custom.definition).toMatchObject({ slots: 2, derivedFrom: prism });
    original.definition.name = 'Changed caller copy';
    expect(registry.select('personal', [prism])[0].definition.name).toBe('Pocket prism');
  });

  it('preserves selections through disabling, removal and replacement, including an unbumped edit', () => {
    const original = fixture();
    const registry = createContentRegistry(original);
    const [snapshot] = registry.select('personal', [ancestry]);
    expect(registry.status(campaign, [snapshot])[0]).toMatchObject({ availability: 'disabled', revision: 'same' });
    const missing = createContentRegistry({ ...original, packs: original.packs.slice(1) });
    expect(missing.select('personal', [prism])).toHaveLength(1);
    expect(missing.discover('personal').sources[0]).toEqual({ id: 'glass-marsh', enabled: true, missing: true });
    expect(missing.status('personal', [snapshot])[0]).toMatchObject({ snapshot, availability: 'missing' });
    const pack = original.packs[0];
    pack.version++;
    pack.definitions[0].name = 'Reedkin revised';
    expect(createContentRegistry(original).status('personal', [snapshot])[0].revision).toBe('conflict');
    pack.definitions[0].revision++;
    expect(createContentRegistry(original).status('personal', [snapshot])[0]).toMatchObject({
      snapshot, availability: 'available', revision: 'different', currentRevision: 2,
    });
    expect(snapshot.definition.name).toBe('Reedkin');
  });

  it('filters a dependent pack and its cross-pack references when its required source is disabled', () => {
    const manifest = fixture();
    const [marsh, studio] = manifest.packs;
    studio.dependencies = [{ packId: marsh.id, minimumVersion: 1 }];
    studio.definitions.push({
      id: 'salt-studio:class:echo-carver', category: 'class', revision: 1,
      name: 'Echo Carver', castingProfile: 'glass-marsh:casting-profile:echo',
    });
    expect(createContentRegistry(manifest).discover(campaign).definitions).toEqual([]);
    expect(createContentRegistry(manifest).discover('personal').definitions).toHaveLength(7);
    studio.dependencies = [];
    expect(() => createContentRegistry(manifest)).toThrow('declare a dependency');
  });

  it('rejects an invalid manifest without affecting a previously valid registry', () => {
    const original = createContentRegistry(fixture());
    const manifest = fixture();
    expect(() => createContentRegistry({ ...manifest, schemaVersion: 2 })).toThrow('schemaVersion');
    expect(() => createContentRegistry({ ...manifest, packs: [...manifest.packs, manifest.packs[0]] })).toThrow('conflicting pack versions');
    const [marsh, studio] = manifest.packs;
    const [base, custom] = studio.definitions;
    studio.definitions.push({ ...base, revision: 2 });
    expect(() => createContentRegistry(manifest)).toThrow('duplicate definition or conflicting revisions');
    studio.definitions.pop();
    studio.dependencies = [{ packId: 'absent', minimumVersion: 1 }];
    expect(() => createContentRegistry(manifest)).toThrow('requires absent version 1');
    studio.dependencies = [{ packId: marsh.id, minimumVersion: 2, optional: true }];
    expect(() => createContentRegistry(manifest)).toThrow('requires glass-marsh version 2');
    studio.dependencies = [{ packId: marsh.id, minimumVersion: 1 }];
    marsh.dependencies = [{ packId: studio.id, minimumVersion: 1 }];
    expect(() => createContentRegistry(manifest)).toThrow('Cyclic dependency');
    marsh.dependencies = [];
    base.derivedFrom = custom.id;
    expect(() => createContentRegistry(manifest)).toThrow('Cyclic dependency');
    base.derivedFrom = 'salt-studio:equipment:missing';
    expect(() => createContentRegistry(manifest)).toThrow('missing definition');
    base.derivedFrom = ancestry;
    expect(() => createContentRegistry(manifest)).toThrow('to be equipment');
    delete base.derivedFrom;
    Object.assign(base, { operations: [{ exec: 'example' }] });
    expect(() => createContentRegistry(manifest)).toThrow('operations');
    delete (base as Record<string, unknown>).operations;
    Object.assign(base, { slots: 100 });
    expect(() => createContentRegistry(manifest)).toThrow('slots');
    expect(original.select('personal', [prism])[0].definition).toMatchObject({ slots: 1 });
  });

  it('adds snapshots to native JSON without modifying recorded values, then reads it offline', () => {
    const source = JSON.parse(readFileSync(sheetFile, 'utf8'));
    const selected = runContentCommand(['select', manifestFile, 'personal', sheetFile, ancestry, prism]);
    expect(selected).toMatchObject(source);
    expect(source.character.data.contentSelections).toBeUndefined();
    const directory = mkdtempSync(join(tmpdir(), 'cozy-registry-'));
    try {
      const file = join(directory, 'selected.json');
      const noPacks = join(directory, 'empty.json');
      writeFileSync(file, JSON.stringify(selected));
      writeFileSync(noPacks, JSON.stringify({ schemaVersion: 1, packs: [], personal: [] }));
      const data = JSON.parse(readFileSync(file, 'utf8')).character.data;
      expect(shadowdarkCharacterDataSchema.parse(data)).toEqual(data);
      expect(runContentCommand(['status', noPacks, 'personal', file])).toEqual(
        data.contentSelections.map((snapshot: unknown) => ({ snapshot, availability: 'missing', revision: undefined, currentRevision: undefined })),
      );
      expect(() => runContentCommand(['select', manifestFile, 'personal', file, prism])).toThrow('Duplicate content selection');
      writeFileSync(file, ' '.repeat(2 * 1024 * 1024 + 1));
      expect(() => runContentCommand(['status', noPacks, 'personal', file])).toThrow('exceeds 2 MiB');
      expect(contentSelectionsSchema.safeParse([...data.contentSelections, { ...data.contentSelections[0], packId: 'fake' }]).success).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('reviewed player choices', () => {
  const core = 'sd-core', quick = 'sd-quickstart', custom = 'home-table';
  function pack(id: string, bonus = 1, revision = 2) {
    const definition = { id: id + ':ancestry:dwarf', category: 'ancestry', name: 'Dwarf', revision, startingHpBonus: bonus };
    return { id, version: 1, name: id, attribution: 'Synthetic test data', schemaVersion: 1,
      definitions: [definition], generation: [{ id: definition.id, randomRange: [1, 3] }] };
  }
  const sources = [quick, custom, core];
  function registry(personal = sources, packs = sources.map(id => pack(id)), extra = {}) {
    return createContentRegistry({ schemaVersion: 1, personal, packs, browserShareable: sources, campaigns: { [campaign]: [quick] }, ...extra });
  }
  it.each([{enabled:[core]}, {enabled:[quick]}, {enabled:[quick, core]}])('preserves one weighted choice with enabled sources $enabled', ({ enabled }) => {
    const rows = registry(enabled).builderPage('personal', 0).entries.filter(e => !e.choiceOf);
    expect(rows).toHaveLength(1);
    expect(rows[0].packId).toBe(enabled.includes(core) ? core : quick);
    expect(rows[0].guidance?.randomRange).toEqual([1, 3]);
  });
  it('resolves only inside the authorized profile and retains exact historical IDs', () => {
    const r = registry();
    const all = r.browserSearch('personal', '', 'ancestry');
    expect(all.definitions.map(s => s.packId).sort()).toEqual([custom, core].sort());
    expect(all.choiceLabels[core + ':ancestry:dwarf']).toContain(core);
    expect(r.browserSearch(campaign, '').definitions.map(s => s.packId)).toEqual([quick]);
    const saved = r.browserChoice('personal', quick + ':ancestry:dwarf', 2)!;
    expect(r.browserStatus('personal', [saved])[0].state).toBe('available');
    expect(r.browserChoice(campaign, core + ':ancestry:dwarf', 2)).toBeUndefined();
    expect(registry([core], [pack(quick)]).browserSearch('personal', '').definitions).toEqual([]);
  });
  it('retains conflicting mechanics, unreviewed revisions and distinct custom definitions', () => {
    for (const changed of [pack(quick, 3), pack(quick, 1, 3)]) {
      expect(registry(sources,[pack(core), changed, pack(custom)]).browserSearch('personal','').definitions).toHaveLength(3);
    }
  });
  it('accepts an explicit operator ordering and validates group membership', () => {
    const group = [quick, core].map(id => ({ id: id + ':ancestry:dwarf', revision: 2 }));
    const r = registry([core, quick], undefined, {choiceGroups:[group]});
    expect(r.browserSearch('personal','').definitions[0].packId).toBe(quick);
    expect(() => registry(sources, undefined, {choiceGroups:[group,group]})).toThrow(/distinct/);
  });
});

it('keeps magical identities out of character choices even for a browser-enabled source', () => {
  const policy = { identifiedName: 'Storm buckle', maxCharges: 2, recharge: '', consumable: false, requiresEquipped: true };
  const entry = { id: 'test:magic-item:buckle', revision: 1, appearance: 'Copper buckle', description: 'Etched copper.',
    properties: 'Rings in a storm.', policy };
  const pack = { schemaVersion: 1, id: 'test', version: 1, name: 'Workshop', attribution: 'Original fixture', definitions: [], magicItems: [entry] };
  const input = { schemaVersion: 1, personal: ['test'], browserShareable: ['test'], packs: [pack] };
  const registry = createContentRegistry(input);
  expect(registry.browserSearch('personal', 'buckle').definitions).toEqual([]);
  expect(registry.builderPage('personal', 0).entries).toEqual([]);
  expect(registry.browserChoice('personal', entry.id, 1)).toBeUndefined();
  expect(registry.gmMagicItems('unconfigured')).toEqual([]);
  expect(() => createContentRegistry({ ...input, packs: [{ ...pack, magicItems: [entry, entry] }] })).toThrow(/distinct/);
});
