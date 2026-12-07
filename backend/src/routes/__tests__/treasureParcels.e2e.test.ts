import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupCampaigns, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';

const app = createTestApp();
const gm = request.agent(app), player = request.agent(app);
const users: string[] = [], campaigns: string[] = [];
const path = (n = 0) => '/api/campaigns/' + campaigns[n] + '/treasure-parcels';
const parcel = { name: 'Etched silver', locationId: null, encounterId: null, contents: { notes: 'Hidden payment',
  quality: 'fabulous', coins: { gp: 3, sp: 8, cp: 11 }, items: [{ kind: 'valuable', name: 'Wax seal', notes: 'Copper', count: 1 }] } };

beforeAll(async () => {
  const a = await createTestUser(), b = await createTestUser();
  users.push(a.id, b.id);
  for (const gameSystem of ['SHADOWDARK', 'HORROR_D100'] as const) {
    const c = await createTestCampaign(a.id, { gameSystem });
    campaigns.push(c.id);
    await prisma.campaignMembership.createMany({ data: [{ campaignId: c.id, userId: a.id, role: 'GM' }, { campaignId: c.id, userId: b.id, role: 'PLAYER' }] });
  }
  await gm.post('/api/auth/login').send({ email: a.email, password: TEST_PASSWORD }).expect(200);
  await player.post('/api/auth/login').send({ email: b.email, password: TEST_PASSWORD }).expect(200);
});
afterAll(async () => { await cleanupCampaigns(campaigns); await cleanupUsers(users); });

it('keeps parcels private and conserves coin counts without dividing the XP', async () => {
  const id = randomUUID(), save = { action: 'save', id, revision: null, parcel };
  await player.get(path()).expect(403);
  await player.post(path()).send(save).expect(403);
  await gm.post(path()).send(save).expect(200);
  const review = { action: 'review', id, revision: 0, recipients: 3, xpOverride: null };
  const split = (await gm.post(path()).send(review).expect(200)).body;
  expect(split).toEqual({ recipients: 3, each: { gp: 1, sp: 2, cp: 3 }, unassigned: { gp: 0, sp: 2, cp: 2 },
    copperValue: 391, xpEach: 3, items: parcel.contents.items });
  expect((await gm.post(path()).send({ ...review, xpOverride: 0 }).expect(200)).body.xpEach).toBe(0);
  await gm.post(path()).send({ ...review, recipients: 0 }).expect(400);
  await gm.post(path(1)).send(review).expect(409);
  expect((await gm.get(path(1))).body.treasureParcels).toEqual([]);
  await gm.post(path()).send({ ...save, revision: 0 }).expect(200);
  await gm.post(path()).send({ ...save, revision: 0 }).expect(409);
  await gm.post(path()).send({ ...save, revision: 1, parcel: { ...parcel, locationId: randomUUID() } }).expect(400);
  await gm.post(path()).send({ ...save, revision: 1, parcel: { ...parcel, encounterId: randomUUID() } }).expect(400);
  await gm.post(path()).send({ action: 'delete', id, revision: 1 }).expect(200);
});
it('keeps other systems free of automatic Shadowdark currency valuation or XP', async () => {
  const id = randomUUID();
  await gm.post(path(1)).send({ action: 'save', revision: null, id, parcel }).expect(200);
  const reply = await gm.post(path(1)).send({ action: 'review', id, recipients: 1, revision: 0, xpOverride: 10 }).expect(200);
  expect(reply.body).toMatchObject({ xpEach: null, copperValue: null });
});

