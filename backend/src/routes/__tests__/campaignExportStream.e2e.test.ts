/**
 * Campaign export, streamed.
 *
 * The export built the whole archive in memory and then sent it, holding it
 * twice at the end, inside a backend whose container has 512 MB for every
 * table. One export of a campaign with a few large maps could end the
 * server, and nothing checked its size against the limit an import would
 * accept. The archive now goes to the response as it is made, after a check
 * of the files it would hold.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-export-stream-'));
const UPLOAD_DIR = path.join(SCRATCH, 'uploads');
process.env.UPLOAD_DIR = UPLOAD_DIR;

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { readZip, zipBuffer } from '../../__tests__/helpers/zipFixtures';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { prisma as appPrisma } from '../../config/database';
import logger from '../../utils/logger';

const MB = 1024 * 1024;
const app = createTestApp();
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

let gmId: string;
let campaignId: string;
let cookie: string;
let agent: ReturnType<typeof request.agent>;
let server: http.Server;
let port: number;

/** A picture of `bytes` on disk, recorded as `recordedBytes`, used as the map's. */
async function mapWithPicture(name: string, bytes: number, recordedBytes = bytes, type: 'MAP' | 'AUDIO' = 'MAP') {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const file = path.join(UPLOAD_DIR, `${name}.png`);
  const out = fs.createWriteStream(file);
  out.write(PNG_SIGNATURE);
  // Random, as a real picture's bytes are as good as: one block repeated at
  // a distance deflate cannot see across, so the archive is as large as the file.
  const chunk = crypto.randomBytes(MB);
  for (let left = bytes - PNG_SIGNATURE.length; left > 0; left -= MB) out.write(left >= MB ? chunk : chunk.subarray(0, left));
  await new Promise<void>((resolve) => out.end(() => resolve()));
  const asset = await prisma.asset.create({
    data: {
      type, scope: 'CAMPAIGN', campaignId, uploadedById: gmId, filename: `${name}.png`, originalName: `${name}.png`,
      mimeType: 'image/png', fileSize: recordedBytes, filePath: file, name,
    },
  });
  const address = `/api/assets/maps/${asset.id}`;
  await prisma.map.create({
    data: { campaignId, name, imageUrl: address, baseLayerUrl: address, width: 10, height: 10, gridSize: 50, annotations: [], tokens: [] },
  });
}

