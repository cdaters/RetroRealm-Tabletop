import { approvedLighting, playerAmbient, sceneVisibility } from './sceneVisibility';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Prisma, Map as MapRow } from '@prisma/client';
import { readLibrary } from '../game-systems/shadowdark/contentLibrary';
import { inventorySlots } from '../utils/rules/shadowdark';
import { shadowdarkCharacterDataSchema, type ShadowdarkCharacterData } from '../validators/game-systems/shadowdark.schema';
import { readTokens, toJson } from '../utils/prisma-json';
import { withMapsLocked } from '../utils/mapTokens';
import { managedLights, readLights } from '../utils/mapLights';
import { tokenCentre } from '../utils/tokenCentre';
import { filterTokensByRole, lightsForPlayerSight, playerSightOnLitMap, seesCurrentPlane, tokensSentTo } from '../utils/spirit-layer';
import { WallSegmentSchema } from '../validators/walls';
import { loadLightClocks } from './lightClocks';
import { applyManagedLight, LightCommandRefused } from './managedLights';
import type { GearLightCommand } from '../validators/gearLights';
import type { ManagedLightCommand } from '../validators/managedLights';
import { FogTooLargeError, loadFogState, type Token } from '../websocket/shared';
import type { FogState } from '../types/walls';

type Tx = Prisma.TransactionClient;
type Item = NonNullable<ShadowdarkCharacterData['inventory']>[number];
type Registry = Awaited<ReturnType<typeof readLibrary>>['registry'];
function requireGear(value: unknown, message: string, status = 409): asserts value {
  if (!value) throw new LightCommandRefused(message, status);
}
function verifiedDefinition(registry: Registry, campaignId: string, item?: Item) {
  const saved = item?.equipment?.definition;
  if (!item?.itemId || !saved || (item.quantity ?? 1) <= 0) return undefined;
  const definition = registry.browserChoice(campaignId, saved.id, saved.revision)?.definition;
  return definition?.category === 'equipment' && isDeepStrictEqual(definition, saved) ? definition : undefined;
}

async function characterInventory(tx: Tx, campaignId: string, token: Token) {
  const characterId = token.characterId;
  requireGear(characterId, 'Link a character to this token.', 403);
  // Lock the actual sheet and its owner's membership. An owner leaving or a
  // competing full-sheet save must serialize with moving physical equipment.
  const [character] = await tx.$queryRaw<{ id: string; data: Prisma.JsonValue; updatedAt: Date }[]>`
    SELECT ch.id, ch.data, ch."updatedAt" FROM "Character" ch
    JOIN "CampaignMembership" m ON m."userId"=ch."userId" AND m."campaignId"=ch."campaignId"
    WHERE ch.id=${characterId} AND ch."campaignId"=${campaignId} AND ch."gameSystem"='SHADOWDARK'
    FOR UPDATE OF ch FOR SHARE OF m`;
  requireGear(character, 'The character is unavailable in this campaign.', 403);
  const sheet = shadowdarkCharacterDataSchema.safeParse(character.data);
  requireGear(sheet.success, 'Review the character sheet before using equipment.');
  const rows = sheet.data.inventory ?? [];
  const bindings = await tx.gearLightItem.findMany({ where: { characterId } });
  const magic = await tx.awardedMagicItem.findMany({ where: { characterId }, select: { itemId: true } });
  const bound = new Set([...bindings, ...magic].map(binding => binding.itemId));
  const save = () => tx.character.update({ where: { id: characterId }, data: {
    data: toJson({ ...(character.data as Record<string, unknown>), inventory: rows }),
    updatedAt: new Date(Math.max(Date.now(), character.updatedAt.getTime() + 1)),
  } });
  return { character, characterId, rows, bound, save };
}

