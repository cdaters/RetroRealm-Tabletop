import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { AwardedMagicItem, Prisma } from '@prisma/client';
import { z } from 'zod';
import { definitionId, magicPolicySchema, wornAbilitySchema, weaponEnhancementSchema } from '../game-systems/shadowdark/contentSchema';
import { shadowdarkCharacterDataSchema } from '../validators/game-systems/shadowdark.schema';
import { ArchiveRefusedError } from '../utils/archive';
import { readTokens } from '../utils/prisma-json';
import { managedLights, type MapLightData } from '../utils/mapLights';
import type { LightClockSnapshot } from '../types/walls';
import { archivedLightSourceSchema, exportManagedLights } from './lightArchives';

const die = z.enum(['1d4','1d6','1d8','1d10','1d12']);
const provenance = z.strictObject({
  id: definitionId, revision: z.int().positive(), source: z.string().max(120),
  packVersion: z.int().positive(), attribution: z.string().max(300), sourceVersion: z.string().max(40).optional(),
  page: z.int().positive().optional(),
  wornAbility: wornAbilitySchema.optional(),
  weaponEnhancement: weaponEnhancementSchema.extend({ profile: z.strictObject({
    modes: z.enum(['melee','ranged','both']), damage: die, versatile: die.optional(),
    finesse: z.boolean().optional(), thrown: z.boolean().optional(),
  }) }).optional(),
});
export const archivedMagicItem = z.strictObject({
  itemId: z.uuid(), policy: magicPolicySchema, publicName: z.string().max(160), properties: z.string().max(4000),
  remaining: z.int().nonnegative().nullable(), identified: z.boolean(), revision: z.int().nonnegative(),
  provenance: provenance.nullable(),
}).refine(v => v.policy.maxCharges === null ? v.remaining === null : v.remaining !== null && v.remaining <= v.policy.maxCharges);
const mapIndex = z.int().nonnegative();
const actor = z.strictObject({
  id: z.uuid(), ownerSlot: z.int().positive(), name: z.string().min(1).max(200), portrait: z.uuid().nullable(),
  data: shadowdarkCharacterDataSchema,
  magic: z.array(archivedMagicItem).max(1000),
  tokens: z.array(z.strictObject({ mapIndex, tokenId: z.uuid(), controllerSlot: z.int().positive().nullable() })).max(10000),
  carried: z.array(z.strictObject({ mapIndex, itemId: z.uuid(), kind: z.enum(['lantern','torch']), source: archivedLightSourceSchema })).max(1000),
});
export const partyArchive = z.strictObject({ version: z.literal(1), actors: z.array(actor).max(1000) }).superRefine((party, ctx) => {
  const used = new Set<string>();
  const issue = () => ctx.addIssue({ code: 'custom', message: 'Invalid or repeated private party dependency.' });
  const unique = (key: string) => { if (used.has(key)) issue(); used.add(key); };
  for (const a of party.actors) {
    unique(a.id);
    const items = new Map(a.data.inventory?.map(item => [item.itemId, item]));
    for (const id of items.keys()) { if (!id) issue(); else unique(id); }
    const holders = new Set(a.tokens.map(t => t.mapIndex + '/' + t.tokenId));
    for (const t of holders) unique(t);
    if (holders.size !== a.tokens.length) issue();
    for (const m of a.magic) { unique('magic/'+m.itemId); if (items.get(m.itemId)?.quantity !== 1) issue(); }
    for (const l of a.carried) {
      unique('held/'+l.itemId); unique(l.source.light.id);
      const item = items.get(l.itemId), def = item?.equipment?.definition;
      if (!holders.has(l.mapIndex+'/'+l.source.tokenId) || item?.quantity !== 1 || def?.category !== 'equipment' ||
          def.lightKind !== l.kind || def.capability !== 'light-source' || l.source.fuel?.durationMs !== 3600000 ||
          l.source.fuel.reusable !== (l.kind === 'lantern')) issue();
    }
  }
});
export type PartyArchive = z.infer<typeof partyArchive>;
// The private sheet, dropped magic and map-light sections describe one physical
// inventory. A held light refers to its sheet item, while a floor light owns
// its item. Shared clocks may appear in both places.
export function checkArchiveItemLocations(party: PartyArchive | undefined, droppedMagic: string[],
  ground: { items: Set<string>; sources: Set<string> }) {
  const occupied = new Set(ground.items);
  function add(id: string) {
    if (occupied.has(id)) throw new ArchiveRefusedError('A physical inventory item appears in more than one place.');
    occupied.add(id);
  }
  for (const id of droppedMagic) add(id);
  for (const actor of party?.actors ?? []) {
    for (const item of actor.data.inventory ?? []) add(item.itemId!);
    if (actor.carried.some(row => ground.sources.has(row.source.light.id))) {
      throw new ArchiveRefusedError('A carried light is also present on the ground.');
    }
  }
}

