import { readFileSync } from 'node:fs';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';

const app = createTestApp();
const gm = request.agent(app);
const player = request.agent(app);
let campaignId: string;
let gmId: string;
let playerId: string;
let url: string;
const document = JSON.parse(readFileSync('../Examples/RandomTables/workshop.json', 'utf8'));

beforeAll(async () => {
  const keeper = await createTestUser({ displayName: 'Keeper' });
  const viewer = await createTestUser({ displayName: 'Viewer' });
  gmId = keeper.id;
  playerId = viewer.id;
  campaignId = (await createTestCampaign(gmId, { name: 'Cistern' })).id;
  url = '/api/campaigns/' + campaignId + '/random-tables';
  await prisma.campaignMembership.createMany({ data: [
    { userId: gmId, campaignId, role: 'GM', characterIds: [] },
    { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
  ] });
  await gm.post('/api/auth/login').send({ email: keeper.email, password: TEST_PASSWORD }).expect(200);
  await player.post('/api/auth/login').send({ email: viewer.email, password: TEST_PASSWORD }).expect(200);
});

afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

it('keeps definitions private and accepts only one concurrent edit of a revision', async () => {
  await request(app).get(url).expect(401);
  await player.get(url).expect(403);
  await player.put(url).send({ revision: 0, document }).expect(403);
  await player.post(url + '/roll').send({ revision: 0, tableId: 'cistern-sounds' }).expect(403);
  const revisions = await Promise.all([
    gm.put(url).send({ revision: 0, document }),
    gm.put(url).send({ revision: 0, document }),
  ]);
  expect(revisions.map(res => res.status).sort()).toEqual([200, 409]);
  const saved = await gm.get(url).expect(200);
  expect(saved.body).toEqual({ revision: 1, document });
  const roll = await gm.post(url + '/roll').send({ revision: 1, tableId: 'cistern-sounds', faces: [[3, 4], [4]] }).expect(200);
  expect(roll.body.steps.map((row: { total: number }) => row.total)).toEqual([7, 4]);
  await gm.post(url + '/roll').send({ revision: 0, tableId: 'cistern-sounds' }).expect(409);
  expect(await prisma.message.count({ where: { campaignId } })).toBe(0);
});

it('reviews selected tables, remaps dependencies and preserves divergent local copies', async () => {
  const target = await createTestCampaign(gmId, { name: 'Receiving workshop' });
  const dest = '/api/campaigns/' + target.id + '/random-tables';
  try {
    await prisma.campaignMembership.create({ data: { campaignId: target.id, userId: gmId, role: 'GM', characterIds: [] } });
    const metadata = { title: 'Workshop', version: 1, author: 'Keeper', attribution: 'Synthetic' };
    const cmd = { action: 'export', selected: ['cistern-sounds'], metadata };
    await request(app).post(url + '/collection').send(cmd).expect(401);
    await player.post(url + '/collection').send(cmd).expect(403);
    const unrelated = { ...document.tables[1], id: 'personal-notes' };
    const source = await gm.get(url).expect(200);
    await gm.put(url).send({ revision: source.body.revision, document: { version: 1, tables: [...document.tables, unrelated] } }).expect(200);
    const { file } = (await gm.post(url + '/collection').send(cmd).expect(200)).body;
    expect(file.document.tables.map((t: { id: string }) => t.id)).toEqual(['cistern-sounds', 'workshop-detail']);
    const renamed = await gm.post(url + '/collection').send({ ...cmd, metadata: { ...metadata, title: 'Renamed' } }).expect(200);
    expect(renamed.body.file.collectionId).toBe(file.collectionId);
    const preview = () => gm.post(dest + '/collection').send({ action: 'preview', file, selected: cmd.selected });
    await gm.post(dest + '/collection').send({ action: 'preview', file: { ...file, metadata: { ...metadata, version: 9 } } }).expect(400);
    const first = (await preview().expect(200)).body;
    expect(first.resources.map((r: { dependency: boolean }) => r.dependency)).toEqual([false, true]);
    expect((await gm.get(dest).expect(200)).body.revision).toBe(0);
    // A native table can use the same original ID as an incoming table.
    await gm.put(dest).send({ revision: 0, document: { version: 1, tables: [document.tables[1]] } }).expect(200);
    await gm.put(dest).send({ revision: first.revision, document: first.combined }).expect(409);
    const plan = (await preview().expect(200)).body;
    await gm.put(dest).send({ revision: plan.revision, document: plan.combined }).expect(200);
    expect(plan.combined.tables).toHaveLength(3);
    const roll = await gm.post(dest + '/roll').send({ revision: 2, tableId: plan.resources[0].localId, faces: [[3, 4], [4]] }).expect(200);
    expect(roll.body.steps).toHaveLength(2);
    const duplicate = (await preview().expect(200)).body;
    expect(duplicate.resources.map((r: { status: string }) => r.status)).toEqual(['present', 'present']);
    expect(duplicate.combined).toBeNull();
    const edited = structuredClone(plan.combined);
    edited.tables[2].name = 'Local revision';
    await gm.put(dest).send({ revision: 2, document: edited }).expect(200);
    const conflict = (await preview().expect(200)).body;
    expect(conflict.resources[1].status).toBe('conflict');
    expect(conflict.combined).toBeNull();
    expect((await gm.get(dest).expect(200)).body.document).toEqual(edited);
    const exportKey = async (key: string) => (await gm.post(url + '/collection').send({ ...cmd, key }).expect(200)).body.file;
    const named = await exportKey('workshop');
    expect(named.formatVersion).toBe(2);
    expect((await exportKey('copper')).collectionId).not.toBe(named.collectionId);
    expect((await exportKey('workshop')).collectionId).toBe(named.collectionId);
    const namedPlan = (await gm.post(dest + '/collection').send({ action: 'preview', file: named }).expect(200)).body;
    expect(namedPlan.resources[1].localId).toBe(plan.resources[1].localId);
    expect(namedPlan.resources[1].current.name).toBe('Local revision');
    expect(namedPlan.resources[1].incoming.name).toBe('Workshop details');
    const resolve = (revision: number, use: 'incoming' | 'local') => gm.post(dest + '/collection').send({
      action: 'preview', file: named, review: { revision, decisions: [{ id: 'workshop-detail', use }] },
    });
    await resolve(2, 'incoming').expect(400);
    const keep = (await resolve(3, 'local').expect(200)).body;
    expect(keep.problem).toBeNull();
    expect(keep.combined).toBeNull();
    const take = (await resolve(3, 'incoming').expect(200)).body;
    expect(take.combined.tables).toHaveLength(3);
    expect((await gm.get(dest).expect(200)).body.document).toEqual(edited);
    await gm.put(dest).send({ revision: take.revision, document: take.combined }).expect(200);
    expect((await preview().expect(200)).body.resources[1].status).toBe('present');

  } finally { await cleanupCampaigns([target.id]); }
});