it('reviews and commits the whole party once, preserving existing items and rejecting stale or foreign sheets', async () => {
  const [owner, member] = users;
  const [campaignId] = campaigns;
  const id = randomUUID();
  const keptItem = { name: 'Kept lamp', itemId: randomUUID(), quantity: 1, slots: 1, equipped: true };
  const [a,b] = await Promise.all([owner, member].map((userId, i) => prisma.character.create({ data: {
    name: 'Smith ' + i, campaignId, userId, gameSystem: 'SHADOWDARK',
    data: { characterName: 'Smith ' + i, xp: 2, coins: { gp: 0, cp: 1, sp: 0 }, inventory: [keptItem], legacyField: 'preserved' },
  } })));
  await gm.post(path()).send({ action: 'save', id, revision: null, parcel }).expect(200);
  const plan = { action: 'preview-award', id, revision: 0, recipients: [a.id, b.id], remainderTo: b.id,
    itemRecipients: [a.id], xpOverride: null };
  await player.post(path()).send(plan).expect(403);
  await gm.post(path(1)).send(plan).expect(403);
  await gm.post(path()).send({ ...plan, recipients: [a.id,a.id] }).expect(400);
  await gm.post(path()).send({ ...plan, itemRecipients: [randomUUID()] }).expect(400);
  const preview = (await gm.post(path()).send(plan).expect(200)).body;
  const apply = { ...plan, action: 'award', requestId: randomUUID(), digest: preview.digest };
  await prisma.character.update({ where: { id: b.id }, data: { name: 'New Smith' } });
  await gm.post(path()).send(apply).expect(409);
  expect(await prisma.treasureAward.count({ where: { campaignId } })).toBe(0);
  expect((await prisma.character.findUniqueOrThrow({ where: { id: a.id } })).data).toEqual(a.data);
  const fresh = (await gm.post(path()).send(plan).expect(200)).body;
  const confirmed = { ...apply, digest: fresh.digest };
  await Promise.all([gm.post(path()).send(confirmed).expect(200), gm.post(path()).send(confirmed).expect(200)]);
  expect(await prisma.treasureAward.count({ where: { campaignId } })).toBe(1);
  const one = (await prisma.character.findUniqueOrThrow({ where: { id: a.id } })).data as { inventory: { itemId: string }[] };
  const two = (await prisma.character.findUniqueOrThrow({ where: { id: b.id } })).data;
  expect(one).toMatchObject({ coins: { gp: 1, sp: 4, cp: 6 }, xp: 5, legacyField: 'preserved' });
  expect(one.inventory).toHaveLength(2);
  expect(one.inventory[0]).toEqual(keptItem);
  expect(one.inventory[1]).toMatchObject({ name: 'Wax seal', quantity: 1, itemId: expect.any(String) });
  expect(one.inventory[1].itemId).not.toEqual(keptItem.itemId);
  expect(two).toMatchObject({ coins: { gp: 2, sp: 4, cp: 7 }, xp: 5, inventory: [keptItem] });
  await gm.post(path()).send({ action: 'delete', id, revision: 0 }).expect(200);
  await gm.post(path()).send(confirmed).expect(200, fresh);
  expect((await gm.get(path())).body.treasureAwards[0].summary.shares).toHaveLength(2);
});

it('refuses an unavailable equipment definition or a sheet limit before changing any recipient', async () => {
  const [campaignId] = campaigns;
  const a = await prisma.character.create({ data: { campaignId, userId: users[0], name: 'Full purse', gameSystem: 'SHADOWDARK',
    data: { characterName: 'Full purse', xp: 999999 } } });
  const id = randomUUID();
  const prepared = { ...parcel, contents: { ...parcel.contents, items: [{ ...parcel.contents.items[0], kind: 'equipment',
    source: { id: 'furnace:equipment:missing', revision: 1 } }] } };
  await gm.post(path()).send({ action: 'save', id, revision: null, parcel: prepared }).expect(200);
  const plan = { action: 'preview-award', id, revision: 0, recipients: [a.id], remainderTo: null, itemRecipients: [a.id], xpOverride: null };
  expect((await gm.post(path()).send(plan).expect(409)).body.message).toMatch(/source is unavailable/);
  expect((await gm.post(path()).send({ ...plan, itemRecipients: [null] }).expect(409)).body.message).toMatch(/sheet limits/);
  expect((await prisma.character.findUniqueOrThrow({ where: { id: a.id } })).data).toEqual(a.data);
});