async function context(tx: Tx, campaignId: string, mapId: string, actorId: string, tokenId: string) {
  const [campaign] = await tx.$queryRaw<{ role: string; spiritLayerEnabled: boolean; independentGearLights: boolean }[]>`
    SELECT m.role,c."independentGearLights",c."spiritLayerEnabled" FROM "Campaign" c JOIN "CampaignMembership" m ON m."campaignId"=c.id
    WHERE c.id=${campaignId} AND c."currentMapId"=${mapId} AND m."userId"=${actorId}
    AND c."gameSystem"='SHADOWDARK' AND (m.role = 'GM' OR c.status = 'ACTIVE') AND m.role IN ('GM','PLAYER') FOR SHARE OF c,m`;
  requireGear(campaign, 'This equipment is unavailable here.', 403);
  const map = await tx.map.findFirst({ where: { id: mapId, campaignId }, include: { illuminationPlan: approvedLighting } });
  requireGear(map, 'Map is unavailable.', 404);
  const allTokens = readTokens(map.tokens);
  const clocks = await loadLightClocks([map], tx);
  const plane = seesCurrentPlane(campaign.role, campaign.spiritLayerEnabled, allTokens, actorId);
  const scene = map.protectedArtwork && campaign.role === 'PLAYER' ? sceneVisibility(map, plane, playerAmbient(map), clocks, actorId) : null;
  const visibleIds = new Set((scene?.shown ?? tokensSentTo(map, campaign.role, plane, actorId, clocks)).map(t => t.id));
  const tokens = allTokens.filter(t => visibleIds.has(t.id));
  const token = tokens.find(t => t.id === tokenId);
  const gm = campaign.role === 'GM';
  requireGear(token && (gm || (token.visible && !token.obscured && token.controlledBy === actorId)), 'Control the visible linked token to use its equipment.', 403);
  // Compute fog and sight only when a reachable ground item needs disclosure.
  // A GET marker and a pickup command must agree even after the GM hides it.
  let fog: FogState | undefined;
  let sight: ReturnType<typeof playerSightOnLitMap> | undefined;
  const groundInReach = (point: { x: number; y: number }, layer: string) => {
    if (!reachable(map, token, point, layer, gm)) return false;
    if (gm) return true;
    if (scene) return scene.seesPoint(point.x, point.y);
    if (map.fogEnabled) {
      try { fog ??= loadFogState(map, map.fogData as unknown as FogState | null); }
      catch (error) {
        if (error instanceof FogTooLargeError) return false;
        throw error;
      }
      const col = Math.floor(point.x / fog.cellPx), row = Math.floor(point.y / fog.cellPx);
      if (col < 0 || row < 0 || col >= fog.fogCols || row >= fog.fogRows || !fog.revealed[row * fog.fogCols + col]) return false;
    }
    if (!map.lightingEnabled) return true;
    sight ??= playerSightOnLitMap(filterTokensByRole(map.tokens, campaign.role, plane, actorId), actorId,
      map.wallSegments, map.width, map.height, map.gridSize, lightsForPlayerSight(map, clocks, plane), map.globalIllumination);
    return sight.seesPoint(point.x, point.y);
  };
  return { map, token, tokens, gm, clocks, groundInReach, independent: campaign.independentGearLights, bag: await characterInventory(tx, campaignId, token) };
}

function reachable(map: MapRow, token: Token, point: { x: number; y: number }, plane: string, gm: boolean) {
  if (gm) return true;
  const at = tokenCentre(token, map.gridSize, map.height);
  const distance = Math.max(Math.abs(at.x - point.x), Math.abs(at.y - point.y)) / map.gridSize * map.feetPerSquare;
  if (plane !== token.layer || distance > 5) return false;
  if (distance === 0) return true;
  // Conservative reach: if a solid segment overlaps the handoff's bounding
  // box, leave the decision to the GM. Remote walls and open doors are clear.
  if (!Array.isArray(map.wallSegments)) return false;
  return map.wallSegments.every(raw => {
    const wall = WallSegmentSchema.safeParse(raw);
    if (!wall.success) return false;
    const { x1, x2, y1, y2, type } = wall.data;
    return type === 'door-open' || Math.max(x1, x2) < Math.min(at.x, point.x) ||
      Math.min(x1, x2) > Math.max(at.x, point.x) || Math.max(y1, y2) < Math.min(at.y, point.y) ||
      Math.min(y1, y2) > Math.max(at.y, point.y);
  });
}

