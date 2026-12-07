import type { LightClock, Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import type { LightSource, ManagedLight } from '../types/walls';
import { clockRemaining, isManagedLight, lightHolders, readLights, type MapLightData } from '../utils/mapLights';
import { withMapsLocked } from '../utils/mapTokens';
import { toJson } from '../utils/prisma-json';
import { tokenCentre } from '../utils/tokenCentre';
import { lightOutsideMap, LIGHT_OUTSIDE_MAP_MESSAGE } from '../validators/maps';
import { MAX_LIGHT_SOURCES, TOO_MANY_LIGHTS_MESSAGE } from '../validators/walls';
import type { ManagedLightCommand } from '../validators/managedLights';

type MapForLight = MapLightData & { id: string; campaignId: string };
type ExistingCommand = Exclude<ManagedLightCommand, { action: 'create' | 'adopt' }>;

export class LightCommandRefused extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
  }
}

function requireLight(condition: unknown, message: string, status?: number): asserts condition {
  if (!condition) throw new LightCommandRefused(message, status);
}

function left(clock: LightClock, now: number): number {
  return clockRemaining({ deadline: clock.deadline?.getTime() ?? null, remainingMs: clock.remainingMs, remainingRounds: clock.remainingRounds ?? undefined }, now);
}

function holderFor(map: MapForLight, tokenId: string) {
  const holder = lightHolders(map.tokens).get(tokenId);
  requireLight(holder, 'That token is no longer on this map.');
  return holder;
}

function newManagedLight(
  base: LightSource,
  command: Extract<ManagedLightCommand, { action: 'create' | 'adopt' }>,
  map: MapForLight,
  rounds: boolean,
): ManagedLight {
  const holder = command.tokenId ? holderFor(map, command.tokenId) : undefined;
  const fuel = command.fuel;
  return {
    ...base,
    ...(holder ? tokenCentre(holder, map.gridSize, map.height) : {}),
    enabled: !fuel && base.enabled,
    management: {
      name: command.name,
      tokenId: command.tokenId,
      plane: holder?.layer ?? 'token',
      revision: 0,
      ...(fuel ? { fuel: { ...fuel, remainingMs: rounds ? 0 : fuel.durationMs, clockId: null, ...(rounds ? { durationRounds: 10, remainingRounds: 10 } : {}) } } : {}),
    },
  };
}

/** Find active clocks with at least one source. An unbound clock cannot give away fuel. */
async function activeClocks(tx: Prisma.TransactionClient, campaignId: string, now: number, onlyShared: boolean, rounds: boolean): Promise<LightClock[]> {
  return tx.$queryRaw<LightClock[]>`
    SELECT c.* FROM "LightClock" c
    WHERE c."campaignId" = ${campaignId} AND (NOT ${onlyShared} OR c.shared) AND
      (CASE WHEN ${rounds} THEN c."remainingRounds" > 0
       ELSE c."remainingRounds" IS NULL AND
         (c.deadline > ${new Date(now)} OR (c.deadline IS NULL AND c."remainingMs" > 0)) END)
      AND EXISTS (
        SELECT 1 FROM "Map" m
        WHERE m."campaignId" = c."campaignId"
          AND m.lights @> jsonb_build_array(jsonb_build_object('management',
            jsonb_build_object('fuel', jsonb_build_object('clockId', c.id))))
      )
    ORDER BY c.id
  `;
}

async function ignite(
  tx: Prisma.TransactionClient,
  map: MapForLight,
  mode: 'independent' | 'shared' | 'fresh',
  amount: number,
  now: number,
  rounds: boolean,
): Promise<{ clock: LightClock; changedClocks: string[] }> {
  const candidates = mode === 'independent' ? [] : await activeClocks(tx, map.campaignId, now, mode === 'shared', rounds);
  if (mode === 'shared' && candidates.length > 0) {
    const clock = candidates[0];
    requireLight(amount >= left(clock, now), 'This source has less fuel than the shared clock. Choose its own clock or fresh fuel.');
    return { clock, changedClocks: [] };
  }
  const changedClocks = candidates.map((clock) => clock.id);
  if (changedClocks.length) {
    await tx.lightClock.updateMany({
      where: { id: { in: changedClocks } },
      data: { deadline: null, remainingMs: 0, ...(rounds ? { remainingRounds: 0 } : {}), revision: { increment: 1 } },
    });
  }
  const clock = await tx.lightClock.create({
    data: {
      campaignId: map.campaignId,
      ...(rounds ? { remainingRounds: amount } : { deadline: new Date(now + amount) }),
      remainingMs: 0,
      shared: mode !== 'independent',
    },
  });
  return { clock, changedClocks };
}

