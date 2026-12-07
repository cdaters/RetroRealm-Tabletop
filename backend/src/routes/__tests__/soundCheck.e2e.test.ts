import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';

const app = createTestApp();
const gm = request.agent(app), player = request.agent(app);
const users: string[] = [];
let campaign: string;
afterAll(async () => {
  if (campaign) await cleanupCampaigns([campaign]);
  await cleanupUsers(users);
});

it('auditions the current map only for the GM, using the nearest authorized listener and the map scale', async () => {
  for (const agent of [gm, player]) {
    const user = await createTestUser();
    users.push(user.id);
    await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD }).expect(200);
  }
  campaign = (await createTestCampaign(users[0])).id;
  await prisma.campaignMembership.createMany({ data: [
    { campaignId: campaign, userId: users[0], role: 'GM' }, { campaignId: campaign, userId: users[1], role: 'PLAYER' },
  ] });
  const scout = { id: 'hero', visible: true, layer: 'token', type: 'player', position: { x: 4, y: 4 }, controlledBy: users[1], size: { width: 1, height: 1 } };
  const companion = { ...scout, id: 'companion', type: 'npc', position: { x: 2, y: 4 } };
  const hidden = { ...scout, id: 'secret', visible: false, position: { x: 0, y: 4 } };
  const wall = { id: randomUUID(), x1: 50, y1: 0, x2: 50, y2: 250, type: 'door-closed' };
  const map = await prisma.map.create({ data: { campaignId: campaign, name: 'Orchard', imageUrl: '', baseLayerUrl: '', annotations: [], width: 5, height: 5, gridSize: 50,
    feetPerSquare: 10, tokens: [scout, companion, hidden], wallSegments: [wall] } });
  await prisma.campaign.update({ where: { id: campaign }, data: { currentMapId: map.id } });
  const route = '/api/campaigns/' + campaign + '/ambience/sound-check';
  const source = { mapId: map.id, column: 1, row: 1, radiusFeet: 40, spirit: false, dampenWalls: true, playerId: users[1] };
  await player.post(route).send(source).expect(403);
  await gm.post(route).send(source).expect(200, { gain: 0.25 });
  await gm.post(route).send({ ...source, dampenWalls: false }).expect(200, { gain: 0.5 });
  await gm.post(route).send({ ...source, playerId: null }).expect(200, { gain: 0 });
  await gm.post(route).send({ ...source, spirit: true }).expect(200, { gain: 0 });
  await gm.post(route).send({ ...source, playerId: randomUUID() }).expect(404);
  await gm.post(route).send({ ...source, mapId: randomUUID() }).expect(409);
  await gm.post(route).send({ ...source, column: 6 }).expect(400);
  await prisma.map.update({ where: { id: map.id }, data: { wallSegments: [{ ...wall, type: 'door-open' }] } });
  await gm.post(route).send(source).expect(200, { gain: 0.5 });
  expect(await prisma.campaignAmbientVoice.count({ where: { campaignId: campaign } })).toBe(0);
});