type ArchiveMap = MapLightData & { id: string; tokens: Prisma.JsonValue };

export function magicSnapshot(row: AwardedMagicItem, itemId: string | undefined) {
  const { publicName, properties, identified, remaining, revision, provenance, identifiedName, armorModifier,
    armorAfterIdentification, maxCharges, recharge, consumable, requiresEquipped } = row;
  return { itemId, publicName, properties, identified, remaining, revision, provenance,
    policy: { identifiedName, ...(armorModifier !== null && { armorModifier }), armorAfterIdentification,
      maxCharges, recharge, consumable, requiresEquipped } };
}

export async function exportParty(tx: Prisma.TransactionClient, campaignId: string, maps: ArchiveMap[],
  clocks: ReadonlyMap<string, LightClockSnapshot>, now: number) {
  const sheets = await tx.character.findMany({ where: { campaignId, gameSystem: 'SHADOWDARK',
    user: { campaignMemberships: { some: { campaignId } } } }, orderBy: { id: 'asc' },
    take: 1001, include: { awardedMagicItems: true, gearLights: true } });
  const slots = new Map<string, number>();
  function slot(id: string) { if (!slots.has(id)) slots.set(id, slots.size + 1); return slots.get(id)!; }
  const actors = sheets.map(sheet => {
    const parsed = shadowdarkCharacterDataSchema.safeParse(sheet.data);
    if (!parsed.success || !isDeepStrictEqual(parsed.data, sheet.data))
      throw new ArchiveRefusedError('A party sheet contains unsupported fields. Review '+sheet.name+' before exporting private sheets.');
    const data = parsed.data;
    const ids = new Map<string, string>();
    for (const item of data.inventory ?? []) {
      const id = randomUUID();
      if (item.itemId) ids.set(item.itemId, id);
      item.itemId = id;
    }
    // The account's identity is always chosen afresh at the destination.
    delete data.playerName;
    const tokens = maps.flatMap((m, mapIndex) => readTokens(m.tokens).filter(t => t.characterId === sheet.id)
      .map(t => ({ mapIndex, tokenId: t.id, controllerSlot: t.controlledBy ? slot(t.controlledBy) : null })));
    const carried = sheet.gearLights.map(row => {
      const mapIndex = maps.findIndex(m => m.id === row.mapId);
      const map = maps[mapIndex];
      const light = map && managedLights(map.lights).find(l => l.id === row.sourceId && l.management.inventoryItem);
      if (!light) throw new ArchiveRefusedError('A carried light has lost its map source.');
      const file = exportManagedLights({ ...map, lights: [{ ...light, management: { ...light.management, inventoryItem: undefined } }] }, clocks, true, now);
      return { mapIndex, itemId: ids.get(row.itemId), kind: row.kind, source: file?.sources[0] ?? file?.roundSources?.[0] };
    });
    const magic = sheet.awardedMagicItems.map(row => {
      if (row.campaignId !== campaignId) throw new ArchiveRefusedError('A magical item belongs to a different campaign.');
      return magicSnapshot(row, ids.get(row.itemId));
    });
    return { id: randomUUID(), ownerSlot: slot(sheet.userId), name: sheet.name, data, magic, tokens, carried, portrait: null };
  });
  const result = partyArchive.safeParse({ version: 1, actors });
  if (!result.success) throw new ArchiveRefusedError('The party has an invalid inventory, token or carried light relationship.');
  return { party: result.data, actorIds: new Map(sheets.map((s,i)=>[s.id,result.data.actors[i].id])), portraits: sheets.map(s => s.tokenImageUrl) };
}

// One name per physical identity across this ZIP. Tokens belong to a particular
// map. Fuel clocks can span maps, including one lamp on the floor and one held.
export function privateArchiveIdentities() {
  const aliases = new Map<string,string>();
  function alias(key:string) {
    const id=aliases.get(key) ?? randomUUID();
    aliases.set(key,id);
    return id;
  }
  const token=(index:number,id:string)=>alias('token/'+index+'/'+id);
  function light(index:number, source:{ light:{ id:string }; tokenId:string|null; fuel?:{ clock?:{ id:string } } }) {
    source.light.id=alias('source/'+source.light.id);
    if(source.tokenId) source.tokenId=token(index,source.tokenId);
    const clock=source.fuel?.clock;
    if(clock) clock.id=alias('clock/'+clock.id);
  }
  return {token,light,groundItem:(id:string)=>alias('ground/'+id)};
}
