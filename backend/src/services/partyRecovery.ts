import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { ArchiveRefusedError } from '../utils/archive';
import { extractAssetId } from '../utils/asset-urls';
import { readTokens, toJson } from '../utils/prisma-json';
import { readLights } from '../utils/mapLights';
import { MAX_LIGHT_SOURCES } from '../validators/walls';
import { addToMemberCharacters, holdCharacter } from '../utils/memberCharacters';
import { holdOwnerCreates } from '../utils/ownerLimit';
import type { ManagedLight } from '../types/walls';
import type { PartyArchive } from './partyArchive';
import { importManagedLights, type ImportedLightClocks } from './lightArchives';

type Actor = PartyArchive['actors'][number];
export type PartyMap = { id: string; width: number; height: number; gridSize: number; tokenIds: Map<string,string> };
type Pending = Pick<Actor, 'data'|'magic'> & {
  portrait: string | null;
  tokens: { mapId: string; tokenId: string; controllerSlot: number | null }[];
  lights: { mapId: string; itemId: string; kind: string; light: ManagedLight }[];
};
export async function stageParty(tx: Prisma.TransactionClient, party: PartyArchive, campaignId: string,
  maps: Map<number, PartyMap>, clocks: ImportedLightClocks, rounds: boolean, portraitUrl: (id: string) => string | null) {
  const actors = new Map(party.actors.map(a => [a.id, randomUUID()]));
  for (const actor of party.actors) {
    const ids = new Map(actor.data.inventory?.map(i => [i.itemId!, randomUUID()]));
    const tokens = actor.tokens.map(t => {
      const map = maps.get(t.mapIndex), tokenId = map?.tokenIds.get(t.tokenId);
      if (!map || !tokenId) throw new ArchiveRefusedError('A party token is missing. Import the campaign with its tokens.');
      return { mapId: map.id, tokenId, controllerSlot: t.controllerSlot };
    });
    const lights = actor.carried.map(l => {
      const map = maps.get(l.mapIndex)!;
      const file = l.source.fuel?.durationRounds ? { version: 1, sources: [], roundSources: [l.source] } : { version: 1, sources: [l.source] };
      const [light] = importManagedLights(file, map, map.tokenIds, clocks, 1, () => {
        throw new ArchiveRefusedError('A carried light has an invalid holder or fuel budget.');
      }, rounds);
      light.management.inventoryItem = true;
      return { mapId: map.id, itemId: ids.get(l.itemId)!, kind: l.kind, light };
    });
    const pending: Pending = { portrait: actor.portrait && portraitUrl(actor.portrait), tokens, lights,
      data: { ...actor.data, ...(actor.data.inventory && { inventory: actor.data.inventory.map(i => ({ ...i, itemId: ids.get(i.itemId!)! })) }) },
      magic: actor.magic.map(m => ({ ...m, itemId: ids.get(m.itemId)! })) };
    await tx.partyRecovery.create({ data: { id: actors.get(actor.id)!, campaignId, name: actor.name, ownerSlot: actor.ownerSlot, pending: toJson(pending) } });
  }
  return actors;
}

const controllerChoices = z.array(z.strictObject({ slot: z.int().positive(), playerId: z.uuid().nullable() })).max(1000)
  .refine(rows => new Set(rows.map(r => r.slot)).size === rows.length);
export const partyDecision = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create'), ownerId: z.uuid(), controllers: controllerChoices }),
  z.strictObject({ action: z.literal('link'), characterId: z.uuid(), controllers: controllerChoices }),
  z.strictObject({ action: z.literal('exclude') }),
]);
type Decision = z.infer<typeof partyDecision>;
export class RecoveryConflict extends Error {}
export function reviewPartyRow(row: { id: string; name: string; ownerSlot: number; pending: Prisma.JsonValue }) {
  const p = row.pending as unknown as Pending;
  return { id: row.id, name: row.name, ownerSlot: row.ownerSlot, tokens: p.tokens.length, items: p.data.inventory?.length ?? 0,
    magic: p.magic.length, lights: p.lights.length, controllerSlots: [...new Set(p.tokens.flatMap(t => t.controllerSlot ? [t.controllerSlot] : []))] };
}

