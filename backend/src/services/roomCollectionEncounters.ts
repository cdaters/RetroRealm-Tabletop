import type { GameSystem, Prisma } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { CreateCreatureSchema } from '../validators/creatures';
import { CreateTokenTemplateSchema } from '../validators/tokenTemplates';
import { extractAssetId, normalizeAssetUrl } from '../utils/asset-urls';
import { jsonOrNull, toJson } from '../utils/prisma-json';
import { recipe } from './encounterFormation';
import type { reviewCollectionChanges, ResourceReview } from './roomCollectionChanges';
import { CollectionError } from './roomCollectionDocuments';

const id = z.uuid();
const group = recipe.extend({ id });
const creature = CreateCreatureSchema.omit({ imageUrl: true }).extend({ id, artworkId: id.optional() }).strict();
const template = CreateTokenTemplateSchema.omit({ imageUrl: true }).extend({ id, type: z.literal('npc'), artworkId: id.optional() }).strict();
export const encounterPackage = z.strictObject({
  groups: z.array(group).min(1).max(40),
  creatures: z.array(creature).max(100),
  templates: z.array(template).max(100),
});
type Package = z.infer<typeof encounterPackage>;
type Tx = Prisma.TransactionClient;
type Kind = 'encounter' | 'creature' | 'template';
type Local = (kind: Kind | 'artwork', id: string) => string;

function selectSources<T extends { id: string }>(rows: T[], ids: Set<string>) {
  const selected = rows.filter(row => ids.has(row.id));
  if (new Set(selected.map(row => row.id)).size !== ids.size || selected.length !== ids.size)
    throw new CollectionError('A selected encounter or creature dependency is missing or duplicated.');
  return selected;
}

export function encounterDependencies(body: Package | undefined, required: Set<string>) {
  const groups = selectSources(body?.groups ?? [], required);
  const members = groups.flatMap(g => g.members);
  return {
    groups,
    creatures: selectSources(body?.creatures ?? [], new Set(members.filter(m => m.kind === 'creature').map(m => m.sourceId))),
    templates: selectSources(body?.templates ?? [], new Set(members.filter(m => m.kind === 'template').map(m => m.sourceId))),
  };
}

export async function exportEncounters(tx: Tx, campaignId: string, required: Set<string>) {
  if (!required.size) return;
  const rows = await tx.encounterGroup.findMany({ where: { campaignId, id: { in: [...required] } }, orderBy: { id: 'asc' } });
  const groups = rows.map(row => group.parse({ id: row.id, name: row.name, description: row.description, members: row.members }));
  const members = groups.flatMap(g => g.members);
  const ids = (kind: 'creature' | 'template') => members.filter(m => m.kind === kind).map(m => m.sourceId);
  const [creatures, templates] = await Promise.all([
    tx.creatureTemplate.findMany({ where: { campaignId, source: 'custom', id: { in: ids('creature') } }, orderBy: { id: 'asc' } }),
    tx.tokenTemplate.findMany({ where: { campaignId, type: 'npc', id: { in: ids('template') } }, orderBy: { id: 'asc' } }),
  ]);
  const withArtwork = <T extends {imageUrl: string | null}>(row: T) => {
    if (!row.imageUrl) return row;
    const artworkId = extractAssetId(row.imageUrl);
    if (!artworkId) throw new CollectionError('Choose a token picture from this server’s library before packaging this encounter.');
    return {...row, artworkId};
  };
  return encounterDependencies({
    groups, creatures: creatures.map(row => creature.strip().parse(withArtwork(row))),
    templates: templates.map(row => template.strip().parse(withArtwork(row))),
  }, required);
}