function takeOne(rows: Item[], row: Item) {
  const quantity = row.quantity ?? 1;
  requireGear(quantity > 0, 'This supply is exhausted.');
  if (quantity === 1) {
    rows.splice(rows.indexOf(row), 1);
    return { ...row, quantity: 1, itemId: row.itemId! };
  }
  requireGear(row.slots === undefined || row.slots === 0 || row.slots === quantity, 'Split this custom slot override in Inventory before using a unit.');
  const unitSlots = row.slots === undefined ? undefined : Number(row.slots > 0);
  row.quantity = quantity - 1;
  if (row.slots !== undefined) row.slots -= unitSlots ?? 0;
  return { ...row, itemId: randomUUID(), quantity: 1, slots: unitSlots };
}

export async function gearLightAction(campaignId: string, mapId: string, actorId: string, command: GearLightCommand, now = Date.now) {
  return withMapsLocked([`!lighting:${campaignId}`, mapId], async tx => {
    const { map, token, tokens, gm, independent, bag, groundInReach } = await context(tx, campaignId, mapId, actorId, command.tokenId);
    const receipt = await tx.gearLightReceipt.findUnique({ where: { campaignId_commandId: { campaignId, commandId: command.commandId } } });
    if (receipt) {
      requireGear(receipt.actorId === actorId && isDeepStrictEqual(receipt.command, { ...command, mapId }), 'Request ID already used.');
      return { lightId: receipt.sourceId, changedClocks: [] as string[], characterIds: [] as string[] };
    }
    requireGear(bag.character.updatedAt.toISOString() === command.characterVersion, 'Equipment changed. Refresh the inventory.');
    if ('mode' in command) requireGear(command.mode === 'shared' || independent || gm, 'Independent clocks require GM approval.', 403);
    const changedClocks: string[] = [];
    const characterIds = [bag.characterId];
    const run = async (action: ManagedLightCommand) => {
      const result = await applyManagedLight(tx, campaignId, mapId, action, now, true);
      changedClocks.push(...result.changedClocks);
    };
    const consumeOil = async (id?: string) => {
      const oil = bag.rows.find(row => row.itemId === id);
      const def = verifiedDefinition((await readLibrary(tx)).registry, campaignId, oil);
      requireGear(oil && def?.capability === 'fuel' && def.fuelType === 'oil' && !bag.bound.has(id!), 'Choose an available approved oil flask.');
      takeOne(bag.rows, oil);
    };
    let sourceId: string;
    if (command.action === 'light') {
      const row = bag.rows.find(r => r.itemId === command.itemId);
      const def = verifiedDefinition((await readLibrary(tx)).registry, campaignId, row);
      requireGear(row && def?.capability === 'light-source' && !bag.bound.has(command.itemId), 'Choose an unused approved light source.');
      const kind = def.lightKind;
      requireGear(kind === 'torch' || kind === 'lantern', 'This kind of light has no equipment action.');
      if (kind === 'lantern') await consumeOil(command.oilItemId);
      else requireGear(!command.oilItemId, 'A torch does not use an oil flask.');
      const item = takeOne(bag.rows, row);
      requireGear(bag.rows.length < 500, 'Split or clear an inventory row first.');
      bag.rows.push(item);
      sourceId = randomUUID();
      const radius = (kind === 'torch' ? 30 : 60) / map.feetPerSquare;
      requireGear(radius >= 0.5 && radius <= 100, 'The light radius is outside the supported grid scale.');
      await run({ action: 'create', light: { id: sourceId, ...tokenCentre(token, map.gridSize, map.height), brightRadius: radius, dimRadius: radius, color: '#ffcc66', enabled: false },
        name: def.name, tokenId: token.id, fuel: { durationMs: 3600000, reusable: kind === 'lantern' } });
      await run({ action: 'ignite', lightId: sourceId, revision: 0, mode: command.mode });
      const fresh = await tx.map.findUniqueOrThrow({ where: { id: mapId }, select: { lights: true } });
      const lights = readLights(fresh.lights);
      const light = managedLights(lights).find(l => l.id === sourceId)!;
      light.management.inventoryItem = true;
      await tx.map.update({ where: { id: mapId }, data: { lights: toJson(lights) } });
      await tx.gearLightItem.create({ data: { sourceId, mapId, itemId: item.itemId, item: toJson(item), characterId: bag.characterId, kind } });
    } else {
      sourceId = command.sourceId;
      const binding = await tx.gearLightItem.findFirst({ where: { mapId, sourceId } });
      const light = managedLights(map.lights).find(l => l.id === sourceId);
      requireGear(binding && light?.management.inventoryItem, 'This equipment light is unavailable.');
      const target = { lightId: sourceId, revision: command.revision, clockRevision: command.clockRevision };
      const item = binding.item as unknown as Item;
      const owned = binding.characterId === bag.characterId && light.management.tokenId === token.id;
      if (command.action === 'pickup') {
        requireGear(!binding.characterId && (gm || !light.management.tokenId) && groundInReach(light, light.management.plane), 'The item is beyond reach or requires a GM ruling.');
        requireGear(bag.rows.length < 500 && !bag.rows.some(r => r.itemId === binding.itemId), 'The inventory cannot accept this item.');
        await run({ action: 'attach', ...target, tokenId: token.id });
        bag.rows.push(item);
        await tx.gearLightItem.update({ where: { sourceId }, data: { characterId: bag.characterId } });
      } else {
        requireGear(owned, 'This token does not hold the light.', 403);
        const index = bag.rows.findIndex(row => row.itemId === binding.itemId);
        requireGear(index >= 0, 'The carried equipment record is missing.');
        switch (command.action) {
          case 'drop':
          case 'transfer': {
            let recipient: string | null = null;
            if (command.action === 'transfer') {
              const other = tokens.find(t => t.id === command.targetTokenId);
              requireGear(other && other.id !== token.id && other.characterId !== token.characterId && (gm || other.visible && !other.obscured) &&
                reachable(map, token, tokenCentre(other, map.gridSize, map.height), other.layer, gm), 'Choose a nearby visible recipient or ask the GM.');
              const dest = await characterInventory(tx, campaignId, other);
              requireGear(dest.rows.length < 500 && !dest.rows.some(r => r.itemId === binding.itemId), 'Recipient cannot accept this item.');
              dest.rows.push(item); await dest.save(); recipient = dest.characterId; characterIds.push(recipient);
              await run({ action: 'attach', ...target, tokenId: other.id });
            } else await run({ action: 'drop', ...target });
            bag.rows.splice(index, 1);
            await tx.gearLightItem.update({ where: { sourceId }, data: { characterId: recipient } });
            break;
          }
          case 'douse':
          case 'discard': {
            if (command.action === 'douse') await run({ action: 'douse', ...target });
            if (binding.kind === 'torch') {
              if (command.action === 'discard') {
                const clock = (await loadLightClocks([map], tx, now())).get(light.management.fuel?.clockId ?? '');
                requireGear((!clock && (light.management.fuel?.remainingRounds ?? light.management.fuel?.remainingMs ?? 0) === 0) || (clock && (clock.deadline === null ? (clock.remainingRounds ?? clock.remainingMs) <= 0 : clock.deadline <= now())), 'Douse the burning torch before discarding it.');
              }
              await run({ action: 'remove', lightId: sourceId, revision: command.revision + Number(command.action === 'douse') });
              bag.rows.splice(index, 1);
              await tx.gearLightItem.delete({ where: { sourceId } });
            } else requireGear(command.action === 'douse', 'The lantern is reusable.');
            break;
          }
          case 'cover': case 'uncover':
            requireGear(binding.kind === 'lantern', 'Only lanterns have a cover.');
            await run({ action: 'emit', ...target, enabled: command.action === 'uncover' }); break;
          case 'stow':
            requireGear(binding.kind === 'lantern', 'Only a reusable lantern can be emptied and stowed.');
            await run({ action: 'remove', ...target });
            await tx.gearLightItem.delete({ where: { sourceId } });
            break;
          case 'refuel':
            requireGear(binding.kind === 'lantern', 'Only lanterns accept oil.');
            await consumeOil(command.oilItemId); await run({ action: 'refuel', ...target }); break;
          case 'relight': await run({ action: 'ignite', ...target, mode: command.mode }); break;
        }
      }
    }
    await bag.save();
    await tx.gearLightReceipt.create({ data: { campaignId, actorId, commandId: command.commandId, command: toJson({ ...command, mapId }), sourceId } });
    return { lightId: sourceId, changedClocks, characterIds };
  });
}

