import { randomUUID } from 'node:crypto';
import request from 'supertest';
import sharp from 'sharp';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
let artDirectory: string;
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
  if (artDirectory) await rm(artDirectory, { recursive: true, force: true });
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

it('shows the approved region revision while the GM edits a different draft', async () => {
  const root = '/api/campaigns/' + campaignId;
  const plan = root + '/maps/' + mapId + '/illumination-plan';
  const display = root + '/tabletop';
  const { key } = (await gm.post(display + '/pair').expect(200)).body;
  const frame = async () => (await request(app).get(display + '/view').set('Authorization', 'Bearer ' + key).expect(200)).body.scene;
  const region = {
    id: randomUUID(), name: 'Private courtyard boundary', light: 'daylight',
    points: [{ x: 4, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 4 }, { x: 4, y: 4 }],
  };
  const apply = { action: 'apply', revision: 1, presentationVersion: 0 };
  const original = await frame();
  await gm.put(plan).send({ revision: 0, regions: [region] }).expect(200);
  expect((await frame()).terrain.key).toBe(original.terrain.key);
  await player.put(plan).send(apply).expect(403);
  await gm.put(plan).send(apply).expect(200);
  const lit = await frame();
  expect(lit.tokens.some((token: { name: string }) => token.name === 'GM secret')).toBe(true);
  expect(JSON.stringify(lit)).not.toContain(region.name);
  expect(JSON.stringify(lit)).not.toContain(region.id);
  expect(lit.terrain.key).not.toBe(original.terrain.key);
  await gm.put(plan).send({ revision: 1, regions: [{ ...region, light: 'darkness' }] }).expect(200);
  expect((await frame()).terrain.key).toBe(lit.terrain.key);
  await gm.put(plan).send({ ...apply, presentationVersion: 1 }).expect(409);
  await gm.put(plan).send({ ...apply, revision: 2 }).expect(409);
  const withdrawn = await gm.put(plan).send({ action: 'withdraw', revision: 2, presentationVersion: 1 }).expect(200);
  expect(withdrawn.body.appliedRevision).toBeNull();
  expect((await frame()).terrain.key).toBe(original.terrain.key);
  await gm.put(plan).send({ ...apply, revision: 2, presentationVersion: 2 }).expect(200);
  expect((await frame()).tokens.some((token: { name: string }) => token.name === 'GM secret')).toBe(false);
});

it('clips the approved personal scene to the signed-in player seat and clears it when access changes', async () => {
  const root = '/api/campaigns/' + campaignId;
  const url = root + '/personal-sight';
  const scene = async () => (await player.get(url).expect(200)).body.scene;
  const plan = root + '/maps/' + mapId + '/illumination-plan';
  const draft = (await gm.get(plan).expect(200)).body;
  const region = { id: randomUUID(), name: 'Private split room', light: 'daylight',
    points: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 4 }, { x: 0, y: 4 }] };
  const saved = (await gm.put(plan).send({ revision: draft.revision, regions: [region] }).expect(200)).body;
  const present = (action: string, presentationVersion: number) =>
    gm.put(plan).send({ action, revision: saved.revision, presentationVersion }).expect(200);
  const paired = (await present('apply', saved.presentationVersion ?? 0)).body;
  await request(app).get(url).expect(401);
  expect(await scene()).toBeNull();
  const own = piece('My scout', 1, { type: 'player', controlledBy: playerId });
  const companion = piece('My pony', 10, { controlledBy: playerId });
  const east = piece('East creature', 9);
  const west = piece('West creature', 2);
  const wall = { id: randomUUID(), type: 'wall', x1: 240, y1: 0, x2: 240, y2: 160 };
  await prisma.map.update({ where: { id: mapId }, data: { wallSegments: toJson([wall]), tokens: toJson([own, east, west]) } });
  const active = (await present('apply-with-players', paired.presentationVersion)).body;
  const first = await scene();
  expect(first.tokens.map((t: { name: string }) => t.name)).toEqual(['My scout', 'West creature']);
  expect(JSON.stringify(first)).not.toContain(region.name);
  const pixels = await sharp(Buffer.from(first.terrain.data, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(pixels.data[(100 * pixels.info.width + 380) * 4 + 3]).toBe(0);
  await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson([own, companion, east, west]) } });
  expect((await scene()).tokens.map((t: { name: string }) => t.name)).toContain('East creature');
  await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson([{ ...own, visionEnabled: false }, east]) } });
  expect((await scene()).tokens).toEqual([]);
  await present('apply', active.presentationVersion);
  expect(await scene()).toBeNull();
  await prisma.campaignMembership.updateMany({ where: { campaignId, userId: playerId }, data: { role: 'SPECTATOR' } });
  await player.get(url).expect(403);
});