export async function reviewEncounters(tx: Tx, campaignId: string, gameSystem: GameSystem | null, userId: string,
  incoming: ReturnType<typeof encounterDependencies>, local: Local, comparisons: ReturnType<typeof reviewCollectionChanges>) {
  if (!incoming.groups.length) return { resources: [], updated: 0, save: async () => 0 };
  const resources: ResourceReview[] = [];
  const groupEdits: { id: string; revision: number; name: string; description: string }[] = [];
  const newCreatures: Prisma.CreatureTemplateCreateManyInput[] = [];
  const newTemplates: Prisma.TokenTemplateCreateManyInput[] = [];
  const newGroups: Prisma.EncounterGroupCreateManyInput[] = [];
  const ids = (kind: Kind, rows: {id: string}[]) => rows.map(row => local(kind, row.id));
  const [creatures, templates, groups] = await Promise.all([
    tx.creatureTemplate.findMany({ where: { id: { in: ids('creature', incoming.creatures) } } }),
    tx.tokenTemplate.findMany({ where: { id: { in: ids('template', incoming.templates) } } }),
    tx.encounterGroup.findMany({ where: { id: { in: ids('encounter', incoming.groups) } } }),
  ]);
  const review = (kind: string, title: string, exists: boolean, matches: boolean) =>
    resources.push({kind, title, status: exists ? matches ? 'installed' : 'conflict' : 'new', dependency: true});
  for (const entry of incoming.creatures) {
    if (entry.gameSystem && entry.gameSystem !== gameSystem) throw new CollectionError('A creature belongs to a different game system.');
    const id = local('creature', entry.id);
    const {artworkId,...definition} = entry;
    const expected = {...definition, id};
    const imageUrl = artworkId ? normalizeAssetUrl(local('artwork',artworkId),'tokens') : null;
    const stored = creatures.find(row => row.id === id);
    review('Creature', entry.name, !!stored, !!stored && stored.campaignId === campaignId && stored.source === 'custom' &&
      normalizeAssetUrl(stored.imageUrl,'tokens') === imageUrl && isDeepStrictEqual(creature.strip().parse(stored), expected));
    if (!stored) newCreatures.push({...expected, imageUrl, size: toJson(entry.size ?? {width:1,height:1}), statBlock: toJson(entry.statBlock),
      createdById: userId, campaignId, source: 'custom'});
  }
  for (const entry of incoming.templates) {
    const id = local('template', entry.id);
    const {artworkId,...definition} = entry;
    const expected = {...definition, id};
    const imageUrl = artworkId ? normalizeAssetUrl(local('artwork',artworkId),'tokens') : null;
    const stored = templates.find(row => row.id === id);
    review('NPC template', entry.name, !!stored, !!stored && stored.campaignId === campaignId && stored.type === 'npc' &&
      normalizeAssetUrl(stored.imageUrl,'tokens') === imageUrl && isDeepStrictEqual(template.strip().parse(stored), expected));
    if (!stored) newTemplates.push({...expected, imageUrl, campaignId, createdById: userId, size: toJson(entry.size),
      hp: jsonOrNull(entry.hp), statBlock: jsonOrNull(entry.statBlock)});
  }
  for (const entry of incoming.groups) {
    const id = local('encounter', entry.id);
    const members = entry.members.map(m => ({...m, sourceId: local(m.kind, m.sourceId)}));
    const stored = groups.find(row => row.id === id);
    const sameFormation = stored?.campaignId === campaignId && isDeepStrictEqual(stored.members, members);
    const matches = sameFormation && stored.name === entry.name && stored.description === entry.description;
    const resource: ResourceReview = { kind:'Encounter', title:entry.name, status:stored ? matches ? 'installed' : 'conflict' : 'new', dependency:true };
    resources.push(resource);
    if (stored && sameFormation && !matches) {
      const fields = { name:entry.name, description:entry.description };
      if (comparisons.compare(resource, id, stored.revision, { name:stored.name, description:stored.description }, fields) === 'incoming')
        groupEdits.push({ id, revision:stored.revision, ...fields });
    }
    if (!stored) newGroups.push({ id, campaignId, name: entry.name, description: entry.description, members: toJson(members) });
  }
  return { resources, updated:groupEdits.length, async save() {
    for (const { id, revision, ...fields } of groupEdits) {
      const edit = await tx.encounterGroup.updateMany({ where:{ id, campaignId, revision }, data:{ ...fields, revision:{ increment:1 } } });
      if (edit.count !== 1) throw new CollectionError('The encounter changed. Review the group again.', 409);
    }
    if (newCreatures.length) await tx.creatureTemplate.createMany({data:newCreatures});
    if (newTemplates.length) await tx.tokenTemplate.createMany({data:newTemplates});
    if (newGroups.length) await tx.encounterGroup.createMany({data:newGroups});
    return newCreatures.length + newTemplates.length + newGroups.length;
  } };
}