/** A departing player keeps their personal sheet. Drop deployed units at the
 * holder's feet so neither the inventory nor the map gains a duplicate. The
 * caller's serializable transaction also removes the campaign membership. */
export async function dropDepartingEquipment(tx: Tx, campaignId: string, userId: string) {
  const deployed = await tx.gearLightItem.findMany({
    where: { character: { campaignId, userId } }, orderBy: { mapId: 'asc' },
  });
  if (!deployed.length) return;
  const campaignLock = `!lighting:${campaignId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${campaignLock}))`;
  for (const mapId of new Set(deployed.map(row => row.mapId))) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
  }
  for (const row of deployed) {
    const map = await tx.map.findUniqueOrThrow({ where: { id: row.mapId } });
    const light = managedLights(map.lights).find(l => l.id === row.sourceId);
    const holder = readTokens(map.tokens).find(t => t.id === light?.management.tokenId);
    requireGear(light && holder && holder.characterId === row.characterId, 'The deployed equipment holder needs a GM ruling.');
    const bag = await characterInventory(tx, campaignId, holder);
    const index = bag.rows.findIndex(item => item.itemId === row.itemId);
    requireGear(index >= 0, 'The carried equipment record is missing.');
    await applyManagedLight(tx, campaignId, map.id, { action: 'drop', lightId: light.id, revision: light.management.revision }, Date.now, true);
    bag.rows.splice(index, 1);
    await bag.save();
    await tx.gearLightItem.update({ where: { sourceId: row.sourceId }, data: { characterId: null } });
  }
}

