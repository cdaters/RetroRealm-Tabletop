import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { wav } from '../../__tests__/helpers/wholeFiles';

const app = createTestApp();
const gm = request.agent(app), player = request.agent(app), visitor = request.agent(app);
const users: string[] = [];
let campaign: string, asset: string, directory: string, route: string;
beforeAll(async () => {
  for (const agent of [gm, player, visitor]) {
    const member = await createTestUser();
    users.push(member.id);
    await agent.post('/api/auth/login').send({ email: member.email, password: TEST_PASSWORD }).expect(200);
  }
  campaign = (await createTestCampaign(users[0])).id;
  await prisma.campaignMembership.createMany({ data: [
    { campaignId: campaign, userId: users[0], role: 'GM' }, { campaignId: campaign, userId: users[1], role: 'PLAYER' },
  ] });
  directory = await mkdtemp(path.join(tmpdir(), 'ambient-track-'));
  const filePath = path.join(directory, 'wind.wav'), data = wav();
  await writeFile(filePath, data);
  asset = (await prisma.asset.create({ data: { name:'Wind', type:'AUDIO', scope:'USER', uploadedById: users[0],
    originalName:'wind.wav', filename:'wind.wav', filePath, mimeType:'audio/wav', fileSize:data.length } })).id;
  route = '/api/campaigns/' + campaign + '/ambience';
});
afterAll(async () => {
  if (asset) await prisma.asset.deleteMany({ where: { id: asset } });
  if (campaign) await cleanupCampaigns([campaign]);
  await cleanupUsers(users);
  if (directory) await rm(directory, { recursive: true, force: true });
});

it('keeps independent timelines, serializes edits and limits personal media to active playback', async () => {
  const desk = (await gm.get(route)).body;
  await gm.put(route+'/master').send({volume:0.6,revision:desk.masterRevision}).expect(204);
  await gm.put(route+'/master').send({volume:0.2,revision:desk.masterRevision}).expect(409);
  expect((await player.get(route)).body.master).toBe(0.6);
  const play = { action: 'play', assetId: asset, revision: null };
  await player.put(route + '/1').send(play).expect(403);
  await gm.put(route + '/1').send({ ...play, assetId: '2473c98f-f028-41bf-8309-018a08037069' }).expect(404);
  await gm.put(route + '/1').send(play).expect(204);
  await gm.put(route + '/2').send(play).expect(204);
  const [first, second] = (await player.get(route).expect(200)).body.voices;
  expect(first.assetId).toBeUndefined();
  await player.get(first.mediaUrl).set('Range','bytes=0-15').expect(206);
  await visitor.get(first.mediaUrl).expect(403);
  await player.get('/api/assets/audio/' + asset).expect(404);
  const changes = await Promise.all([0.3,0.6].map(volume => gm.put(route+'/1').send({action:'settings',revision:first.revision,volume})));
  expect(changes.map(reply => reply.status).sort()).toEqual([204,409]);
  const [updated, untouched] = (await player.get(route)).body.voices;
  expect(updated.startedAt).toBe(first.startedAt);
  expect(updated.mediaUrl).toBe(first.mediaUrl);
  expect(untouched).toEqual(second);
  await gm.put(route+'/1').send({action:'pause',revision:updated.revision}).expect(204);
  await player.get(first.mediaUrl).expect(404);
  const paused = (await gm.get(route)).body.voices[0];
  expect(paused.startedAt).toBeNull(); expect(paused.positionMs).toBeGreaterThan(0);
  await gm.put(route+'/1').send({action:'resume',revision:paused.revision}).expect(204);
  const resumed = (await player.get(route)).body.voices[0];
  expect(resumed.mediaUrl).not.toBe(first.mediaUrl); expect(resumed.positionMs).toBe(paused.positionMs);
  await gm.put(route+'/1').send({action:'remove',revision:resumed.revision}).expect(204);
  await player.get(resumed.mediaUrl).expect(404);
  await prisma.campaignMembership.updateMany({where:{campaignId:campaign,userId:users[0]},data:{role:'PLAYER'}});
  await player.get(second.mediaUrl).expect(404);
  expect((await player.get(route)).body.voices).toEqual([]);
});
