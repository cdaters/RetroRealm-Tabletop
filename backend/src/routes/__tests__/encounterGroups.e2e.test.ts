import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupCampaigns, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { readTokens } from '../../utils/prisma-json';

const app = createTestApp();
const gm = request.agent(app), player = request.agent(app);
const campaigns: string[] = [], users: string[] = [], maps: string[] = [], sources: string[] = [];
const group = randomUUID();
const path = (n = 0) => '/api/campaigns/' + campaigns[n] + '/maps/' + maps[n];
const encounters = (n = 0) => path(n) + '/encounters';
const row = (id: string, kind: 'template' | 'creature', quantity = '1', y = 0) =>
  ({ sourceId: id, kind, quantity, offset: { x: 0, y }, hidden: true, name: '' });
const recipe = () => ({ name: 'Slate watchers', description: 'Private sentries',
  members: [row(sources[0], 'creature', '1d4'), row(sources[1], 'template', '1', 1)] });
const save = () => ({ action: 'save', id: group, revision: null, recipe: recipe() });
const preview = () => ({ action: 'preview', id: group, anchor: { x: 2, y: 1 }, faces: [[2], []] });

beforeAll(async () => {
  const owner = await createTestUser(), viewer = await createTestUser();
  users.push(owner.id, viewer.id);
  for (const system of ['SHADOWDARK', 'SHADOWDARK', 'FIFTH_EDITION'] as const) {
    const c = await createTestCampaign(owner.id, { gameSystem: system });
    campaigns.push(c.id);
    await prisma.campaignMembership.createMany({ data: [{ campaignId: c.id, userId: owner.id, role: 'GM' },
      { campaignId: c.id, userId: viewer.id, role: 'PLAYER' }] });
    const m = await prisma.map.create({ data: { campaignId: c.id, name: 'Courtyard', imageUrl: '', baseLayerUrl: '',
      width: 8, height: 8, gridSize: 50, tokens: [], annotations: [], wallsBlockMovement: true } });
    maps.push(m.id);
    await prisma.campaign.update({ where: { id: c.id }, data: { currentMapId: m.id } });
  }
  sources.push((await prisma.creatureTemplate.create({ data: { name: 'Slate warden', gameSystem: 'SHADOWDARK',
    statBlock: { hpMax: 4, ac: 11, speed: 'near', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } }, campaignId: null } })).id);
  sources.push((await prisma.tokenTemplate.create({ data: { campaignId: campaigns[0], type: 'npc', name: 'Hidden surveyor', notes: 'Private route' } })).id);
  await gm.post('/api/auth/login').send({ email: owner.email, password: TEST_PASSWORD }).expect(200);
  await player.post('/api/auth/login').send({ email: viewer.email, password: TEST_PASSWORD }).expect(200);
});
afterAll(async () => {
  await prisma.creatureTemplate.deleteMany({ where: { id: sources[0] } });
  await cleanupCampaigns(campaigns); await cleanupUsers(users);
});

it('keeps groups private, resolves eligible sources and limits cross-campaign edits', async () => {
  await player.get(encounters()).expect(403);
  await player.post(encounters()).send(save()).expect(403);
  await gm.post(encounters()).send(save()).expect(200);
  await gm.post(encounters(1)).send({ ...save(), id: randomUUID() }).expect(400);
  expect((await gm.get(encounters(1))).body.groups.map((g: { id: string }) => g.id)).toContain(group);
  expect((await gm.get(encounters(2))).body.groups).toEqual([]);
  await gm.post(encounters(1)).send(preview()).expect(400);
  await gm.post(encounters(2)).send(preview()).expect(404);
  const portable = { ...recipe(), members: [row(sources[0], 'creature')] };
  const id = randomUUID();
  await gm.post(encounters()).send({ ...save(), id, recipe: portable }).expect(200);
  await gm.post(encounters(1)).send({ ...preview(), id, faces: [[]] }).expect(200);
  await gm.post(encounters(1)).send({ ...save(), id, revision: 0, recipe: portable }).expect(409);
});