export async function readGearLights(campaignId: string, mapId: string, actorId: string, tokenId: string) {
  return withMapsLocked([mapId], async tx => {
    const { map, token, bag, gm, independent, tokens, clocks, groundInReach } = await context(tx, campaignId, mapId, actorId, tokenId);
    const registry = (await readLibrary(tx)).registry;
    const bindings = await tx.gearLightItem.findMany({ where: { mapId } });
    const sources = managedLights(map.lights).flatMap(light => {
      const binding = bindings.find(b => b.sourceId === light.id);
      if (!binding) return [];
      const held = binding.characterId === bag.characterId && light.management.tokenId === tokenId;
      const ground = !binding.characterId && (gm || !light.management.tokenId) && groundInReach(light, light.management.plane);
      if (!held && !ground) return [];
      const fuel = light.management.fuel!;
      const clock = clocks.get(fuel.clockId ?? '');
      return [{ ...(ground && { position: { x: light.x, y: light.y, plane: light.management.plane } }), id: light.id, name: light.management.name, kind: binding.kind, held, revision: light.management.revision, enabled: light.enabled,
        radiusSquares: light.dimRadius, sharedClock: clock?.shared,
        clockRevision: clock?.revision, deadline: clock?.deadline, remainingMs: clock?.remainingMs ?? (fuel.clockId ? 0 : fuel.remainingMs), ...(fuel.durationRounds ? { remainingRounds: clock?.remainingRounds ?? (fuel.clockId ? 0 : fuel.remainingRounds) } : {}), lit: !!fuel.clockId }];
    });
    const supplies = bag.rows.flatMap(row => {
      const def = verifiedDefinition(registry, campaignId, row);
      if (!def || bag.bound.has(row.itemId!)) return [];
      const kind = def.capability === 'light-source' ? def.lightKind : def.capability === 'fuel' ? def.fuelType : undefined;
      return kind && ['torch','lantern','oil'].includes(kind) ? [{ itemId: row.itemId!, name: row.name || def.name, kind, quantity: row.quantity ?? 1 }] : [];
    });
    const recipients = tokens.filter(other => other.characterId && other.characterId !== token.characterId && (gm || other.visible && !other.obscured) &&
      reachable(map, token, tokenCentre(other, map.gridSize, map.height), other.layer, gm)).map(t => ({ id: t.id, name: t.name }));
    return { characterVersion: bag.character.updatedAt.toISOString(), independent, supplies, sources, recipients,
      itemSlots: inventorySlots(bag.rows).reduce((a,b) => a+b,0), serverTime: Date.now() };
  });
}
