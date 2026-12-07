import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { wav } from '../../__tests__/helpers/wholeFiles';

const app = createTestApp();
const [gm, near, far, spectator, visitor] = Array.from({ length: 5 }, () => request.agent(app));
const users: string[] = [];
let campaign: string, mapId: string, assetId: string, folder: string, route: string, hearing: string;
const key = randomUUID();
const piece = (id: string, controller: string, x: number, type = 'player') => ({
  id, controlledBy: controller, layer: 'token', type, visible: true, position: { x, y: 4 }, size: { width: 1, height: 1 },
});
const definition = () => ({ sourceKey: key, assetId, name: 'Hidden chimes', column: 1, row: 1, radiusFeet: 30,
  volume: 0.8, dampenWalls: true, spirit: false, loop: true, windowSeconds: 10 });
beforeAll(async () => {
  for (const agent of [gm, near, far, spectator, visitor]) {
    const user = await createTestUser();
    users.push(user.id);
    await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD }).expect(200);
  }
  campaign = (await createTestCampaign(users[0])).id;
  await prisma.campaignMembership.createMany({ data: users.slice(0,4).map((userId, i) => ({
    userId, campaignId: campaign, role: i === 0 ? 'GM' : i === 3 ? 'SPECTATOR' : 'PLAYER',
  })) });
  folder = await mkdtemp(path.join(tmpdir(), 'rr-map-sound-'));
  const filePath = path.join(folder, 'bell.wav'), bytes = wav();
  await writeFile(filePath, bytes);
  assetId = (await prisma.asset.create({ data: { type: 'AUDIO', name: 'Private bell', scope: 'USER', uploadedById: users[0],
    originalName: 'bell.wav', filename: 'bell.wav', mimeType: 'audio/wav', filePath, fileSize: bytes.length } })).id;
  const tokens = [piece('a', users[1], 2), piece('companion', users[1], 0, 'npc'), piece('b', users[2], 5)];
  mapId = (await prisma.map.create({ data: { campaignId: campaign, name: 'Hall', imageUrl: '', baseLayerUrl: '', annotations: [],
    width: 10, height: 5, gridSize: 40, feetPerSquare: 10, tokens } })).id;
  await prisma.campaign.update({ where: { id: campaign }, data: { currentMapId: mapId } });
  route = '/api/campaigns/'+campaign+'/maps/'+mapId+'/sound-emitters';
  hearing = '/api/campaigns/'+campaign+'/hearing';
});
afterAll(async () => {
  if (campaign) await cleanupCampaigns([campaign]);
  if (assetId) await prisma.asset.deleteMany({ where: { id: assetId } });
  await cleanupUsers(users);
  if (folder) await rm(folder, { recursive: true, force: true });
});

it('mixes private zones once per eligible seat across overlapping pieces and regions', async () => {
  const zone = (left: number, right: number) => [
    { x: left, y: 0 }, { x: right, y: 0 }, { x: right, y: 2 }, { x: left, y: 2 },
  ];
  const first = { ...definition(), sourceKey: randomUUID(), zonePoints: zone(0, 1) };
  const second = { ...definition(), sourceKey: randomUUID(), volume: 0.3, zonePoints: zone(0.25, 4) };
  const save = (d: typeof first) => gm.put(route).send({ action: 'save', definition: d, revision: null, enabled: true });
  try {
    await save({ ...first, zonePoints: zone(0, 11) }).expect(400);
    await save({ ...first, zonePoints: [first.zonePoints[0], first.zonePoints[2], first.zonePoints[1], first.zonePoints[3]] }).expect(400);
    await save(first).expect(204); await save(second).expect(204);
    const mix = (await near.get(hearing).expect(200)).body.voices;
    expect(mix.map((v: { volume: number }) => v.volume).sort()).toEqual([0.3, 0.8]);
    expect(mix).toHaveLength(2);
    expect(JSON.stringify(mix)).not.toContain('zonePoints');
    expect((await gm.get(hearing)).body.voices.map((v: { volume: number }) => v.volume)).toEqual([0.3]);
    expect((await far.get(hearing)).body.voices).toEqual([]);
    await far.get(mix[0].mediaUrl).set('Range','bytes=0-3').expect(404);
    const sources = (await gm.get(route)).body.sources;
    const saved = sources.find((row: { sourceKey: string }) => row.sourceKey === first.sourceKey);
    expect(saved.zonePoints).toEqual(first.zonePoints);
    await gm.put(route).send({ action:'save', definition:{...definition(),sourceKey:first.sourceKey}, revision:saved.revision, enabled:true }).expect(409);
    await gm.put(route).send({ action:'save', definition:first, revision:saved.revision, enabled:false }).expect(204);
    expect((await near.get(hearing)).body.voices).toHaveLength(1);
    expect((await spectator.get(hearing)).body.voices).toEqual([]);
  } finally {
    await prisma.mapSoundEmitter.deleteMany({ where: { mapId, sourceKey: { in: [first.sourceKey, second.sourceKey] } } });
  }
});