it('delivers the same personal terrain on the editable map and hides source art across map switches', async () => {
  await prisma.campaignMembership.updateMany({ where: { campaignId, userId: playerId }, data: { role: 'PLAYER' } });
  const root = '/api/campaigns/' + campaignId;
  const mapUrl = root + '/maps/' + mapId;
  artDirectory = await mkdtemp(join(tmpdir(), 'tabletop-map-'));
  const filePath = join(artDirectory, 'floor.png');
  await sharp({ create: { width: 40, height: 20, channels: 3, background: '#486b83' } }).png().toFile(filePath);
  const source = await prisma.asset.create({ data: {
    name: 'Garden floor', filename: 'floor.png', originalName: 'floor.png', fileSize: 1,
    filePath, mimeType: 'image/png', type: 'MAP', scope: 'GLOBAL', uploadedById: gmId,
  } });
  const picture = '/api/assets/maps/' + source.id;
  const secret = { id: randomUUID(), type: 'door-secret', x1: 300, y1: 0, x2: 300, y2: 25 };
  const wall = { id: randomUUID(), type: 'wall', x1: 240, y1: 0, x2: 240, y2: 160 };
  const map = await prisma.map.update({ where: { id: mapId }, data: {
    imageUrl: picture, spiritLayerUrl: picture, baseLayerUrl: '', wallSegments: toJson([wall, secret]),
    tokens: toJson([piece('Mine', 1, { controlledBy: playerId }), piece('Across', 10)]),
  } });
  const other = await prisma.map.create({ data: {
    name: 'Other scene', campaignId, width: map.width, height: map.height, gridSize: map.gridSize,
    imageUrl: picture, baseLayerUrl: picture, tokens: [], annotations: [],
  } });
  const plan = (await gm.get(mapUrl + '/illumination-plan').expect(200)).body;
  const apply = await gm.put(mapUrl + '/illumination-plan').send({
    action: 'apply-with-players', revision: plan.revision, presentationVersion: plan.presentationVersion,
  }).expect(200);
  const view = (await player.get(mapUrl).expect(200)).body.map;
  expect(view.tokens.map((t: {name: string}) => t.name)).toEqual(['Mine']);
  expect(view.wallSegments).toEqual([]);
  for (const response of [view, (await player.get(root).expect(200)).body, (await player.get(root + '/maps').expect(200)).body]) {
    expect(JSON.stringify(response)).not.toContain(source.id);
  }
  expect((await gm.get(mapUrl).expect(200)).body.map.imageUrl).toBe(picture);
  expect((await player.get(mapUrl + '/walls').expect(200)).body.segments).toEqual([]);
  const mine = (await player.get(root + '/personal-sight').expect(200)).body.scene;
  const png = await player.get(view.imageUrl).expect(200).expect('Content-Type', /png/);
  expect(png.body).toEqual(Buffer.from(mine.terrain.data, 'base64'));
  for (const url of [picture, picture + '?v=1', picture + '/thumbnail', '/api/assets/' + source.id + '/download', '/api/assets/' + source.id]) {
    await player.get(url).set('If-None-Match', '"' + source.id + '"').expect(404);
  }
  expect((await player.get('/api/assets?type=MAP').expect(200)).body.assets.map((a: {id: string}) => a.id)).not.toContain(source.id);
  const previewUrl = mapUrl + '/player-preview';
  await player.get(previewUrl).query({ kind: 'party' }).expect(403);
  const preview = (await gm.get(previewUrl).query({ kind: 'player', viewer: playerId }).expect(200)).body;
  expect(preview.tokens).toEqual(view.tokens);
  expect(preview.doors).toEqual(view.wallSegments);
  expect(preview.terrain.data).toBe(mine.terrain.data);
  const tokenPreview = (await gm.get(previewUrl).query({ kind: 'token', viewer: view.tokens[0].id,
    terrain: preview.terrain.key }).expect(200)).body;
  expect(tokenPreview.terrain.key).toBe(preview.terrain.key);
  expect(tokenPreview.terrain.data).toBeUndefined();
  expect((await gm.get(previewUrl).query({ kind: 'token', viewer: '' }).expect(200)).body.tokens).toEqual([]);
  expect((await gm.get(previewUrl).query({ kind: 'party' }).expect(200)).body.terrain.key).toBeTruthy();
  const repeated = await gm.put(mapUrl + '/illumination-plan').send({
    action: 'apply-with-players', revision: plan.revision, presentationVersion: apply.body.presentationVersion,
  }).expect(200);
  const refreshed = (await player.get(mapUrl).expect(200)).body.map;
  expect(refreshed.imageUrl).toBe(view.imageUrl);
  expect(refreshed.commandRevision).toEqual(expect.any(String));
  expect(refreshed.commandRevision).not.toBe(view.commandRevision);
  const move = { position: view.tokens[0].position };
  await player.put(mapUrl + '/tokens/' + view.tokens[0].id).send({ ...move, commandRevision: view.commandRevision }).expect(409);

  await gm.put(mapUrl + '/illumination-plan').send({
    action: 'withdraw', revision: plan.revision, presentationVersion: repeated.body.presentationVersion,
  }).expect(200);
  await player.get(picture).expect(404);
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: other.id } });
  await player.get(view.imageUrl).expect(404);
  await player.get('/api/assets/' + source.id).expect(404);
  const ordinary = (await player.get(root + '/maps/' + other.id).expect(200)).body.map;
  expect(ordinary.imageUrl).toContain('/maps/' + other.id + '/artwork/imageUrl?v=');
  for (const response of [ordinary, (await player.get(root).expect(200)).body, (await player.get(root + '/maps').expect(200)).body]) {
    expect(JSON.stringify(response)).not.toContain(source.id);
  }
  const image = await player.get(ordinary.imageUrl).expect(200).expect('Cache-Control', /no-store/);
  const pixel = await sharp(image.body).extract({ left: 15, top: 10, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  expect([...pixel]).toEqual([72, 107, 131]);
  await player.get(ordinary.imageUrl.replace('/imageUrl?', '/spiritLayerUrl?')).expect(404);
  await player.get(picture).expect(404);
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  await player.get(ordinary.imageUrl).expect(404);
  expect((await player.get(mapUrl).expect(200)).body.map.imageUrl).toContain('/terrain?');
  await prisma.asset.delete({ where: { id: source.id } });
});