async function changeSource(
  tx: Prisma.TransactionClient,
  map: MapForLight,
  current: ManagedLight,
  command: ExistingCommand,
  now: number,
  changedClocks: string[]
): Promise<ManagedLight | null> {
  const previous = current.management;
  requireLight(previous.revision === command.revision, 'The source changed. Review the current state and try again.');
  const management = { ...previous, revision: previous.revision + 1 };
  const next = { ...current, management };
  const fuel = management.fuel ? { ...management.fuel } : undefined;
  if (fuel) management.fuel = fuel;
  const clock = fuel?.clockId ? await tx.lightClock.findFirst({
    where: { id: fuel.clockId, campaignId: map.campaignId },
  }) : null;
  if (command.action === 'pause' || command.action === 'resume' || command.action === 'douse' ||
      command.action === 'replace' || command.action === 'refuel') {
    requireLight(!clock || clock.revision === command.clockRevision, 'The clock changed. Review the current state and try again.');
  }
  const amount = clock ? left(clock, now) : fuel?.clockId ? 0 : fuel?.remainingRounds ?? fuel?.remainingMs ?? 0;

  const roundFuel = fuel?.durationRounds !== undefined;
  function store(amount: number) {
    if (!fuel) return;
    if (roundFuel) fuel.remainingRounds = amount;
    else fuel.remainingMs = amount;
  }

  switch (command.action) {
    case 'edit': {
      requireLight(command.light.id === current.id, 'Source IDs cannot change.', 400);
      const { x, y, color, brightRadius, dimRadius } = command.light;
      const changed = { ...next, ...(management.tokenId ? {} : { x, y }), color, brightRadius, dimRadius };
      requireLight(!lightOutsideMap([changed], map, [current]), LIGHT_OUTSIDE_MAP_MESSAGE, 400);
      management.name = command.name;
      return changed;
    }
    case 'attach': {
      const holder = holderFor(map, command.tokenId);
      management.tokenId = holder.id;
      management.plane = holder.layer ?? 'token';
      return next;
    }
    case 'drop': {
      requireLight(management.tokenId, 'This light is already fixed.');
      const holder = holderFor(map, management.tokenId);
      management.tokenId = null;
      management.plane = holder.layer ?? 'token';
      return { ...next, ...tokenCentre(holder, map.gridSize, map.height) };
    }
    case 'emit':
      return { ...next, enabled: command.enabled };
    case 'ignite': {
      requireLight(fuel && !fuel.clockId && amount > 0, 'This source has no unused fuel. Replace or refuel it first.');
      const started = await ignite(tx, map, command.mode, amount, now, roundFuel);
      fuel.clockId = started.clock.id;
      store(0);
      changedClocks.push(...started.changedClocks);
      return { ...next, enabled: true };
    }
    case 'pause':
    case 'resume': {
      const isPausing = command.action === 'pause';
      const running = clock && (roundFuel ? !clock.roundPaused : clock.deadline !== null);
      requireLight(clock && amount > 0 && running === isPausing, 'The clock cannot change to that state.');
      // The scheduler may have spent this clock since it was read. The
      // compare-and-swap keeps a delayed pause from restoring spent fuel.
      const updated = await tx.lightClock.updateMany({
        where: { id: clock.id, revision: clock.revision },
        data: {
          ...(roundFuel ? { roundPaused: isPausing } : {
            deadline: isPausing ? null : new Date(now + amount),
            remainingMs: isPausing ? amount : 0,
          }),
          revision: { increment: 1 },
        },
      });
      requireLight(updated.count === 1, 'The clock changed. Review the current state and try again.');
      changedClocks.push(clock.id);
      return next;
    }
    case 'douse':
      requireLight(fuel?.clockId && amount > 0, 'This source is no longer burning.');
      fuel.clockId = null;
      store(fuel.reusable ? amount : 0);
      return { ...next, enabled: false };
    case 'refuel':
      requireLight(fuel?.reusable && amount === 0, 'Refueling requires a reusable source with no fuel left.');
      fuel.clockId = null;
      store(fuel.durationRounds ?? fuel.durationMs);
      return { ...next, enabled: false };
    case 'replace':
      requireLight(fuel, 'An untimed light has no fuel to replace.');
      fuel.clockId = null;
      store(fuel.durationRounds ?? fuel.durationMs);
      return { ...next, enabled: false };
    case 'remove':
      return null;
  }
}