it('grants an authorized structured equipment snapshot and preserves an existing row with the same name', async () => {
  const [campaignId] = campaigns;
  const definition = { id: 'copper-lab:equipment:taper', name: 'Copper taper', category: 'equipment',
    revision: 1, slots: 1, lightKind: 'torch', capability: 'light-source' };
  const pack = { schemaVersion: 1, id: 'copper-lab', version: 1, name: 'Copper lab', attribution: 'Synthetic test', definitions: [definition] };
  const id = randomUUID();
  const listing = await gm.get('/api/admin/shadowdark-library');
  // This fixture's GM is an ordinary platform user. Set up the catalog in the
  // test database; the award must still check the receiving campaign policy.
  expect(listing.status).toBe(403);
  const previous = await prisma.shadowdarkLibrary.findUnique({ where: { id: 1 } });
  const manifest = { schemaVersion: 1, packs: [pack], personal: [], browserShareable: ['copper-lab'], campaigns: { [campaignId]: ['copper-lab'] } };
  const revision = randomUUID();
  await prisma.shadowdarkLibrary.upsert({ where: { id: 1 }, create: { id: 1, revision, manifest }, update: { revision, manifest } });
  try {
    const old = { itemId: randomUUID(), name: 'Copper taper', quantity: 1 };
    const sheet = await prisma.character.create({ data: { campaignId, userId: users[1], gameSystem: 'SHADOWDARK',
      name: 'Bearer', data: { characterName: 'Bearer', inventory: [old] } } });
    const line = { kind: 'equipment', count: 2, name: 'Copper taper', notes: '', source: { id: definition.id, revision: 1 } };
    await gm.post(path()).send({ action: 'save', id, revision: null, parcel: { ...parcel, contents: { ...parcel.contents, items: [line] } } }).expect(200);
    const plan = { action: 'preview-award', id, revision: 0, recipients: [sheet.id], remainderTo: null, itemRecipients: [sheet.id], xpOverride: null };
    const { digest } = (await gm.post(path()).send(plan).expect(200)).body;
    await gm.post(path()).send({ ...plan, action: 'award', requestId: randomUUID(), digest }).expect(200);
    const after = (await prisma.character.findUniqueOrThrow({ where: { id: sheet.id } })).data as { inventory: { itemId: string }[] };
    expect(after.inventory).toHaveLength(2);
    expect(after.inventory[0]).toEqual(old);
    expect(after.inventory[1]).toMatchObject({ quantity: 2, equipped: false, equipment: { packId: 'copper-lab', definition } });
    expect(after.inventory[1].itemId).not.toBe(old.itemId);
  } finally {
    if (previous) await prisma.shadowdarkLibrary.update({ where: { id: 1 }, data: { revision: previous.revision, manifest: previous.manifest! } });
    else await prisma.shadowdarkLibrary.deleteMany({ where: { id: 1, revision } });
  }
});

it('awards each magic item separately, keeps GM properties private and rejects oversized grants before writing', async () => {
  const campaignId = campaigns[0];
  const sheet = await prisma.character.create({ data: { name: 'Courier', gameSystem: 'SHADOWDARK',
    campaignId, userId: users[1], data: { characterName: 'Courier', inventory: [] } } });
  const id = randomUUID();
  const line = { kind: 'magic-item', count: 2, name: 'Tin loop', notes: 'Blue enamel', gmProperties: 'Opens a glass lock.' };
  const save = (count: number, revision: number | null) => gm.post(path()).send({
    action: 'save', id, revision, parcel: { ...parcel, contents: { ...parcel.contents, items: [{ ...line, count }] } },
  });
  await save(999999, null).expect(200);
  const plan = { action: 'preview-award', id, revision: 0, recipients: [sheet.id],
    remainderTo: null, itemRecipients: [sheet.id], xpOverride: 0 };
  await gm.post(path()).send(plan).expect(409);
  await save(2, 0).expect(200);
  const preview = (await gm.post(path()).send({ ...plan, revision: 1 }).expect(200)).body;
  expect(preview.summary.shares[0].items).toEqual([{ name: line.name, quantity: 2 }]);
  const confirm = { ...plan, revision: 1, action: 'award', digest: preview.digest, requestId: randomUUID() };
  await gm.post(path()).send(confirm).expect(200);
  await gm.post(path()).send(confirm).expect(200);
  const { character } = (await player.get('/api/characters/' + sheet.id).expect(200)).body;
  expect(character.data.inventory).toHaveLength(2);
  for (const row of character.data.inventory) {
    expect(row).toEqual({ itemId: expect.any(String), name: line.name, notes: line.notes, quantity: 1 });
  }
  expect(character.data.inventory[0].itemId).not.toBe(character.data.inventory[1].itemId);
  expect(JSON.stringify(character)).not.toContain(line.gmProperties);
  expect(JSON.stringify(preview)).not.toContain(line.gmProperties);
  await player.get(path()).expect(403);
  expect((await gm.get(path()).expect(200)).body.treasureParcels.find((p: { id: string }) => p.id === id)
    .contents.items[0].gmProperties).toBe(line.gmProperties);
});

