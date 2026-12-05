import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { contentManifestSchema } from '../../game-systems/shadowdark/contentSchema';
import { createContentRegistry } from '../../game-systems/shadowdark/contentRegistry';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser, prisma, TEST_PASSWORD } from '../../__tests__/helpers/db';

const fixtures = resolve(__dirname, '../../../../Examples/ShadowdarkRegistry');
const fixture = () => contentManifestSchema.parse(JSON.parse(readFileSync(join(fixtures, 'manifest.json'), 'utf8')));
const app = createTestApp();
const ancestry = 'glass-marsh:ancestry:reedkin';
const equipment = 'salt-studio:equipment:prism';
const originalPath = process.env.SHADOWDARK_CONTENT_MANIFEST;
const directory = mkdtempSync(join(tmpdir(), 'cozy-shadowdark-browser-'));
const file = join(directory, 'manifest.json');

function publishManifest(manifest: ReturnType<typeof fixture>) {
  writeFileSync(file + '.next', JSON.stringify(manifest));
  renameSync(file + '.next', file);
}

let owner: ReturnType<typeof request.agent>;
let gm: ReturnType<typeof request.agent>;
let player: ReturnType<typeof request.agent>;
let spectator: ReturnType<typeof request.agent>;
let outsider: ReturnType<typeof request.agent>;
let campaignId: string;
let characterId: string;
let watcherId: string;
let templateId: string;
const users: string[] = [];
const draft = {
  characterName: 'Workshop guard', level: 0, stats: { str: 14 }, hp: { current: 4, maximum: 8 }, ac: 13,
  gearCapacityBonus: 2, inventory: [{ name: 'Torch', quantity: 3, slots: 3 }, { name: 'Backpack', quantity: 1, slots: 0 }],
  ancestryAbilities: [{ name: 'Ancestor feature', notes: 'Recorded by the player.' }],
  talents: [{ name: 'Manual talent', notes: 'Keep this.' }], abilities: [{ name: 'Manual class ability' }],
  acquiredFeatures: [{ name: 'Workshop badge' }], languages: 'Common', luckToken: true,
  weapons: 'Hand axe; stats recorded at the table.', armor: 'Leather', shield: 'Wooden shield',
};
const template = (data: unknown) => ({ name: 'Workshop template', gameSystem: 'SHADOWDARK', data });

beforeAll(async () => {
  async function account(label: string) {
    const user = await createTestUser({ displayName: label });
    users.push(user.id);
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD }).expect(200);
    return agent;
  }
  gm = await account('Registry GM');
  owner = await account('Registry Owner');
  player = await account('Registry Player');
  spectator = await account('Registry Spectator');
  outsider = await account('Registry Outsider');
  // Use each account’s own authenticated session.
  const accountId = async (agent: typeof gm) => (await agent.get('/api/auth/me').expect(200)).body.user.id as string;
  const [gmId, ownerId, playerId, spectatorId] = await Promise.all([gm, owner, player, spectator].map(accountId));
  campaignId = (await createTestCampaign(gmId, { gameSystem: 'SHADOWDARK' })).id;
  await prisma.campaignMembership.createMany({ data: [
    { userId: gmId, campaignId, role: 'GM' }, { userId: ownerId, campaignId, role: 'PLAYER' },
    { userId: playerId, campaignId, role: 'PLAYER' }, { userId: spectatorId, campaignId, role: 'SPECTATOR' },
  ] });
  const created = await owner.post('/api/characters').send({ name: draft.characterName, campaignId, gameSystem: 'SHADOWDARK', data: draft }).expect(201);
  characterId = created.body.character.id;
  watcherId = (await prisma.character.create({
    data: { name: 'Watch only', gameSystem: 'SHADOWDARK', userId: spectatorId, campaignId, data: { characterName: 'Watch only' } },
  })).id;
  templateId = (await owner.post('/api/character-templates').send(template(draft)).expect(201)).body.id;
});