export async function manageLight(
  campaignId: string,
  mapId: string,
  command: ManagedLightCommand,
  now: () => number = Date.now
): Promise<{ lightId: string; changedClocks: string[] }> {
  return withMapsLocked([`!lighting:${campaignId}`, mapId], tx => applyManagedLight(tx, campaignId, mapId, command, now));
}

/** Called inside the same campaign-light and map locks as manageLight. The
 * caller owns the transaction so validated inventory and light changes commit together. */
export async function applyManagedLight(
  tx: Prisma.TransactionClient, campaignId: string, mapId: string, command: ManagedLightCommand, now: () => number = Date.now,
  inventoryAction = false,
): Promise<{ lightId: string; changedClocks: string[] }> {
  const map = await tx.map.findFirst({ where: { id: mapId, campaignId } });
  requireLight(map, 'Map not found in this campaign.', 404);
  const campaign = command.action === 'adopt' || command.action === 'create'
    ? await tx.campaign.findUnique({ where: { id: campaignId }, select: { roundLights: true } })
    : null;
  const lights = readLights(map.lights);
  const lightId = command.action === 'create' ? command.light.id : command.lightId;
  const index = lights.findIndex((light) => light.id === lightId);
  const current = lights[index];
  const changedClocks: string[] = [];
  if (current && isManagedLight(current) && current.management.inventoryItem && !inventoryAction &&
      !['pause', 'resume', 'edit'].includes(command.action)) {
    throw new LightCommandRefused('Use the equipment light controls for this item.');
  }
  if (command.action === 'create') {
    const key = { campaignId, sourceId: lightId };
    if (await tx.lightCreation.findUnique({ where: { campaignId_sourceId: key } })) return { lightId, changedClocks };
    requireLight(!current, 'That source ID already exists.');
    requireLight(lights.length < MAX_LIGHT_SOURCES, TOO_MANY_LIGHTS_MESSAGE, 400);
    lights.push(newManagedLight(command.light, command, map, campaign?.roundLights ?? false));
    await tx.lightCreation.create({ data: key });
  } else if (command.action === 'adopt') {
    requireLight(current, 'Light source not found.', 404);
    requireLight(!isManagedLight(current), 'This light is already managed.');
    lights[index] = newManagedLight(current, command, map, campaign?.roundLights ?? false);
  } else {
    requireLight(current, 'Light source not found.', 404);
    requireLight(isManagedLight(current), 'This light is not managed.');
    const next = await changeSource(tx, map, current, command, now(), changedClocks);
    if (next) lights[index] = next;
    else lights.splice(index, 1);
    // An independent clock has one source. Once detached there is no
    // reader left to reconcile, so remove it in this same transaction.
    const formerClock = current.management.fuel?.clockId;
    if (formerClock && formerClock !== next?.management.fuel?.clockId) {
      await tx.lightClock.deleteMany({ where: { id: formerClock, campaignId, shared: false } });
    }
  }
  await tx.map.update({ where: { id: mapId }, data: { lights: toJson(lights) } });
  return { lightId, changedClocks };
}

/** Only maps that use these clocks need an expiry or shared-state refresh. */
export async function mapsUsingLightClocks(clockIds: string[]): Promise<{ id: string; campaignId: string }[]> {
  if (!clockIds.length) return [];
  return prisma.$queryRaw`
    SELECT DISTINCT m.id, m."campaignId" FROM "LightClock" c JOIN "Map" m ON m."campaignId" = c."campaignId"
    WHERE c.id = ANY(${clockIds}::text[])
      AND m.lights @> jsonb_build_array(jsonb_build_object('management',
        jsonb_build_object('fuel', jsonb_build_object('clockId', c.id))))
  `;
}