it('keeps private magic state with the physical copy across reveals, activation, retries, transfers and recharge', async () => {
  const campaignId = campaigns[0];
  const makeSheet = (name: string) => prisma.character.create({ data: { name, campaignId, userId: users[1],
    gameSystem: 'SHADOWDARK', data: { characterName: name, ac: 12, inventory: [] } } });
  const a = await makeSheet('Keeper'), b = await makeSheet('Second keeper');
  const line = { kind: 'magic-item', count: 2, name: 'Pewter disc', notes: 'Stamped with a leaf', gmProperties: 'Makes a glass leaf.',
    magic: { identifiedName: 'Leaf press', armorModifier: 2, maxCharges: 2, recharge: 'Have the smith clean it.', requiresEquipped: true, consumable: false } };
  const single = { ...line, name: 'Red bead', count: 1, magic: { ...line.magic, armorAfterIdentification: true, armorModifier: -1, consumable: true, maxCharges: null, recharge: '', requiresEquipped: false } };
  const id = randomUUID();
  await gm.post(path()).send({ action: 'save', revision: null, id, parcel: { ...parcel,
    contents: { ...parcel.contents, items: [line, single] } } }).expect(200);
  const plan = { action: 'preview-award', id, revision: 0, recipients: [a.id], remainderTo: null, itemRecipients: [a.id, a.id], xpOverride: 0 };
  const { digest } = (await gm.post(path()).send(plan).expect(200)).body;
  expect(await prisma.awardedMagicItem.count({ where: { characterId: a.id } })).toBe(0);
  const award = { ...plan, action: 'award', digest, requestId: randomUUID() };
  await gm.post(path()).send(award).expect(200);
  await gm.post(path()).send(award).expect(200);
  await gm.post(path()).send({ action: 'delete', id, revision: 0 }).expect(200);
  const url = (holder: string) => '/api/campaigns/' + campaignId + '/magic-items/' + holder;
  const sheet = async (holder: string) => (await player.get('/api/characters/' + holder).expect(200)).body.character;
  const list = async (holder: string) => (await gm.get(url(holder)).expect(200)).body.items;
  const items = await list(a.id);
  expect(items).toHaveLength(3);
  const first = items.find((i: { publicName: string }) => i.publicName === line.name);
  const bead = items.find((i: { consumable: boolean }) => i.consumable);
  const use = (holder: string, action: string, revision: number, recipient?: string) =>
    gm.post(url(holder)).send({ itemId: first.itemId, action, revision, recipient });
  const armorUrl = (holder: string) => '/api/characters/' + holder + '/equipped-armor';
  const expectArmor = async (holder: string, modifier: number | null) =>
    player.get(armorUrl(holder)).expect(200, { base: 12, modifier, effective: modifier === null ? null : 12 + modifier, review: modifier === null });
  await request(app).get(armorUrl(a.id)).expect(401);
  const outsider = await createTestUser();
  users.push(outsider.id);
  const other = request.agent(app);
  await other.post('/api/auth/login').send({ email: outsider.email, password: TEST_PASSWORD }).expect(200);
  await other.get(armorUrl(a.id)).expect(404);
  const original = await sheet(a.id);
  await expectArmor(a.id, 0);
  expect(JSON.stringify(original)).not.toContain(line.magic.identifiedName);
  expect(JSON.stringify(original)).not.toContain(line.gmProperties);
  await player.get(url(a.id)).expect(403);
  await player.post(url(a.id)).send({ itemId: first.itemId, action: 'identify', revision: 0 }).expect(403);
  await player.put('/api/characters/' + a.id).send({ data: { ...original.data, inventory: [] }, updatedAt: original.updatedAt }).expect(409);
  // A portable sheet copy contains no independent pool of charges.
  const copied = (await player.post('/api/characters').send({ name: 'Paper duplicate', campaignId, gameSystem: 'SHADOWDARK', data: original.data }).expect(201)).body.character;
  expect(await list(copied.id)).toEqual([]);
  await use(copied.id, 'activate', 0).expect(409);
  await use(a.id, 'activate', 0).expect(409);
  await use(a.id, 'equip', 0).expect(204);
  await expectArmor(a.id, 2);
  await expectArmor(copied.id, 0);
  const actOnBead = (action: string, revision: number) => gm.post(url(a.id)).send({ itemId: bead.itemId, action, revision });
  await actOnBead('equip', 0).expect(204);
  await expectArmor(a.id, 2);
  await actOnBead('identify', 1).expect(204);
  await expectArmor(a.id, null);
  await actOnBead('unequip', 2).expect(204);
  await expectArmor(a.id, 2);
  const competing = await Promise.all([use(a.id, 'activate', 1), use(a.id, 'activate', 1)]);
  expect(competing.map(r => r.status).sort()).toEqual([204, 409]);
  await expectArmor(a.id, 2);
  await use(a.id, 'identify', 2).expect(204);
  expect((await sheet(a.id)).data.inventory.find((r: { itemId: string }) => r.itemId === first.itemId))
    .toMatchObject({ name: line.magic.identifiedName, notes: line.notes + '\n\n' + line.gmProperties });
  await use(a.id, 'transfer', 3, copied.id).expect(409);
  await use(a.id, 'transfer', 3, b.id).expect(204);
  await expectArmor(a.id, 0);
  await expectArmor(b.id, 0);
  expect((await list(b.id))[0]).toMatchObject({ itemId: first.itemId, identified: true, remaining: 1, revision: 4 });
  expect((await list(a.id)).find((i: { publicName: string }) => i.publicName === line.name))
    .toMatchObject({ remaining: 2, identified: false });
  await use(b.id, 'activate', 4).expect(409);
  await use(b.id, 'equip', 4).expect(204);
  await use(b.id, 'activate', 5).expect(204);
  await use(b.id, 'activate', 6).expect(409);
  await use(b.id, 'recharge', 6).expect(204);
  expect((await list(b.id))[0].remaining).toBe(2);
  await expectArmor(b.id, 2);
  await actOnBead('equip', 3).expect(204);
  await expectArmor(a.id, -1);
  const consume = { itemId: bead.itemId, action: 'activate', revision: 4 };
  await gm.post(url(a.id)).send(consume).expect(204);
  await gm.post(url(a.id)).send(consume).expect(409);
  await expectArmor(a.id, 0);
  expect((await sheet(b.id)).data.ac).toBe(12);
  expect((await sheet(a.id)).data.inventory).toHaveLength(1);
  const map = await prisma.map.create({ data: { campaignId, name: 'Kiln', width: 8, height: 8, gridSize: 50,
    imageUrl: '', baseLayerUrl: '', tokens: [], annotations: [] } });
  const room = await prisma.mapLocation.create({ data: { mapId: map.id, number: 1, title: 'Gallery', x: 1, y: 1, details: {} } });
  const ground = '/api/campaigns/' + campaignId + '/dropped-magic-items';
  await use(b.id, 'activate', 7).expect(204);
  const drop = { revision: 8, itemId: first.itemId, action: 'drop', locationId: room.id };
  await gm.post(url(b.id)).send({ ...drop, locationId: randomUUID() }).expect(409);
  await gm.post(url(b.id)).send(drop).expect(204);
  await gm.post(url(b.id)).send(drop).expect(409);
  expect((await sheet(b.id)).data.inventory).toEqual([]);
  await player.get(ground).query({ room: room.id }).expect(403);
  const placed = (await gm.get(ground).query({ room: room.id }).expect(200)).body.items;
  expect(placed).toHaveLength(1);
  expect(placed[0]).toMatchObject({ itemId: first.itemId, remaining: 1, revision: 9 });
  await prisma.mapLocation.delete({ where: { id: room.id } });
  expect((await gm.get(ground).query({ room: 'unlinked' }).expect(200)).body.items).toEqual(placed);
  const pickup = { itemId: first.itemId, revision: 9, action: 'pickup' };
  await player.post(url(b.id)).send(pickup).expect(403);
  await gm.post(url(copied.id)).send(pickup).expect(409);
  const pickups = await Promise.all([gm.post(url(a.id)).send(pickup), gm.post(url(b.id)).send(pickup)]);
  expect(pickups.map(r => r.status).sort()).toEqual([204, 409]);
  expect((await gm.get(ground).query({ room: 'unlinked' })).body.items).toEqual([]);
  const recovered = await prisma.awardedMagicItem.findUniqueOrThrow({ where: { itemId: first.itemId } });
  expect(recovered).toMatchObject({ remaining: 1, revision: 10, identified: true, locationId: null, droppedInventory: null });
  expect((await sheet(recovered.characterId!)).data.inventory.find((r: { itemId: string }) => r.itemId === first.itemId))
    .toMatchObject({ name: line.magic.identifiedName, quantity: 1, equipped: false });
});