it('previews physical and digital counts without placing, validates geometry, and commits a retry once', async () => {
  const url = encounters();
  await gm.post(url).send({ ...preview(), faces: [[5], []] }).expect(400);
  await gm.post(url).send({ ...preview(), anchor: { x: 7, y: 0 } }).expect(400);
  const digital = (await gm.post(url).send({ ...preview(), faces: undefined }).expect(200)).body;
  expect(digital.faces[0][0]).toBeGreaterThanOrEqual(1);
  const review = (await gm.post(url).send(preview()).expect(200)).body;
  expect(review.tokens.map((t: { position: unknown }) => t.position)).toEqual([{ x: 2, y: 1 }, { x: 3, y: 1 }, { x: 2, y: 2 }]);
  expect((await gm.get(path())).body.map.tokens).toHaveLength(0);
  const place = { ...preview(), action: 'place', digest: review.digest, requestId: randomUUID() };
  await prisma.map.update({ where: { id: maps[0] }, data: { wallSegments: [{ id: randomUUID(), type: 'door-closed', x1: 125, x2: 125, y1: 300, y2: 350 }] } });
  await gm.post(url).send(place).expect(400);
  expect((await gm.get(path())).body.map.tokens).toHaveLength(0);
  await prisma.map.update({ where: { id: maps[0] }, data: { wallSegments: [] } });
  await gm.post(url).send({ ...place, faces: [[3], []] }).expect(409);
  const results = await Promise.all([gm.post(url).send(place).expect(200), gm.post(url).send(place).expect(200)]);
  expect(results[0].body.tokenIds).toEqual(results[1].body.tokenIds);
  expect((await player.get(path()).expect(200)).body.map.tokens).toEqual([]);
  await gm.post(url).send({ ...place, requestId: randomUUID() }).expect(400);
  const tokenIds = results[0].body.tokenIds.slice(0, 2);
  const reveal = { action: 'visibility', visible: true, tokenIds };
  await player.post(url).send(reveal).expect(403);
  await gm.post(url).send({ ...reveal, tokenIds: [tokenIds[0], randomUUID()] }).expect(409);
  expect((await player.get(path())).body.map.tokens).toHaveLength(0);
  await gm.post(url).send(reveal).expect(200, { count: 2 });
  await gm.post(url).send(reveal).expect(200, { count: 2 });
  expect((await player.get(path())).body.map.tokens.map((t: { id: string }) => t.id)).toEqual(tokenIds);
  const observerMap = (await player.get(path()).expect(200)).body.map;
  expect(observerMap.tokens.every((t: { hp?: unknown }) => t.hp == null)).toBe(true);
  await gm.put(path() + '/tokens/' + tokenIds[0]).send({
    hp: { current: 7, max: 19, temp: 9 }, metadata: { healthReportStyle: 'words' },
  }).expect(200);
  const wounded = (await player.get(path())).body.map.tokens.find((t: { id: string }) => t.id === tokenIds[0]);
  expect(wounded.healthBand).toBe('Badly wounded');
  expect(wounded.hp).toBeUndefined();
  await gm.put(path() + '/tokens/' + tokenIds[0]).send({ obscured: true }).expect(200);
  const unknown = (await player.get(path())).body.map.tokens.find((t: { id: string }) => t.id === tokenIds[0]);
  expect(unknown.healthBand).toBeUndefined();
  expect(unknown.hp).toBeNull();
  await gm.put(path() + '/tokens/' + tokenIds[0]).send({ obscured: false, hp: { current: 4, max: 4, temp: 0 } }).expect(200);
  await gm.post(url).send({ ...reveal, visible: false }).expect(200);
  expect((await player.get(path())).body.map.tokens).toHaveLength(0);
  const tokenId = results[0].body.tokenIds[0];
  await gm.put(path() + '/tokens/' + tokenId).send({ visible: true }).expect(200);
  const projected = (await player.get(path())).body.map.tokens;
  expect(projected.map((t: { id: string }) => t.id)).toEqual([tokenId]);
  expect(JSON.stringify(projected)).not.toContain('Private route');
  await gm.post(url).send({ ...save(), revision: 0, recipe: { ...recipe(), name: 'Revised', members: [row(sources[0], 'creature', '3')] } }).expect(200);
  await gm.post(url).send({ ...save(), revision: 0 }).expect(409);
  await gm.post(url).send({ action: 'delete', id: group, revision: 1 }).expect(200);
  await gm.post(url).send(place).expect(200, results[0].body);
  const placed = readTokens((await prisma.map.findUniqueOrThrow({ where: { id: maps[0] } })).tokens);
  expect(placed).toHaveLength(3);
  expect(placed[0]).toMatchObject({ name: 'Slate warden', creatureTemplateId: sources[0], hp: { current: 4, max: 4 } });
  expect(placed[2]).toMatchObject({ name: 'Hidden surveyor', visible: false, notes: 'Private route' });
});
