import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';
import { createIsolatedSchema, type IsolatedSchema } from '../../__tests__/helpers/isolatedSchema';
import { contentManifestSchema } from '../../game-systems/shadowdark/contentSchema';

const packs = contentManifestSchema.parse(JSON.parse(readFileSync(resolve(__dirname, '../../../../Examples/ShadowdarkRegistry/manifest.json'), 'utf8'))).packs;
const base = process.env.DATABASE_URL;
let schema: IsolatedSchema;
let admin: request.Agent;
let gm: request.Agent;
let campaign: string;

beforeAll(async () => {
  schema = createIsolatedSchema('shadowdark_library_test');
  process.env.DATABASE_URL = schema.url;
  const { createTestApp } = require('../../__tests__/helpers/test-app') as typeof import('../../__tests__/helpers/test-app');
  const { createTestUser, createTestCampaign, TEST_PASSWORD, prisma } = require('../../__tests__/helpers/db') as typeof import('../../__tests__/helpers/db');
  const app = createTestApp();
  const account = await createTestUser({ role: 'ADMIN' });
  const master = await createTestUser();
  campaign = (await createTestCampaign(master.id, { gameSystem: 'SHADOWDARK' })).id;
  await prisma.campaignMembership.create({ data: { campaignId: campaign, userId: master.id, role: 'GM' } });
  admin = request.agent(app);
  gm = request.agent(app);
  await admin.post('/api/auth/login').send({ email: account.email, password: TEST_PASSWORD }).expect(200);
  await gm.post('/api/auth/login').send({ email: master.email, password: TEST_PASSWORD }).expect(200);
}, 30_000);

afterAll(() => {
  process.env.DATABASE_URL = base;
  schema?.drop();
});

it('previews, installs atomically, rejects conflicts, and restricts campaign choices to shared sources', async () => {
  const url = '/api/admin/shadowdark-library';
  const listing = async () => (await admin.get(url).expect(200)).body;
  const install = (pack: unknown, revision: string, confirm = true) => admin.post('/api/admin/shadowdark-library/import').send({ pack, revision, confirm });
  const profiles = `/api/campaigns/${campaign}/shadowdark-sources`;
  const original = await listing();
  await gm.get(url).expect(403);
  await install({ ...packs[0], schemaVersion: 99 }, original.revision).expect(400);
  await install({ ...packs[1], dependencies: [{ packId: 'absent', minimumVersion: 1 }] }, original.revision).expect(400);
  await install({ ...packs[0], definitions: [...packs[0].definitions, packs[0].definitions[0]] }, original.revision).expect(400);
  const preview = await install(packs[0], original.revision, false).expect(200);
  expect(preview.body.pack).toMatchObject({ name: packs[0].name, count: 4 });
  expect(await listing()).toEqual(original);
  const races = await Promise.all([install(packs[0], original.revision), install(packs[0], original.revision)]);
  expect(races.map(result => result.status).sort()).toEqual([200, 409]);
  let current = await listing();
  expect(current.packs).toHaveLength(1);
  await install(packs[0], current.revision).expect(409);
  const changed = structuredClone(packs[0]);
  changed.version++;
  changed.definitions[0].name += ' revised';
  await install(changed, current.revision).expect(409);
  changed.definitions[0].revision++;
  await install(changed, current.revision).expect(200);
  expect((await gm.get(profiles).expect(200)).body.packs).toEqual([]);
  current = await listing();
  await gm.put(profiles).send({ revision: current.revision, sources: [changed.id] }).expect(400);
  const policy = (revision: string, shareable: boolean) => admin.put('/api/admin/shadowdark-library/policy').send({ id: changed.id, revision, shareable, personal: shareable });
  await policy(original.revision, true).expect(409);
  await policy(current.revision, true).expect(204);
  const gmListing = (await gm.get(profiles).expect(200)).body;
  expect(gmListing.packs).toEqual([{ id: changed.id, name: changed.name, version: changed.version, available: 0, creatureCount: 0, enabled: false }]);
  await gm.put(profiles).send({ revision: gmListing.revision, sources: [changed.id] }).expect(204);
  current = await listing();
  expect(current.packs[0]).toMatchObject({ campaigns: 1, shareable: true, personal: true });
  await policy(current.revision, false).expect(204);
  expect((await gm.get(profiles).expect(200)).body.packs).toEqual([]);
});

it('imports missing native creature snapshots once, keeps copies independent, and leaves GM records out of character search', async () => {
  const listing = async () => (await admin.get('/api/admin/shadowdark-library').expect(200)).body;
  const source = {
    ...packs[1], id: 'portrait-studio', name: 'Portrait Studio', dependencies: [], definitions: [],
    creatures: [{ id: 'portrait-studio:creature:paint-pot', revision: 1, name: 'Walking paint pot',
      hp: 3, ac: 12, movement: 'near', alignment: 'N', level: 1, attacks: '1 brush +2 (1d4)',
      modifiers: { str: 0, dex: 2, con: 0, int: -1, wis: 1, cha: 0 } }],
  };
  await admin.post('/api/admin/shadowdark-library/import').send({ revision: (await listing()).revision, pack: source, confirm: true }).expect(200);
  await admin.put('/api/admin/shadowdark-library/policy').send({ revision: (await listing()).revision, id: source.id, shareable: true, personal: false }).expect(204);
  const root = `/api/campaigns/${campaign}/creatures`;
  const importPack = (revision: string) => gm.post(`${root}/shadowdark-import`).send({ id: source.id, revision });
  await importPack((await listing()).revision).expect(404);
  await gm.put(`/api/campaigns/${campaign}/shadowdark-sources`).send({ revision: (await listing()).revision, sources: [source.id] }).expect(204);
  const revision = (await listing()).revision;
  const writes = await Promise.all([importPack(revision), importPack(revision)]);
  expect(writes.map(x => x.body.added).sort()).toEqual([0, 1]);
  const rows = (await gm.get(root).query({ source: 'pack:' + source.id, level: '1' }).expect(200)).body.creatures;
  expect(rows).toHaveLength(1);
  const row = rows[0];
  expect(row.statBlock).toMatchObject({ level: 1, ac: 12, hpMax: 3, attributeModifiers: { int: -1 }, actions: [{ name: 'brush', description: '+2 to hit. Damage 1d4.' }] });
  expect((await gm.get(root).query({ source: 'pack:' + source.id, level: '2' }).expect(200)).body.total).toBe(0);
  await gm.put(`${root}/${row.id}`).send({ name: 'Changed' }).expect(403);
  const copy = await gm.post(`${root}/${row.id}/duplicate`).expect(201);
  await gm.put(`${root}/${copy.body.id}`).send({ name: 'Studio copy' }).expect(200);
  const hero = await gm.post('/api/characters').send({ campaignId: campaign, gameSystem: 'SHADOWDARK', name: 'Studio runner', data: { characterName: 'Studio runner' } }).expect(201);
  expect((await gm.get(`/api/characters/${hero.body.character.id}/shadowdark-content`).expect(200)).body.definitions).toEqual([]);
  await gm.put(`/api/campaigns/${campaign}/shadowdark-sources`).send({ revision, sources: [] }).expect(204);
  await gm.get(`${root}/${row.id}`).expect(200);
  await importPack((await listing()).revision).expect(404);
});