it('permits GM catalog search only for enabled sources and rechecks the source when awarding', async () => {
  const [campaignId] = campaigns;
  const revision = randomUUID();
  const magicItem = { id: 'prism-lab:magic-item:brass', revision: 1, appearance: 'Brass tile',
    description: 'A scratched tile', properties: 'Reveals a chalk mark.', page: 8,
    policy: { identifiedName: 'Mark prism', requiresEquipped: false, maxCharges: 3, recharge: '', consumable: false } };
  const pack = { schemaVersion: 1, id: 'prism-lab', version: 1, name: 'Prism studio', attribution: 'Original test material',
    definitions: [], magicItems: [magicItem] };
  const manifest = { schemaVersion: 1, packs: [pack], browserShareable: [pack.id], personal: [], campaigns: { [campaignId]: [pack.id] } };
  const previous = await prisma.shadowdarkLibrary.findUnique({ where: { id: 1 } });
  const catalog = '/api/campaigns/' + campaignId + '/magic-item-catalog';
  await prisma.shadowdarkLibrary.upsert({ where: { id: 1 }, create: { id: 1, revision, manifest }, update: { revision, manifest } });
  try {
    await player.get(catalog).expect(403);
    const found = (await gm.get(catalog).query({ q: 'MARK' }).expect(200)).body.items;
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ ...magicItem, source: pack.name });
    const id = randomUUID();
    const sheet = await prisma.character.create({ data: { campaignId, userId: users[1], name: 'Archivist', gameSystem: 'SHADOWDARK', data: { characterName: 'Archivist' } } });
    const line = { kind: 'magic-item', name: magicItem.appearance, count: 1, notes: magicItem.description,
      magicSource: { id: magicItem.id, revision: 1 }, gmProperties: magicItem.properties, magic: magicItem.policy };
    await gm.post(path()).send({ action: 'save', id, revision: null, parcel: { ...parcel, contents: { ...parcel.contents, items: [line] } } }).expect(200);
    const plan = { action: 'preview-award', id, revision: 0, recipients: [sheet.id], remainderTo: null, itemRecipients: [sheet.id], xpOverride: 0 };
    const { digest } = (await gm.post(path()).send(plan).expect(200)).body;
    const confirm = { ...plan, action: 'award', requestId: randomUUID(), digest };
    await prisma.shadowdarkLibrary.update({ where: { id: 1 }, data: { revision: randomUUID(), manifest: { ...manifest, browserShareable: [] } } });
    expect((await gm.get(catalog).expect(200)).body.items).toEqual([]);
    await gm.post(path()).send(confirm).expect(409);
    expect(await prisma.awardedMagicItem.count({ where: { characterId: sheet.id } })).toBe(0);
    await prisma.shadowdarkLibrary.update({ where: { id: 1 }, data: { revision: randomUUID(), manifest } });
    await gm.post(path()).send(confirm).expect(200);
    const awarded = await prisma.awardedMagicItem.findFirstOrThrow({ where: { characterId: sheet.id } });
    expect(awarded.provenance).toMatchObject({ id: magicItem.id, revision: 1, page: 8, attribution: pack.attribution });
    const visible = (await player.get('/api/characters/' + sheet.id).expect(200)).body.character;
    expect(visible.data.inventory[0].name).toBe(magicItem.appearance);
    expect(JSON.stringify(visible)).not.toContain(pack.id);
    expect(JSON.stringify(visible)).not.toContain(magicItem.properties);
  } finally {
    if (previous) await prisma.shadowdarkLibrary.update({ where: { id: 1 }, data: { revision: previous.revision, manifest: previous.manifest! } });
    else await prisma.shadowdarkLibrary.deleteMany({ where: { id: 1 } });
  }
});