it('projects committed hearing and enforces that decision on each range read', async () => {
  const save = { action: 'save', definition: definition(), enabled: true, revision: null };
  await near.get(route).expect(403); await near.put(route).send(save).expect(403);
  await gm.put(route).send(save).expect(204);
  const source = (await gm.get(route)).body.sources[0];
  const voice = (await near.get(hearing)).body.voices[0];
  expect(voice.volume).toBe(0.8);
  expect(JSON.stringify(voice)).not.toContain(key);
  expect(Object.keys(voice).sort()).toEqual(['endsAt','fadeMs','loop','mediaUrl','positionMs','startedAt','volume']);
  expect((await gm.get(hearing)).body.voices[0].volume).toBeCloseTo(0.8 / 3);
  expect((await spectator.get(hearing)).body.voices).toEqual([]);
  await near.get(voice.mediaUrl).set('Range','bytes=0-3').expect(206);
  await far.get(voice.mediaUrl).expect(404); await spectator.get(voice.mediaUrl).expect(404); await visitor.get(voice.mediaUrl).expect(403);
  await near.get('/api/assets/audio/'+assetId).expect(404);
  const edits = await Promise.all([0.2,0.6].map(volume => gm.put(route).send({ ...save, definition: { ...definition(), volume }, revision: source.revision })));
  expect(edits.map(r => r.status).sort()).toEqual([204,409]);
  const changed = (await near.get(hearing)).body.voices[0];
  expect(changed.mediaUrl).toBe(voice.mediaUrl); expect(changed.startedAt).toBe(voice.startedAt);
  await prisma.map.update({ where: { id: mapId }, data: { tokens: [piece('a',users[2],0)] } });
  await near.get(voice.mediaUrl).expect(404); await far.get(voice.mediaUrl).expect(200);
  await prisma.campaign.update({ where: { id: campaign }, data: { spiritLayerEnabled: true } });
  await far.get(voice.mediaUrl).expect(404);
  await prisma.campaign.update({ where: { id: campaign }, data: { spiritLayerEnabled: false, currentMapId: null } });
  await far.get(voice.mediaUrl).expect(404);
  await prisma.campaign.update({ where: { id: campaign }, data: { currentMapId: mapId } });
  await far.get(voice.mediaUrl).expect(200);
  await prisma.campaignMembership.delete({ where: { userId_campaignId: { campaignId: campaign, userId: users[2] } } });
  await far.get(voice.mediaUrl).expect(403);
  const more = await Promise.all(Array.from({ length: 5 }, () => gm.put(route).send({ ...save, definition: { ...definition(), sourceKey: randomUUID() } })));
  expect(more.filter(r => r.status === 204)).toHaveLength(3);
  expect(more.filter(r => r.status === 422)).toHaveLength(2);
  const revision = (await gm.get(route)).body.sources.find((s: {sourceKey: string}) => s.sourceKey === key).revision;
  await gm.put(route).send({ ...save, definition: { ...definition(), loop: false, windowSeconds: 1 }, revision }).expect(204);
  const shot = (await gm.get(hearing)).body.voices.find((v: {loop:boolean}) => !v.loop);
  await prisma.mapSoundEmitter.update({ where: { mapId_sourceKey: { mapId, sourceKey: key } }, data: { startedAt: new Date(Date.now()-2000) } });
  await gm.get(shot.mediaUrl).expect(404);
  await rm(path.join(folder,'bell.wav'));
  expect((await gm.get(hearing)).body.voices).toEqual([]);
  await prisma.asset.delete({ where: { id: assetId } });
  expect((await gm.get(route)).body.sources).toEqual([]);
});