afterAll(async () => {
  if (originalPath === undefined) delete process.env.SHADOWDARK_CONTENT_MANIFEST;
  else process.env.SHADOWDARK_CONTENT_MANIFEST = originalPath;
  if (templateId) await prisma.characterTemplate.deleteMany({ where: { createdById: { in: users } } });
  if (campaignId) await cleanupCampaigns([campaignId]);
  await cleanupUsers(users);
  rmSync(directory, { recursive: true, force: true });
});

function withSources() {
  const manifest = fixture();
  manifest.browserShareable = ['glass-marsh', 'salt-studio'];
  manifest.campaigns = { [campaignId]: ['glass-marsh'] };
  process.env.SHADOWDARK_CONTENT_MANIFEST = file;
  publishManifest(manifest);
  return manifest;
}

it('scopes searches to editable records and their saved profile', async () => {
  withSources();
  const found = await owner.get(`/api/characters/${characterId}/shadowdark-content`).query({ category: 'ancestry', q: 'reed' }).expect(200);
  expect(found.body.definitions.map((value: { definition: { id: string } }) => value.definition.id)).toEqual([ancestry]);
  const allowedGm = await gm.get(`/api/characters/${characterId}/shadowdark-content`).expect(200);
  expect(allowedGm.body.definitions.every((value: { packId: string }) => value.packId === 'glass-marsh')).toBe(true);
  const forgedScope = await owner.get(`/api/characters/${characterId}/shadowdark-content`).query({ category: 'equipment', profile: 'personal' }).expect(200);
  expect(forgedScope.body.definitions).toEqual([]);
  await player.get(`/api/characters/${characterId}/shadowdark-content`).expect(403);
  await spectator.get(`/api/characters/${watcherId}/shadowdark-content`).expect(403);
  await outsider.get(`/api/characters/${characterId}/shadowdark-content`).expect(404);
  await player.put(`/api/characters/${characterId}`).send({ data: draft }).expect(403);
  await player.get(`/api/character-templates/${templateId}/shadowdark-content`).expect(403);
  const templateOptions = await owner.get(`/api/character-templates/${templateId}/shadowdark-content`).query({ category: 'equipment' }).expect(200);
  expect(templateOptions.body.definitions).toHaveLength(2);
});

it('rechecks a selection at save and preserves exact manual values through revision changes', async () => {
  const manifest = withSources();
  const registry = createContentRegistry(manifest);
  const [snapshot, forbidden] = registry.select('personal', [ancestry, equipment]);
  const savedDraft = { ...draft, contentSelections: [snapshot] };
  const intent = (choice: typeof snapshot) => [{ id: choice.definition.id, revision: choice.definition.revision }];
  await owner.put(`/api/characters/${characterId}`).send({ data: { ...draft, contentSelections: [forbidden], contentChoices: intent(forbidden) } }).expect(400);
  const saved = await owner.put(`/api/characters/${characterId}`).send({ data: { ...savedDraft, contentChoices: intent(snapshot) } }).expect(200);
  expect(saved.body.character.data).toMatchObject(savedDraft);
  expect(saved.body.character.data).not.toHaveProperty('contentChoices');
  manifest.packs[0].definitions[0].revision++;
  publishManifest(manifest);
  expect((await owner.get(`/api/characters/${characterId}/shadowdark-content`).expect(200)).body.status).toEqual([{ id: ancestry, state: 'different' }]);
  await owner.put(`/api/characters/${characterId}`).send({ data: { ...savedDraft, contentChoices: intent(snapshot) } }).expect(400);
  manifest.campaigns![campaignId] = [];
  publishManifest(manifest);
  expect((await owner.get(`/api/characters/${characterId}/shadowdark-content`).expect(200)).body.status).toEqual([{ id: ancestry, state: 'disabled' }]);
  manifest.packs.shift();
  publishManifest(manifest);
  expect((await owner.get(`/api/characters/${characterId}/shadowdark-content`).expect(200)).body.status).toEqual([{ id: ancestry, state: 'unavailable' }]);
  const reopened = await owner.get(`/api/characters/${characterId}`).expect(200);
  expect(reopened.body.character.data).toMatchObject(savedDraft);
  await owner.put(`/api/characters/${characterId}`).send({ data: { ...savedDraft, notes: 'Manual edit while unavailable' } }).expect(200);
});

