import { randomUUID } from 'node:crypto';
import request from 'supertest';
import sharp from 'sharp';
import { createTestApp } from '../../__tests__/helpers/test-app';
import {
  prisma,
  createTestUser,
  createTestCampaign,
  cleanupUsers,
  cleanupCampaigns,
  TEST_PASSWORD,
} from '../../__tests__/helpers/db';
import { toJson } from '../../utils/prisma-json';

const app = createTestApp();
const gm = request.agent(app),
  player = request.agent(app);
let campaignId: string, gmId: string, playerId: string, mapId: string;
function piece(name: string, x: number, extra: Record<string, unknown> = {}) {
  return {
    id: randomUUID(),
    name,
    position: { x, y: 1 },
    size: { width: 1, height: 1 },
    layer: 'token',
    type: 'npc',
    visible: true,
    imageUrl: '',
    conditions: [],
    rotation: 0,
    metadata: {},
    ...extra,
  };
}
beforeAll(async () => {
  const suffix = randomUUID();
  const owner = await createTestUser({ email: 'gm-' + suffix + '@example.test', displayName: 'Keeper' });
  const member = await createTestUser({ email: 'p-' + suffix + '@example.test', displayName: 'Viewer' });
  gmId = owner.id;
  playerId = member.id;
  campaignId = (await createTestCampaign(gmId, { name: 'Glassworks' })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  const map = await prisma.map.create({
    data: {
      campaignId,
      name: 'Workshop',
      width: 12,
      height: 4,
      gridSize: 40,
      imageUrl: '',
      baseLayerUrl: '',
      annotations: [],
      fogEnabled: false,
      lightingEnabled: true,
      globalIllumination: false,
      tokens: toJson([
        piece('Near guide', 1, { type: 'player', sightRadius: 2 }),
        piece('Far guide', 10, { type: 'player', sightRadius: 2 }),
        piece('Unknown', 10, { obscured: true }),
        piece('GM secret', 6, { notes: 'private note' }),
        piece('Invisible', 1, { visible: false }),
      ]),
    },
  });
  mapId = map.id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  for (const [agent, email] of [
    [gm, owner.email],
    [player, member.email],
  ] as const)
    expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
});
afterAll(async () => {
  await prisma.campaign.updateMany({ where: { id: campaignId }, data: { currentMapId: null } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});
it('limits a revocable screen to the presented campaign and redacts hidden pixels and identities on the server', async () => {
  const root = '/api/campaigns/' + campaignId + '/tabletop';
  expect((await player.post(root + '/pair')).status).toBe(403);
  const {
    body: { key },
  } = await gm.post(root + '/pair').expect(200);
  const auth = 'Bearer ' + key;
  await request(app)
    .get(root + '/view')
    .expect(401);
  await request(app)
    .get('/api/campaigns/' + randomUUID() + '/tabletop/view')
    .set('Authorization', auth)
    .expect(401);
  await request(app)
    .put(root + '/camera')
    .set('Authorization', auth)
    .send({})
    .expect(401);
  const { body } = await request(app)
    .get(root + '/view')
    .set('Authorization', auth)
    .expect(200);
  expect(body.scene.tokens.map((t: { name: string }) => t.name)).toEqual(['Near guide', 'Far guide', '']);
  expect(JSON.stringify(body)).not.toMatch(/private note|GM secret|Unknown|Invisible/);
  const { data, info } = await sharp(Buffer.from(body.scene.terrain.data, 'base64'))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const alpha = (x: number, y: number) => data[(y * info.width + x) * info.channels + 3];
  expect(alpha(60, 100)).toBe(255);
  expect(alpha(260, 100)).toBe(0);
  expect(alpha(420, 100)).toBe(255);
  const next = await request(app)
    .get(root + '/view')
    .query({ terrain: body.scene.terrain.key })
    .set('Authorization', auth)
    .expect(200);
  expect(next.body.scene.terrain.data).toBeUndefined();
  await gm
    .put(root + '/camera')
    .send({ mapId, x: 0.25, y: 0.6, zoom: 2, follow: false })
    .expect(204);
  expect(
    (
      await request(app)
        .get(root + '/view')
        .set('Authorization', auth)
    ).body.camera.x,
  ).toBe(0.25);
  await gm.post(root + '/pair').expect(200);
  await request(app)
    .get(root + '/view')
    .set('Authorization', auth)
    .expect(401);
  await gm.delete(root + '/pair').expect(204);
});
