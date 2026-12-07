import { randomUUID } from 'crypto';
import { createServer } from 'http';
import request from 'supertest';
import { Server } from 'socket.io';
import { setSocketInstance } from '../../websocket/utils';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser, prisma, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { clockRemaining, lightsForMap, managedLights, uvttLights } from '../../utils/mapLights';
import { loadLightClocks, expireLightClocks } from '../../services/lightClocks';
import { manageLight } from '../../services/managedLights';
import { importManagedLights, exportManagedLights, type ImportedLightClocks } from '../../services/lightArchives';
import { toJson } from '../../utils/prisma-json';
import { filterMapData } from '../../utils/spirit-layer';
import type { ManagedLightCommand } from '../../validators/managedLights';
import type { LightSource, ManagedLight } from '../../types/walls';

const app = createTestApp();
const socketServer = new Server(createServer());
setSocketInstance(socketServer);
const now = Date.now() + 10_000;
const durationMs = 60_000;

describe('portable lights and durable clocks', () => {
  let gm: ReturnType<typeof request.agent>;
  let player: ReturnType<typeof request.agent>;
  let gmId: string;
  let playerId: string;
  let campaignId: string;
  let firstMap: string;
  let secondMap: string;

  const torchBearer = randomUUID();
  const otherToken = randomUUID();
  const distantToken = randomUUID();
  const otherHolder = randomUUID();
  const wallId = randomUUID();
  const legacy: LightSource = { id: randomUUID(), x: 875, y: 475, brightRadius: 0, dimRadius: 1, color: '#ffffee', enabled: true };
  const token = (id: string, x: number, y: number, controlledBy: string | null = null) => ({
    id, name: id, characterId: null, type: 'player', imageUrl: '', layer: 'token', visible: true,
    size: { width: 1, height: 1 }, position: { x, y }, rotation: 0, conditions: [], metadata: {}, controlledBy,
  });

  const source = (tokenId: string, reusable = false): Extract<ManagedLightCommand, { action: 'create' }> => ({
    action: 'create',
    name: reusable ? 'Oil lantern' : 'Carried torch',
    tokenId,
    light: { id: randomUUID(), x: 0, y: 0, brightRadius: 6, dimRadius: 6, color: '#ffcc66', enabled: true },
    fuel: { durationMs, reusable },
  });
  const route = (id = firstMap) => `/api/campaigns/${campaignId}/maps/${id}`;
  const read = (id = firstMap) => prisma.map.findUniqueOrThrow({ where: { id } });
  const command = (action: ManagedLightCommand, time = now, id = firstMap) => manageLight(campaignId, id, action, () => time);
  const find = async (lightId: string, id = firstMap, time = now): Promise<ManagedLight> => {
    const map = await read(id);
    const light = managedLights(lightsForMap(map, await loadLightClocks([map]), true, false, time))
      .find((light) => light.id === lightId);
    if (!light) throw new Error('Expected a managed source on this map');
    return light;
  };
  const target = (light: ManagedLight) => ({
    lightId: light.id, revision: light.management.revision, clockRevision: light.clock?.revision,
  });

  beforeAll(async () => {
    const owner = await createTestUser({ displayName: 'Portable lighting GM' });
    const member = await createTestUser({ displayName: 'Portable lighting player' });
    gmId = owner.id;
    playerId = member.id;
    const campaign = await createTestCampaign(gmId, { name: 'Portable lights workshop' });
    campaignId = campaign.id;
    await prisma.campaignMembership.createMany({
      data: [{ userId: gmId, campaignId, role: 'GM' }, { userId: playerId, campaignId, role: 'PLAYER' }],
    });
    gm = request.agent(app);
    player = request.agent(app);
    await gm.post('/api/auth/login').send({ email: owner.email, password: TEST_PASSWORD }).expect(200);
    await player.post('/api/auth/login').send({ email: member.email, password: TEST_PASSWORD }).expect(200);
  });

  beforeEach(async () => {
    const scene = {
      campaignId, imageUrl: '', baseLayerUrl: '', width: 20, height: 10, gridSize: 50,
      annotations: [], lightingEnabled: true, globalIllumination: false, lights: toJson([legacy]),
    };
    firstMap = (await prisma.map.create({
      data: { ...scene, name: 'Workshop', tokens: [
        { ...token(torchBearer, 3, 4, playerId), size: { width: 2, height: 2 } },
        token(otherToken, 6, 4), token(distantToken, 7, 4),
      ], wallSegments: [{ id: wallId, x1: 250, y1: 0, x2: 250, y2: 500, type: 'door-closed' }] },
    })).id;
    secondMap = (await prisma.map.create({ data: { ...scene, name: 'Hall', tokens: [token(otherHolder, 2, 3)] } })).id;
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: firstMap } });
  });

  afterEach(async () => {
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
    await prisma.map.deleteMany({ where: { campaignId } });
    await prisma.lightClock.deleteMany({ where: { campaignId } });
  });

  afterAll(async () => {
    await cleanupCampaigns([campaignId]);
    await cleanupUsers([gmId, playerId]);
    await socketServer.close();
    await prisma.$disconnect();
  });

  it('authorizes management and projects portable geometry using the carrier footprint, walls, and plane', async () => {
    const create = source(torchBearer);
    await player.post(`${route()}/lights/manage`).send(create).expect(403);
    await gm.post(`${route()}/lights/manage`).send(create).expect(200);
    const created = await find(create.light.id);
    expect(created).toMatchObject({ x: 200, y: 250, enabled: false, management: { tokenId: torchBearer } });
    await gm.post(`${route()}/lights/manage`).send({ ...target(created), action: 'ignite', mode: 'independent' }).expect(200);
    const full = await player.get(route()).expect(200);
    expect(full.body.map.lights).toContainEqual({ ...create.light, x: 200, y: 250 });
    expect(full.body.map.lights).toContainEqual(legacy);
    expect(full.body.map.tokens.map((token: { id: string }) => token.id)).toEqual([torchBearer]);
    await gm.patch(`${route()}/walls/${wallId}`).send({ type: 'door-open' }).expect(200);
    const open = await player.get(route()).expect(200);
    expect(open.body.map.tokens.map((token: { id: string }) => token.id)).toContain(otherToken);

    await gm.put(`${route()}/tokens/${torchBearer}`).send({ position: { x: 5, y: 2 } }).expect(200);
    const moved = await player.get(`${route()}/lights`).expect(200);
    expect(moved.body.lights).toContainEqual({ ...create.light, x: 300, y: 350 });

    for (const patch of [{ obscured: true }, { obscured: false, visible: false }, { visible: true, layer: 'spirit' }]) {
      await gm.put(`${route()}/tokens/${torchBearer}`).send(patch).expect(200);
      const row = await read();
      const clocks = await loadLightClocks([row]);
      expect(filterMapData(row, 'PLAYER', false, playerId, clocks).lights).toEqual([legacy]);
      if (patch.layer === 'spirit') {
        expect(filterMapData(row, 'PLAYER', true, playerId, clocks).lights).toHaveLength(2);
      }
    }
  });

  it('preserves identity and deadlines during a conflicting transfer, drop, pickup, and cross-map token move', async () => {
    const create = source(torchBearer);
    await command(create);
    await command({ action: 'ignite', mode: 'independent', ...target(await find(create.light.id)) });
    const lit = await find(create.light.id);
    const attempted = await Promise.allSettled([
      command({ action: 'attach', tokenId: otherToken, ...target(lit) }, now + 1500),
      command({ action: 'drop', ...target(lit) }, now + 1500),
    ]);
    expect(attempted.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    let current = await find(create.light.id);
    expect(current.clock).toMatchObject({ id: lit.clock?.id, deadline: now + durationMs });

    if (current.management.tokenId) {
      await command({ action: 'drop', ...target(current) }, now + 2500);
      current = await find(create.light.id);
    }
    const fixed = { x: current.x, y: current.y };
    await gm.put(`${route()}/tokens/${torchBearer}`).send({ position: { x: 1, y: 2 } }).expect(200);
    expect(await find(create.light.id)).toMatchObject(fixed);

    await command({ action: 'attach', tokenId: torchBearer, ...target(current) }, now + 3000);
    const extra = { ...source(torchBearer), fuel: undefined };
    await command(extra);
    const beforeMove = await read();
    expect(lightsForMap(beforeMove, await loadLightClocks([beforeMove]), false, false, now + 3000)).toHaveLength(3);
    await gm.post(`${route()}/tokens/move`).send({ targetMapId: secondMap, tokenIds: [torchBearer] }).expect(200);
    expect(managedLights((await read()).lights)).toHaveLength(0);
    expect(await find(create.light.id, secondMap)).toMatchObject({
      id: create.light.id, management: { tokenId: torchBearer }, clock: { deadline: now + durationMs },
    });
    expect(managedLights((await read(secondMap)).lights)).toHaveLength(2);
    await command(create, now + 4000);
    expect(managedLights((await read()).lights)).toHaveLength(0);

    await gm.delete(`${route(secondMap)}/tokens/${torchBearer}`).expect(200);
    expect(await find(create.light.id, secondMap)).toMatchObject({
      enabled: false, management: { tokenId: null, fuel: { remainingMs: 0, clockId: null } },
    });
  });

  it('shares an exact budget across maps, reconciles expiry, and prevents stale or duplicate refueling', async () => {
    const torch = source(torchBearer);
    const lantern = source(otherHolder, true);
    await command(torch);
    await command(lantern, now, secondMap);
    await command({ action: 'ignite', mode: 'shared', ...target(await find(torch.light.id)) });
    await command({ action: 'ignite', mode: 'shared', ...target(await find(lantern.light.id, secondMap)) }, now + 5000, secondMap);
    const joined = await find(lantern.light.id, secondMap);
    expect(joined.clock?.id).toBe((await find(torch.light.id)).clock?.id);
    expect(joined.clock?.deadline).toBe(now + durationMs);

    await command({ action: 'pause', ...target(joined) }, now + 7000, secondMap);
    const paused = await find(torch.light.id);
    expect(paused.clock).toMatchObject({ deadline: null, remainingMs: 53_000 });
    await command({ action: 'resume', ...target(paused) }, now + 100_000);
    const resumed = await find(lantern.light.id, secondMap);
    expect(resumed.clock?.deadline).toBe(now + 153_000);
    const secondRow = await read(secondMap);
    const clocks = await loadLightClocks([secondRow]);
    expect(lightsForMap(secondRow, clocks, false, false, now + 153_000)).toEqual([legacy]);
    expect(await expireLightClocks(now + 153_000)).toContain(resumed.clock?.id);
    await expect(command({ action: 'refuel', ...target(resumed) }, now + 153_000, secondMap)).rejects.toThrow('clock changed');
    const spent = await find(lantern.light.id, secondMap);
    expect(spent.clock).toMatchObject({ deadline: null, remainingMs: 0 });
    const refuel = { action: 'refuel' as const, ...target(spent) };
    await command(refuel, now + 153_000, secondMap);
    await expect(command(refuel, now + 153_000, secondMap)).rejects.toThrow('source changed');
    expect(await find(lantern.light.id, secondMap)).toMatchObject({
      enabled: false, management: { fuel: { clockId: null, remainingMs: durationMs } },
    });
  });

  it('conserves doused oil, supports explicit fresh fuel, and copies clocks as paused native archive snapshots', async () => {
    const lamp = source(torchBearer, true);
    const replacement = source(otherToken);
    await command(lamp);
    await command(replacement);
    await command({ action: 'ignite', mode: 'independent', ...target(await find(lamp.light.id)) });
    await command({ action: 'douse', ...target(await find(lamp.light.id)) }, now + 1200);
    const out = await find(lamp.light.id);
    expect(out.management.fuel?.remainingMs).toBe(58_800);
    await command({ action: 'ignite', mode: 'independent', ...target(out) }, now + 2000);
    const relit = await find(lamp.light.id);
    expect(relit.clock && clockRemaining(relit.clock, now + 2000)).toBe(58_800);

    await command({ action: 'ignite', mode: 'fresh', ...target(await find(replacement.light.id)) }, now + 2500);
    expect((await find(lamp.light.id)).clock).toMatchObject({ remainingMs: 0, deadline: null });
    const map = await read();
    const saved = exportManagedLights(map, await loadLightClocks([map]), true, now + 3500);
    expect(exportManagedLights(map, await loadLightClocks([map]), false, now + 3500)).toBeUndefined();
    expect(uvttLights(map.lights)).toEqual([legacy]);
    const newHolder = randomUUID();
    const importedClocks: ImportedLightClocks = new Map();
    const imported = importManagedLights(saved, map, new Map([[torchBearer, randomUUID()], [otherToken, newHolder]]), importedClocks, 2, () => undefined);
    expect(imported.map((light) => light.id)).not.toContain(replacement.light.id);
    expect(imported[1].management.tokenId).toBe(newHolder);
    expect([...importedClocks.values()].find((clock) => clock.id === imported[1].management.fuel?.clockId)).toMatchObject({
      remainingMs: 59_000, shared: true,
    });
  });
  it('remaps shared round fuel once and keeps paused, spent and doused budgets in rounds', async () => {
    const id = randomUUID();
    const clock = { id, remainingMs: 0, shared: true, remainingRounds: 9, roundPaused: true };
    const fuel = { durationMs, remainingMs: 0, durationRounds: 10, remainingRounds: 0, reusable: true, clock };
    const unit = (tokenId: string, budget: object) => ({
      light: { ...legacy, id: randomUUID() }, name: 'Workshop light', tokenId, plane: 'token', fuel: budget,
    });
    const first = unit(torchBearer, fuel);
    const second = unit(otherToken, fuel);
    const doused = unit(torchBearer, { ...fuel, clock: undefined, remainingRounds: 4 });
    const spent = unit(torchBearer, { ...fuel, clock: { ...clock, id: randomUUID(), remainingRounds: 0, roundPaused: false } });
    const inconsistent = unit(torchBearer, { ...fuel, clock: { ...clock, remainingRounds: 8 } });
    const map = await read();
    const holders = new Map([[torchBearer, otherToken], [otherToken, torchBearer]]);
    const file = { version: 1, sources: [], roundSources: [first, second, doused, spent, inconsistent,
      unit(torchBearer, { ...fuel, remainingMs: 5 }), unit(torchBearer, { ...fuel, remainingRounds: 11 }), unit(randomUUID(), fuel)] };
    const clocks: ImportedLightClocks = new Map();
    const report = jest.fn();
    expect(importManagedLights(file, map, holders, clocks, 20, report)).toEqual([]);
    const sources = importManagedLights(file, map, holders, clocks, 20, report, true);
    expect(sources).toHaveLength(4);
    expect(report).toHaveBeenLastCalledWith(expect.stringContaining('4 managed light'));
    const shared = clocks.get(id);
    expect(clocks.size).toBe(2);
    expect(shared).toMatchObject({ remainingRounds: 9, roundPaused: true, remainingMs: 0 });
    expect(shared?.id).not.toBe(id);
    expect(sources.slice(0, 2).map(s => s.management.fuel?.clockId)).toEqual([shared?.id, shared?.id]);
    expect(sources[0].management.tokenId).toBe(otherToken);
    expect(sources[2].management.fuel).toMatchObject({ clockId: null, remainingRounds: 4, remainingMs: 0 });
    expect([...clocks.values()]).toContainEqual(expect.objectContaining({ remainingRounds: 0, roundPaused: false }));
  });

});