it('excludes private sources from browser discovery and new publication but retains imported history', async () => {
  const manifest = withSources();
  manifest.browserShareable = ['glass-marsh'];
  publishManifest(manifest);
  const [privateSnapshot, shared] = createContentRegistry(manifest).select('personal', [equipment, ancestry]);
  const visible = await owner.get(`/api/character-templates/${templateId}/shadowdark-content`).expect(200);
  expect(JSON.stringify(visible.body)).not.toContain('salt-studio');
  await owner.post('/api/character-templates').send(template({ ...draft, contentSelections: [privateSnapshot] })).expect(400);
  const published = await owner.put(`/api/character-templates/${templateId}`).send({
    data: { ...draft, contentSelections: [shared], contentChoices: [{ id: ancestry, revision: 1 }] },
  }).expect(200);
  const copied = await player.post('/api/characters').send({ ...template(published.body.data), name: 'Copied worksheet' }).expect(201);
  expect(copied.body.character.data.contentSelections).toEqual([shared]);

  // A template already published before the browser policy may still be edited.
  await prisma.characterTemplate.update({
    where: { id: templateId }, data: { data: { ...draft, contentSelections: [privateSnapshot] } as Prisma.InputJsonValue },
  });
  await owner.put(`/api/character-templates/${templateId}`).send({ data: { ...draft, contentSelections: [privateSnapshot] } }).expect(200);
});

it('preserves scoped equipment through template copying and rejects stale, unversioned and unauthorized saves', async () => {
  const manifest = withSources();
  const [snapshot] = createContentRegistry(manifest).select('personal', [equipment]);
  const itemId = '82c16a73-df9a-4b33-bae3-053655862576';
  const row = { name: 'Old lamp', notes: 'Family mark', quantity: 3, slots: 0, itemId, equipped: false, equipment: snapshot };
  const inventoryChoices = [{ itemId, id: equipment, revision: snapshot.definition.revision }];
  const data = { ...draft, inventory: [row] };
  const url = `/api/character-templates/${templateId}`;
  const revision = (await owner.get(url).expect(200)).body.updatedAt;
  const saved = await owner.put(url).send({ updatedAt: revision, data: { ...data, inventoryChoices } }).expect(200);
  expect(saved.body.data).toEqual(data);
  await owner.put(url).send({ data: draft }).expect(409);
  await owner.put(url).send({ updatedAt: revision, data: draft }).expect(409);
  const copy = (await player.post('/api/characters').send({ ...template(saved.body.data), name: 'Copied gear' }).expect(201)).body.character;
  const copyUrl = `/api/characters/${copy.id}`;
  const changed = { ...copy.data, inventory: [{ ...row, quantity: 1, equipped: true }] };
  await player.put(copyUrl).send({ updatedAt: copy.updatedAt, data: changed }).expect(200);
  await player.put(copyUrl).send({ updatedAt: copy.updatedAt, data: draft }).expect(409);
  await player.put(copyUrl).send({ data: draft }).expect(409);
  expect((await owner.get(url)).body.data.inventory).toEqual([row]);
  const character = (await owner.get(`/api/characters/${characterId}`)).body.character;
  await owner.put(`/api/characters/${characterId}`).send({ updatedAt: character.updatedAt, data: { ...data, inventoryChoices } }).expect(400);
  manifest.browserShareable = ['glass-marsh'];
  publishManifest(manifest);
  await owner.post('/api/character-templates').send(template(data)).expect(400);
});