export async function resolveParty(tx: Prisma.TransactionClient, campaignId: string, gm: string, id: string, decision: Decision, limit: number) {
  await tx.$queryRaw`SELECT id FROM "PartyRecovery" WHERE "campaignId"=${campaignId} AND id=${id} FOR UPDATE`;
  const row = await tx.partyRecovery.findFirst({ where: { id, campaignId } });
  if (!row) throw new RecoveryConflict('This party entry is unavailable.');
  // Lock through commit, including against changes to controller and owner eligibility.
  const seats = await tx.$queryRaw<{ userId: string; role: string }[]>`SELECT "userId",role FROM "CampaignMembership"
    WHERE "campaignId"=${campaignId} ORDER BY "userId" FOR UPDATE`;
  const roles = new Map(seats.map(s => [s.userId, s.role]));
  if (roles.get(gm) !== 'GM') throw new RecoveryConflict('The campaign GM changed.');
  if (decision.action !== 'exclude') decision.controllers.sort((a,b) => a.slot-b.slot);
  if (row.decision) {
    if (JSON.stringify(partyDecision.parse(row.decision)) !== JSON.stringify(decision)) throw new RecoveryConflict('This entry already has a different decision.');
    return false;
  }
  const p = row.pending as unknown as Pending;
  if (decision.action !== 'exclude') {
    const slots = reviewPartyRow(row).controllerSlots;
    if (slots.length !== decision.controllers.length || decision.controllers.some(c => !slots.includes(c.slot) || (c.playerId && roles.get(c.playerId) !== 'PLAYER')))
      throw new RecoveryConflict('Review each controller and choose a current player or no controller.');
    const controllers = new Map(decision.controllers.map(c => [c.slot, c.playerId]));
    const characterId = decision.action === 'create' ? id : decision.characterId;
    if (decision.action === 'create') {
      if (!['GM','PLAYER'].includes(roles.get(decision.ownerId) ?? '')) throw new RecoveryConflict('Choose a current GM or player to own this sheet.');
      await holdOwnerCreates(tx,'characters',decision.ownerId);
      if (await tx.character.count({ where: { userId: decision.ownerId } }) >= limit) throw new RecoveryConflict('The owner has reached the character limit.');
      await tx.character.create({ data: { id, campaignId, name: row.name, userId: decision.ownerId, gameSystem: 'SHADOWDARK',
        data: toJson(p.data), tokenImageUrl: p.portrait } });
      const portraitId = extractAssetId(p.portrait);
      if (portraitId) await tx.asset.updateMany({ where: { id: portraitId, scope: 'USER', campaignId: null },
        data: { scope: 'CAMPAIGN', campaignId } });
      await addToMemberCharacters(tx, decision.ownerId, campaignId, id);
      if (p.magic.length) await tx.awardedMagicItem.createMany({ data: p.magic.map(({ policy, provenance, ...item }) => ({
        ...item, ...policy, characterId: id, campaignId, ...(provenance && { provenance: toJson(provenance) }),
      })) });
    } else {
      if (p.lights.length) throw new RecoveryConflict('Create a separate sheet to restore its deployed equipment.');
      await holdCharacter(tx, characterId);
      const sheet = await tx.character.findFirst({ where: { id: characterId, campaignId, gameSystem: 'SHADOWDARK' }, select: { userId: true } });
      if (!sheet || !['GM','PLAYER'].includes(roles.get(sheet.userId) ?? '')) throw new RecoveryConflict('Choose a sheet belonging to a current participant.');
    }
    for (const mapId of new Set(p.tokens.map(t => t.mapId))) {
      const map = await tx.map.findFirst({ where: { id: mapId, campaignId }, select: { tokens: true, lights: true } });
      if (!map) throw new RecoveryConflict('A destination map was removed.');
      const tokens = readTokens(map.tokens), lights = readLights(map.lights);
      for (const binding of p.tokens.filter(t => t.mapId === mapId)) {
        const token = tokens.find(t => t.id === binding.tokenId);
        if (!token || token.type !== 'player' || token.controlledBy || token.characterId) throw new RecoveryConflict('A destination token was removed, edited or paired. Review its link first.');
        token.characterId = characterId;
        token.controlledBy = binding.controllerSlot ? controllers.get(binding.controllerSlot) ?? null : null;
      }
      for (const binding of p.lights.filter(l => l.mapId === mapId)) {
        if (lights.length >= MAX_LIGHT_SOURCES) throw new RecoveryConflict('The destination map has reached its light limit.');
        const clockId = binding.light.management.fuel?.clockId;
        if (clockId && !await tx.lightClock.count({ where: { id: clockId, campaignId } })) throw new RecoveryConflict('The saved fuel clock is unavailable.');
        lights.push(binding.light);
        await tx.gearLightItem.create({ data: { mapId, characterId, sourceId: binding.light.id, itemId: binding.itemId, kind: binding.kind,
          item: toJson(p.data.inventory!.find(i => i.itemId === binding.itemId)!) } });
      }
      await tx.map.update({ where: { id: mapId }, data: { tokens: toJson(tokens), lights: toJson(lights) } });
    }
  }
  await tx.partyRecovery.update({ where: { id }, data: { pending: Prisma.DbNull, decision: toJson(decision) } });
  return true;
}