beforeAll(async () => {
  const gm = await createTestUser({ displayName: 'Export Stream GM' });
  gmId = gm.id;
  campaignId = (await createTestCampaign(gmId, { name: 'Big Maps' })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  agent = request.agent(app);
  const login = await agent.post('/api/auth/login').send({ email: gm.email, password: TEST_PASSWORD });
  expect(login.status).toBe(200);
  cookie = (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  jest.restoreAllMocks();
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.asset.deleteMany({ where: { campaignId } });
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.campaign.deleteMany({ where: { ownerId: gmId } });
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

/** GET the export over a real socket, calling `onFirstChunk` when its first bytes arrive. */
function exportOverSocket(onFirstChunk: () => void, query = ''): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: `/api/campaigns/${campaignId}/export${query}`, headers: { Cookie: cookie } }, (res) => {
        const chunks: Buffer[] = [];
        let first = true;
        res.on('data', (chunk: Buffer) => {
          if (first) {
            first = false;
            onFirstChunk();
          }
          chunks.push(chunk);
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
        res.on('error', reject);
      })
      .on('error', reject);
  });
}

describe('a campaign export', () => {
  it('starts arriving before the archive is finished', async () => {
    await mapWithPicture('Large Keep', 40 * MB);
    // The exporter logs this once the whole archive has been written.
    const info = jest.spyOn(logger, 'info');
    const finished = () => info.mock.calls.some((call) => (call as unknown[])[0] === 'Campaign exported');
    let finishedAtFirstChunk: boolean | undefined;

    const res = await exportOverSocket(() => {
      finishedAtFirstChunk = finished();
    });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toBe('attachment; filename="Big_Maps-export.cozyvtt"');
    expect(finishedAtFirstChunk).toBe(false);
    expect(finished()).toBe(true);
    // And it is a whole archive, picture included.
    const entries = await readZip(res.body as Buffer);
    expect(entries.map((e) => e.path)).toEqual(expect.arrayContaining(['manifest.json', 'campaign.json', 'maps/map-0.json']));
    const picture = entries.find((e) => e.path.startsWith('assets/') && e.path.endsWith('.png'));
    expect(picture?.uncompressedSize).toBe(40 * MB);
    // Pictures are stored as they are, so the archive is the size the check
    // before it counted; the campaign's data is compressed.
    expect(picture?.compressionMethod).toBe(0);
    expect(entries.find((e) => e.path === 'campaign.json')?.compressionMethod).toBe(8);
  }, 60_000);

  it('restores an interrupted round-clock campaign with a fresh encounter marker and a separate fuel budget', async () => {
    const original = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    const marker = crypto.randomUUID();
    try {
      await prisma.campaign.update({ where: { id: campaignId }, data: {
        gameSystem: 'SHADOWDARK', soloWorkspaceEnabled: true, roundLights: true,
        lightRound: 7, lightEncounter: marker, lightEncounterRound: 2,
      } });
      const clock = await prisma.lightClock.create({ data: { campaignId, remainingMs: 0, remainingRounds: 3, shared: true } });
      const light = { id: crypto.randomUUID(), x: 50, y: 50, brightRadius: 2, dimRadius: 2, color: '#ffcc66', enabled: true,
        management: { name: 'Workshop lamp', tokenId: null, plane: 'token', revision: 4, fuel: {
          durationMs: 3600000, durationRounds: 10, remainingMs: 0, remainingRounds: 0, reusable: true, clockId: clock.id,
        } } };
      await prisma.map.create({ data: { campaignId, name: 'Workshop', imageUrl: '', baseLayerUrl: '', width: 10, height: 10,
        gridSize: 50, annotations: [], tokens: [], lights: [light] } });
      const archive = await exportOverSocket(() => {});
      expect(archive.status).toBe(200);
      const imported = await agent.post('/api/campaigns/import').attach('file', archive.body, 'workshop.cozyvtt').expect(201);
      const id = imported.body.campaignId;
      const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id } });
      expect(campaign).toMatchObject({ roundLights: true, soloWorkspaceEnabled: true, lightRound: 7, lightEncounterRound: 2 });
      expect(campaign.lightEncounter).toEqual(expect.any(String));
      expect(campaign.lightEncounter).not.toBe(marker);
      const restored = await prisma.lightClock.findFirstOrThrow({ where: { campaignId: id } });
      expect(restored).toMatchObject({ remainingRounds: 3, remainingMs: 0, deadline: null, roundPaused: false, shared: true });
      expect(restored.id).not.toBe(clock.id);
      const map = await prisma.map.findFirstOrThrow({ where: { campaignId: id } });
      expect(map.lights).toEqual([expect.objectContaining({ management: expect.objectContaining({
        fuel: expect.objectContaining({ clockId: restored.id, durationRounds: 10 }),
      }) })]);
    } finally {
      await prisma.campaign.update({ where: { id: campaignId }, data: {
        gameSystem: original.gameSystem, soloWorkspaceEnabled: original.soloWorkspaceEnabled, roundLights: original.roundLights,
        lightRound: original.lightRound, lightEncounter: original.lightEncounter, lightEncounterRound: original.lightEncounterRound,
      } });
    }
  });

  it.each([false, true])('restores two dropped lamps sharing one clock on different maps (round mode %s)', async roundMode => {
    const original = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    try {
      await prisma.campaign.update({ where: { id: campaignId }, data: {
        gameSystem: 'SHADOWDARK', roundLights: roundMode, soloWorkspaceEnabled: roundMode,
      } });
      const clock = await prisma.lightClock.create({ data: { campaignId, shared: true, remainingMs: roundMode ? 0 : 155000,
        ...(roundMode && { remainingRounds: 4 }) } });
      const originalItems: string[] = [];
      for (const name of ['Upper floor', 'Lower floor']) {
        const sourceId = crypto.randomUUID(), itemId = crypto.randomUUID();
        originalItems.push(itemId);
        const light = { id: sourceId, x: 50, y: 50, brightRadius: 2, dimRadius: 2, color: '#ffcc66', enabled: true,
          management: { name: 'Workshop lamp', tokenId: null, plane: 'token', revision: 4, inventoryItem: true,
            fuel: { durationMs: 3600000, remainingMs: 0, reusable: true, clockId: clock.id,
              ...(roundMode && {durationRounds: 10, remainingRounds: 0}) } } };
        const map = await prisma.map.create({ data: { campaignId, name, imageUrl: '', baseLayerUrl: '', width: 10,
          height: 10, gridSize: 50, annotations: [], tokens: [], lights: [light] } });
        await prisma.gearLightItem.create({ data: { sourceId, mapId: map.id, itemId, kind: 'lantern', item: {
          itemId, quantity: 1, name: 'Workshop lamp', notes: 'Brass handle', equipment: {
            schemaVersion: 1, packId: 'workshop', packVersion: 1, source: 'Workshop', attribution: 'Synthetic',
            definition: { id: 'workshop:equipment:lamp', name: 'Workshop lamp', revision: 1, category: 'equipment',
              slots: 1, capability: 'light-source', lightKind: 'lantern' },
          },
        } } });
      }
      const ordinary = await exportOverSocket(() => {});
      const maps = (await readZip(ordinary.body)).filter(e => e.path.startsWith('maps/'));
      expect(maps.length).toBe(2);
      const empty = await agent.post('/api/campaigns/import').attach('file', ordinary.body, 'ordinary.cozyvtt').expect(201);
      expect(await prisma.gearLightItem.count({ where: { map: {campaignId: empty.body.campaignId} } })).toBe(0);
      const archive = await exportOverSocket(() => {}, '?includeDroppedLights=true');
      expect(archive.status).toBe(200);
      const imported = await agent.post('/api/campaigns/import').attach('file', archive.body, 'equipment.cozyvtt').expect(201);
      const destination = imported.body.campaignId;
      const floor = await prisma.gearLightItem.findMany({ where: { map: {campaignId: destination} }, include: {map: true} });
      expect(floor).toHaveLength(2);
      expect(new Set(floor.map(row => row.itemId)).size).toBe(2);
      const clocks = await prisma.lightClock.findMany({ where: {campaignId: destination} });
      expect(clocks).toHaveLength(1);
      expect(clocks[0]).toMatchObject({ remainingMs: roundMode ? 0 : 155000, remainingRounds: roundMode ? 4 : null,
        deadline: null, shared: true });
      expect(clocks[0].id).not.toBe(clock.id);
      for (const row of floor) {
        expect(originalItems).not.toContain(row.itemId);
        expect(row.characterId).toBeNull();
        expect(row.item).toMatchObject({ itemId: row.itemId, notes: 'Brass handle', quantity: 1 });
        expect(row.map.lights).toEqual([expect.objectContaining({ id: row.sourceId, management: expect.objectContaining({
          inventoryItem: true, tokenId: null, fuel: expect.objectContaining({clockId: clocks[0].id}),
        }) })]);
      }
      expect(await prisma.gearLightItem.count({where:{itemId:{in:originalItems}}})).toBe(2);
    } finally {
      await prisma.campaign.update({ where: { id: campaignId }, data: { gameSystem: original.gameSystem,
        roundLights: original.roundLights, soloWorkspaceEnabled: original.soloWorkspaceEnabled } });
    }
  });

  it('restores local encounter definitions and replays a removed creature without respawning it', async () => {
    const creature = await prisma.creatureTemplate.create({ data: { campaignId, name: 'Clock guard', statBlock: { ac: 12, hpMax: 4, speed: 'near',
      abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } } } });
    const template = await prisma.tokenTemplate.create({ data: { campaignId, name: 'Bell', type: 'npc' } });
    const member = { quantity: '1', name: '', offset: { x: 0, y: 0 }, hidden: true };
    const group = await prisma.encounterGroup.create({ data: { campaignId, name: 'Bell watch', description: 'GM notes', revision: 2,
      members: [{ ...member, kind: 'creature', sourceId: creature.id }, { ...member, kind: 'template', sourceId: template.id }] } });
    const survivor = crypto.randomUUID(), removed = crypto.randomUUID(), requestId = crypto.randomUUID(), digest = 'a'.repeat(64);
    const map = await prisma.map.create({ data: { campaignId, name: 'Bell yard', imageUrl: '', baseLayerUrl: '', gridSize: 50,
      width: 10, height: 10, tokens: [{ id: survivor, type: 'npc', name: 'Clock guard', layer: 'token', visible: false,
        position: { x: 2, y: 2 }, creatureTemplateId: creature.id }], annotations: [] } });
    await prisma.encounterPlacement.create({ data: { mapId: map.id, requestId, digest, tokenIds: [survivor, removed] } });
    const ordinary = await exportOverSocket(() => {});
    const settings = (await readZip(ordinary.body)).find(e => e.path === 'campaign.json')!;
    expect(JSON.parse(settings.data.toString())).not.toHaveProperty('encounters');
    const archive = await exportOverSocket(() => {}, '?includeEncounters=true');
    expect(archive.status).toBe(200);
    const restored = await agent.post('/api/campaigns/import').attach('file', archive.body, 'encounters.cozyvtt').expect(201);
    const destination = restored.body.campaignId as string;
    const localMap = await prisma.map.findFirstOrThrow({ where: { campaignId: destination } });
    const localCreature = await prisma.creatureTemplate.findFirstOrThrow({ where: { campaignId: destination } });
    const localTemplate = await prisma.tokenTemplate.findFirstOrThrow({ where: { campaignId: destination } });
    const localGroup = await prisma.encounterGroup.findFirstOrThrow({ where: { campaignId: destination } });
    expect(localGroup).toMatchObject({ revision: 2, members: [
      expect.objectContaining({ sourceId: localCreature.id }), expect.objectContaining({ sourceId: localTemplate.id }),
    ] });
    expect(localGroup.id).not.toBe(group.id);
    expect(localCreature.id).not.toBe(creature.id);
    expect(localTemplate.id).not.toBe(template.id);
    const path = '/api/campaigns/' + destination + '/maps/' + localMap.id + '/encounters';
    const command = { action: 'place', id: group.id, anchor: { x: 0, y: 0 }, faces: [[], []], requestId, digest };
    const replay = await agent.post(path).send(command).expect(200);
    expect(replay.body.tokenIds).toHaveLength(2);
    expect(replay.body.tokenIds).not.toContain(survivor);
    expect(replay.body.tokenIds).not.toContain(removed);
    expect((await agent.post(path).send(command).expect(200)).body).toEqual(replay.body);
    await agent.post(path).send({ ...command, digest: 'b'.repeat(64) }).expect(409);
    expect((await prisma.map.findUniqueOrThrow({ where: { id: localMap.id } })).tokens).toEqual([
      expect.objectContaining({ id: replay.body.tokenIds[0], visible: false, creatureTemplateId: localCreature.id }),
    ]);
    expect((await prisma.encounterPlacement.findFirstOrThrow({ where: { mapId: map.id } })).tokenIds).toEqual([survivor, removed]);
    // A valid ZIP with a missing member source must roll back the entire new campaign.
    const files = Object.fromEntries((await readZip(archive.body)).map(entry => [entry.path, entry.data.toString()]));
    delete files['creatures/creatures.json'];
    const count = await prisma.campaign.count({ where: { ownerId: gmId } });
    await agent.post('/api/campaigns/import').attach('file', await zipBuffer(files), 'incomplete.cozyvtt').expect(400);
    expect(await prisma.campaign.count({ where: { ownerId: gmId } })).toBe(count);
  });

  it('restores all award receipts with independent historical recipients and never pays twice', async () => {
    const original = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    await prisma.campaign.update({ where: { id: campaignId }, data: { gameSystem: 'SHADOWDARK' } });
    try {
      const character = crypto.randomUUID(), requestId = crypto.randomUUID(), digest = 'c'.repeat(64);
      const coins = { gp: 2, sp: 1, cp: 0 };
      const summary = { parcel: 'Copper reward', shares: [{ id: character, name: 'Keeper', coins, xp: 1,
        items: [{ name: 'Key', quantity: 1, source: 'workshop:equipment:key', revision: 1 }] }], remainder: coins };
      const date = new Date('2025-03-04T07:13:00.000Z');
      await prisma.treasureAward.createMany({ data: [requestId, crypto.randomUUID()].map(id => ({
        campaignId, requestId: id, digest, createdAt: date, summary,
      })) });
      const ordinary = await exportOverSocket(() => {});
      const settings = (await readZip(ordinary.body)).find(e => e.path === 'campaign.json')!;
      expect(JSON.parse(settings.data.toString())).not.toHaveProperty('awardHistory');
      const archive = await exportOverSocket(() => {}, '?includeAwardHistory=true');
      expect(archive.status).toBe(200);
      const files = Object.fromEntries((await readZip(archive.body)).map(e => [e.path, e.data.toString()]));
      expect(files['campaign.json']).not.toContain(character);
      expect(JSON.parse(files['manifest.json']).awardReceiptCount).toBe(2);
      const destination = (await agent.post('/api/campaigns/import').attach('file', archive.body, 'ledger.cozyvtt').expect(201)).body.campaignId;
      const stored = await prisma.treasureAward.findMany({ where: { campaignId: destination } });
      expect(stored).toHaveLength(2);
      const command = { action: 'award', id: crypto.randomUUID(), revision: 0, recipients: [character], remainderTo: null,
        itemRecipients: [character], xpOverride: null, requestId, digest };
      const url = '/api/campaigns/' + destination + '/treasure-parcels';
      const response = (await agent.post(url).send(command).expect(200)).body;
      const recipient = response.summary.shares[0].id;
      expect(recipient).not.toBe(character);
      expect(files['campaign.json']).not.toContain(recipient);
      for (const row of stored) expect(row).toMatchObject({ digest, createdAt: date, summary: {
        ...summary, shares: [{ ...summary.shares[0], id: recipient }],
      } });
      await agent.post(url).send({ ...command, digest: 'd'.repeat(64) }).expect(409);
      expect(await prisma.character.count({ where: { campaignId: destination } })).toBe(0);
      expect(await prisma.awardedMagicItem.count({ where: { campaignId: destination } })).toBe(0);
      const manifest = JSON.parse(files['manifest.json']);
      files['manifest.json'] = JSON.stringify({ ...manifest, awardReceiptCount: 1 });
      const before = await prisma.campaign.count({ where: { ownerId: gmId } });
      await agent.post('/api/campaigns/import').attach('file', await zipBuffer(files), 'mismatch.cozyvtt').expect(400);
      expect(await prisma.campaign.count({ where: { ownerId: gmId } })).toBe(before);
    } finally {
      await prisma.campaign.update({ where: { id: campaignId }, data: { gameSystem: original.gameSystem } });
    }
  });

  it('stages private inventory until its GM chooses an eligible owner and applies it only once', async () => {
    const before = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    await prisma.campaign.update({ where: { id: campaignId }, data: { gameSystem: 'SHADOWDARK' } });
    const itemId = crypto.randomUUID();
    const data = { characterName: 'Lantern keeper', inventory: [{ itemId, name: 'Key', quantity: 1 }], coins: { cp: 3 } };
    const sheet = await prisma.character.create({ data: { campaignId, gameSystem: 'SHADOWDARK', userId: gmId, name: data.characterName, data } });
    try {
      await prisma.awardedMagicItem.create({ data: { campaignId, characterId: sheet.id, itemId, publicName: 'Key',
        identifiedName: 'Ward key', properties: 'Secret inscription', identified: false, maxCharges: 3, remaining: 0,
        recharge: '', consumable: false, requiresEquipped: false } });
      const archive = await exportOverSocket(() => {}, '?includeParty=true');
      expect(archive.status).toBe(200);
      const files = Object.fromEntries((await readZip(archive.body)).map(e => [e.path, e.data.toString()]));
      for (const source of [sheet.id, itemId, gmId]) expect(files['campaign.json']).not.toContain(source);
      const destination = (await agent.post('/api/campaigns/import').attach('file',archive.body,'party.cozyvtt').expect(201)).body.campaignId;
      const root = '/api/campaigns/'+destination+'/party-recovery';
      const review = (await agent.get(root).expect(200)).body;
      expect(JSON.stringify(review)).not.toContain('Secret inscription');
      expect(review.entries).toHaveLength(1);
      expect(await prisma.character.count({ where: { campaignId: destination } })).toBe(0);
      const url = root+'/'+review.entries[0].id;
      await agent.post(url).send({ action: 'create', ownerId: crypto.randomUUID(), controllers: [] }).expect(409);
      const command = { action: 'create', ownerId: gmId, controllers: [] };
      await agent.post(url).send(command).expect(204);
      await agent.post(url).send(command).expect(204);
      await agent.post(url).send({ action: 'exclude' }).expect(409);
      const sheets = await prisma.character.findMany({ where: { campaignId: destination }, include: { awardedMagicItems: true } });
      expect(sheets).toHaveLength(1);
      const copy = sheets[0].awardedMagicItems[0];
      expect(copy).toMatchObject({ properties: 'Secret inscription', identified: false, remaining: 0, maxCharges: 3 });
      expect(copy.itemId).not.toBe(itemId);
      expect(sheets[0].data).toMatchObject({ inventory: [{ itemId: copy.itemId }], coins: { cp: 3 } });
      expect((await agent.get(root)).body.entries).toEqual([]);
      expect((await prisma.character.findUniqueOrThrow({ where: { id: sheet.id } })).data).toEqual(data);
    } finally {
      await prisma.character.delete({ where: { id: sheet.id } });
      await prisma.campaign.update({ where: { id: campaignId }, data: { gameSystem: before.gameSystem } });
    }
  });

  it('recovers private rooms, related locations, spent floor magic and unshared discovery drafts', async () => {
    const map = await prisma.map.create({ data: { campaignId, name:'Watch room', tokens:[],annotations:[],width:10,height:10,gridSize:50,imageUrl:'',baseLayerUrl:'' } });
    const details = { description:'',readAloud:'The door is ajar.',notes:'',hazards:'',traps:'',secrets:'The third bell',encounters:'',
      treasure:'',status:'visited',document:null,artworkId:null,relatedIds:[] };
    const neighbor = await prisma.mapLocation.create({data:{ mapId:map.id,number:2,title:'Vault',x:40,y:50,details }});
    const discovery = {title:'Door',text:'A sound came from beyond.'};
    const room = await prisma.mapLocation.create({data:{mapId:map.id,number:1,title:'Watch',x:10,y:20,
      published:discovery,details:{...details,relatedIds:[neighbor.id]}}});
    const itemId = crypto.randomUUID();
    await prisma.awardedMagicItem.create({data:{itemId,campaignId,locationId:room.id,publicName:'Brass bead',identifiedName:'Bell bead',
      properties:'Rings once.',identified:true,remaining:0,maxCharges:2,recharge:'',requiresEquipped:false,consumable:false,
      droppedInventory:{itemId,name:'Bell bead',quantity:1,equipped:false}}});
    try {
      const zip=await exportOverSocket(()=>{},'?includePrivateRooms=true');
      expect(zip.status).toBe(200);
      const files=Object.fromEntries((await readZip(zip.body)).map(e=>[e.path,e.data.toString()]));
      for(const id of [map.id,neighbor.id,room.id,itemId]) expect(files['campaign.json']).not.toContain(id);
      const imported=await agent.post('/api/campaigns/import').attach('file',zip.body,'rooms.cozyvtt').expect(201);
      const target=imported.body.campaignId;
      const restored=await prisma.mapLocation.findMany({where:{map:{campaignId:target}},orderBy:{number:'asc'}});
      expect(restored).toHaveLength(2);
      expect(restored[0]).toMatchObject({published:null,recoveredDiscovery:discovery,details:{...details,relatedIds:[restored[1].id]}});
      const drop=await prisma.awardedMagicItem.findFirstOrThrow({where:{campaignId:target}});
      expect(drop).toMatchObject({locationId:restored[0].id,characterId:null,remaining:0,identified:true,droppedInventory:{itemId:drop.itemId,quantity:1}});
      expect(drop.itemId).not.toBe(itemId);
      const settings=JSON.parse(files['campaign.json']);
      settings.privateRooms.rooms[0].details.relatedIds=[crypto.randomUUID()];
      files['campaign.json']=JSON.stringify(settings);
      const count=await prisma.mapLocation.count();
      await agent.post('/api/campaigns/import').attach('file',await zipBuffer(files),'missing-room.cozyvtt').expect(400);
      expect(await prisma.mapLocation.count()).toBe(count);
    } finally { await prisma.awardedMagicItem.delete({where:{itemId}}); }
  });

  it('logs the size of the archive it sent', async () => {
    await mapWithPicture('Measured Keep', 3 * MB);
    const info = jest.spyOn(logger, 'info');

    const res = await exportOverSocket(() => {});

    expect(res.status).toBe(200);
    const call = info.mock.calls.map((c) => c as unknown[]).find((c) => c[0] === 'Campaign exported');
    expect(call?.[1]).toMatchObject({ archiveSize: res.body.length });
  }, 60_000);

  // Root reads a file whatever its mode, so the refusal below cannot be set
  // up for it.
  const asAnAccount = process.getuid?.() === 0 ? it.skip : it;
  asAnAccount('ends the download unfinished when a picture cannot be read, and the server carries on', async () => {
    await mapWithPicture('Locked Keep', 2 * MB);
    fs.chmodSync(path.join(UPLOAD_DIR, 'Locked Keep.png'), 0o000);
    const failed = jest.spyOn(logger, 'error');
    try {
      const ended = await new Promise<string>((resolve) => {
        http
          .get({ host: '127.0.0.1', port, path: `/api/campaigns/${campaignId}/export`, headers: { Cookie: cookie } }, (res) => {
            res.on('data', () => {});
            res.on('end', () => resolve('finished'));
            res.on('aborted', () => resolve('cut off'));
            res.on('error', () => resolve('cut off'));
          })
          .on('error', () => resolve('cut off'));
      });

      expect(ended).toBe('cut off');
      expect(failed.mock.calls.some((call) => (call as unknown[])[0] === 'Campaign export stopped part-way')).toBe(true);
      expect((await agent.get('/api/auth/me')).status).toBe(200);
    } finally {
      fs.chmodSync(path.join(UPLOAD_DIR, 'Locked Keep.png'), 0o600);
    }
  }, 60_000);

  // A download given up part-way must not keep the picture open: an export
  // that is cancelled again and again would use up the process's files.
  (process.platform === 'linux' ? it : it.skip)('closes the picture it was reading when the download is cancelled', async () => {
    await mapWithPicture('Abandoned Keep', 60 * MB);
    const picture = fs.realpathSync(path.join(UPLOAD_DIR, 'Abandoned Keep.png'));
    const handles = () =>
      fs.readdirSync('/proc/self/fd').filter((fd) => {
        try {
          return fs.readlinkSync(`/proc/self/fd/${fd}`) === picture;
        } catch {
          return false;
        }
      }).length;
    const failed = jest.spyOn(logger, 'error');

    await new Promise<void>((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, path: `/api/campaigns/${campaignId}/export`, headers: { Cookie: cookie } }, (res) => {
        let received = 0;
        res.on('data', (chunk: Buffer) => {
          received += chunk.length;
          // Well into the picture, and well short of its end.
          if (received > 5 * MB) {
            req.destroy();
            resolve();
          }
        });
      });
      req.on('error', () => {});
      req.setTimeout(30_000, () => reject(new Error('the export never got going')));
    });
    const stopped = () => failed.mock.calls.some((call) => (call as unknown[])[0] === 'Campaign export stopped part-way');
    for (let tries = 0; tries < 100 && (!stopped() || handles() > 0); tries++) await new Promise((resolve) => setTimeout(resolve, 20));

    expect(stopped()).toBe(true);
    expect(handles()).toBe(0);
  }, 60_000);

  it('keeps memory bounded however large the campaign is', async () => {
    await mapWithPicture('Huge Keep', 150 * MB);
    const before = process.memoryUsage().rss;
    let peak = before;
    const sample = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().rss);
    }, 5);
    let received = 0;
    try {
      await new Promise<void>((resolve, reject) => {
        http
          .get({ host: '127.0.0.1', port, path: `/api/campaigns/${campaignId}/export`, headers: { Cookie: cookie } }, (res) => {
            expect(res.statusCode).toBe(200);
            res.on('data', (chunk: Buffer) => {
              received += chunk.length;
            });
            res.on('end', () => resolve());
            res.on('error', reject);
          })
          .on('error', reject);
      });
    } finally {
      clearInterval(sample);
    }
    expect(received).toBeGreaterThan(150 * MB);
    // Streaming costs about the same however large the campaign: 140 MB or so
    // here, at 150 MB or 300 MB, most of it buffers waiting to be collected in
    // a process that is the client too. Held whole, the archive cost twice its
    // size: 286 MB for this one.
    expect(peak - before).toBeLessThan(200 * MB);
  }, 120_000);

  it('is refused with a clear message when its files add up to more than an archive may hold', async () => {
    // A server whose archive limit is 5 MB; the picture is recorded as 8 MB.
    jest
      .spyOn(appPrisma.systemSettings, 'findFirst')
      .mockResolvedValue({ campaignExportSizeLimit: 5 * MB } as unknown as Awaited<ReturnType<typeof appPrisma.systemSettings.findFirst>>);
    await mapWithPicture('Recorded Large', 1000, 8 * MB);

    const res = await agent.get(`/api/campaigns/${campaignId}/export`);

    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      error: 'Export Too Large',
      message:
        "This campaign's files add up to 8 MB, more than the 5 MB a campaign archive can hold on this server. " +
        'Remove maps or pictures the campaign no longer uses, then export again.',
    });
  });

  it('says to leave out audio when that is what takes it over the limit', async () => {
    jest
      .spyOn(appPrisma.systemSettings, 'findFirst')
      .mockResolvedValue({ campaignExportSizeLimit: 5 * MB } as unknown as Awaited<ReturnType<typeof appPrisma.systemSettings.findFirst>>);
    await mapWithPicture('Small Map', 1000, 2 * MB);
    await mapWithPicture('Battle Music', 1000, 6 * MB, 'AUDIO');

    const res = await agent.get(`/api/campaigns/${campaignId}/export?includeAudio=true`);

    expect(res.status).toBe(422);
    expect(res.body.message).toBe(
      "This campaign's files add up to 8 MB, more than the 5 MB a campaign archive can hold on this server. " +
        'Without audio it is 2 MB: turn off Include audio assets and export again.'
    );
    // And without audio it goes through.
    expect((await agent.get(`/api/campaigns/${campaignId}/export`)).status).toBe(200);
  });
});