it('binds a catalog bonus to the awarded copy and approved base revision for its entire lifetime', async () => {
  const [campaignId] = campaigns;
  const base = { id: 'tools:equipment:hammer', revision: 2, category: 'equipment', name: 'Hammer',
    slots: 1, capability: 'weapon', weapon: { modes: 'melee', damage: '1d6' } };
  const effect = { baseId: base.id, baseRevision: base.revision, bonus: 2 };
  const relic = { id: 'secrets:magic-item:hammer', revision: 3, appearance: 'Hammer', description: 'Brass head', properties: 'Private hallmark',
    policy: { identifiedName: 'Echo', requiresEquipped: true, maxCharges: 2, recharge: '', consumable: false }, weaponEnhancement: effect };
  const packs = [{ schemaVersion: 1, version: 1, name: 'Tools', attribution: 'Workshop', id: 'tools', definitions: [base] },
    { schemaVersion: 1, version: 1, name: 'Secrets', attribution: 'Workshop', id: 'secrets', definitions: [], magicItems: [relic] }];
  const library = (sources: string[]) => ({ schemaVersion: 1, packs, browserShareable: sources, personal: [], campaigns: { [campaignId]: sources } });
  const previous = await prisma.shadowdarkLibrary.findUnique({ where: { id: 1 } });
  const install = async (sources: string[]) => {
    const data = { revision: randomUUID(), manifest: library(sources) };
    await prisma.shadowdarkLibrary.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
  };
  try {
    await install(['secrets']);
    const make = (name: string) => prisma.character.create({ data: { name, campaignId, userId: users[1], gameSystem: 'SHADOWDARK', data: { characterName: name } } });
    const a = await make('Smith'), b = await make('Keeper');
    const line = { kind: 'magic-item', name: 'Hammer', count: 2, notes: '', magic: relic.policy, magicSource: { id: relic.id, revision: 3 } };
    const id = randomUUID();
    const plain = { kind: 'equipment', name: 'Hammer', count: 1, notes: '', source: { id: base.id, revision: 2 } };
    await gm.post(path()).send({ action: 'save', id, revision: null, parcel: { ...parcel, contents: { ...parcel.contents, items: [line, plain] } } }).expect(200);
    const plan = { action: 'preview-award', id, revision: 0, recipients: [a.id], remainderTo: null, itemRecipients: [a.id,a.id], xpOverride: 0 };
    await gm.post(path()).send(plan).expect(409);
    await install(['tools','secrets']);
    const { digest } = (await gm.post(path()).send(plan).expect(200)).body;
    const confirm = { ...plan, action: 'award', requestId: randomUUID(), digest };
    await gm.post(path()).send(confirm).expect(200);
    await gm.post(path()).send(confirm).expect(200);
    const items = await prisma.awardedMagicItem.findMany({ where: { characterId: a.id }, orderBy: { itemId: 'asc' } });
    expect(items).toHaveLength(2);
    const [first,second] = items;
    expect(first.provenance).toMatchObject({ id: relic.id, revision: 3, weaponEnhancement: { ...effect, profile: base.weapon } });
    const sheet = (await player.get('/api/characters/'+a.id).expect(200)).body.character;
    expect(sheet.data.inventory).toHaveLength(3);
    expect(JSON.stringify(sheet)).not.toContain('secrets:');
    expect(JSON.stringify(sheet)).not.toContain('weaponEnhancement');
    expect(sheet.data.inventory.every((r: { equipment: { definition: { id: string } } }) => r.equipment.definition.id === base.id)).toBe(true);
    const plainRow = sheet.data.inventory.find((r: {itemId: string}) => !items.some(i => i.itemId===r.itemId));
    plainRow.equipped = true;
    await player.put('/api/characters/'+a.id).send({ updatedAt: sheet.updatedAt, data: sheet.data }).expect(200);
    const action = (holder: string,itemId: string,op: string,revision: number,more={}) =>
      gm.post('/api/campaigns/'+campaignId+'/magic-items/'+holder).send({itemId,action:op,revision,...more});
    const bonuses = async (holder: string) => (await player.get('/api/characters/'+holder+'/equipped-armor').expect(200)).body.weaponBonuses ?? {};
    await install([]); // Saved physical items retain their reviewed source snapshot.
    await action(a.id,first.itemId,'equip',0).expect(204);
    expect(await bonuses(a.id)).toEqual({ [first.itemId]: 2 });
    await action(a.id,second.itemId,'equip',0).expect(204);
    expect(await bonuses(a.id)).toEqual({ [first.itemId]: 2, [second.itemId]: 2 });
    await action(a.id,first.itemId,'identify',1).expect(204);
    await action(a.id,first.itemId,'activate',2).expect(204);
    await action(a.id,first.itemId,'unequip',3).expect(204);
    expect(await bonuses(a.id)).toEqual({ [second.itemId]: 2 });
    await action(a.id,first.itemId,'transfer',4,{recipient:b.id}).expect(204);
    await action(a.id,first.itemId,'transfer',4,{recipient:b.id}).expect(409);
    expect(await bonuses(b.id)).toEqual({});
    await action(b.id,first.itemId,'equip',5).expect(204);
    const map = await prisma.map.create({ data: { campaignId,name:'Forge',width:8,height:8,gridSize:50,imageUrl:'',baseLayerUrl:'',tokens:[],annotations:[] } });
    const room = await prisma.mapLocation.create({data:{mapId:map.id,number:1,title:'Step',x:1,y:1,details:{}}});
    await action(b.id,first.itemId,'drop',6,{locationId:room.id}).expect(204);
    expect(await bonuses(b.id)).toEqual({});
    await action(a.id,first.itemId,'pickup',7).expect(204);
    await action(a.id,first.itemId,'equip',8).expect(204);
    expect(await bonuses(a.id)).toEqual({ [first.itemId]: 2, [second.itemId]: 2 });
    expect(await prisma.awardedMagicItem.findUnique({where:{itemId:first.itemId}})).toMatchObject({remaining:1,identified:true,characterId:a.id});
  } finally {
    if (previous) await prisma.shadowdarkLibrary.update({where:{id:1},data:{revision:previous.revision,manifest:previous.manifest!}});
    else await prisma.shadowdarkLibrary.deleteMany({where:{id:1}});
  }
});
