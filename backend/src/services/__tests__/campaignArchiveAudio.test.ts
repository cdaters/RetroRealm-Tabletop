/**
 * "Include audio assets" puts a campaign's sound in its archive, and an
 * import plays it again.
 *
 * Sound files are used only by the atmosphere: each time-of-day period's
 * track and the ambient track. The export collected assets from maps,
 * tokens, creatures and templates alone, so the option included nothing
 * while the archive said it had, and an import then cleared every period's
 * track and the ambient one.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-archive-audio-'));
const UPLOAD_DIR = path.join(SCRATCH, 'uploads');
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { importCampaign } from '../campaignImporter';
import { prepareCampaignExport } from '../campaignExporter';
import { prisma, createTestUser, createTestCampaign, cleanupUsers } from '../../__tests__/helpers/db';
import { oggVorbis } from '../../__tests__/helpers/wholeFiles';
import { readZip } from '../../__tests__/helpers/zipFixtures';

const OGG = oggVorbis();

interface Period { name: string; audio: string | null }
interface Vibe { periods: Period[]; atmosphereAudio?: { assetId: string; volume: number; loop: boolean } | null }

let userId: string;
let sourceId: string;
let nightTrackId: string;
let ambientTrackId: string;

async function track(name: string): Promise<string> {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const file = path.join(UPLOAD_DIR, `${name}.ogg`);
  fs.writeFileSync(file, OGG);
  const asset = await prisma.asset.create({
    data: {
      type: 'AUDIO', scope: 'CAMPAIGN', campaignId: sourceId, uploadedById: userId, filename: `${name}.ogg`,
      originalName: `${name}.ogg`, mimeType: 'audio/ogg', fileSize: OGG.length, filePath: file, name,
    },
  });
  return asset.id;
}

/** Export the source campaign to a file and return its path. */
async function exportSource(includeAudio: boolean): Promise<string> {
  const file = path.join(SCRATCH, `export-${includeAudio}.cozyvtt`);
  const prepared = await prepareCampaignExport(sourceId, { userId, isAdmin: false }, { includeAudio });
  await prepared.writeTo(fs.createWriteStream(file));
  return file;
}

async function readManifest(file: string): Promise<{ includesAudio: boolean; assetCount: number }> {
  const entry = (await readZip(file)).find((f) => f.path === 'manifest.json');
  return JSON.parse(entry!.data.toString());
}

beforeAll(async () => {
  userId = (await createTestUser({ displayName: 'Archive Audio' })).id;
  sourceId = (await createTestCampaign(userId, { name: 'Sounds' })).id;
  await prisma.campaignMembership.create({ data: { userId, campaignId: sourceId, role: 'GM', characterIds: [] } });
  nightTrackId = await track('crickets');
  ambientTrackId = await track('rain');
  await prisma.campaignAmbientVoice.create({ data: { campaignId: sourceId, slot: 2, assetId: ambientTrackId,
    volume: 0.4, loop: true, fadeMs: 500, revision: 'source-revision', grant: 'source-grant', startedAt: new Date(), positionMs: 1300 } });
  await prisma.campaign.update({
    where: { id: sourceId },
    data: {
      vibeSettings: {
        enabled: true,
        periods: [
          { name: 'Day', hue: '#ffffff', filter: 'none', audio: null },
          { name: 'Night', hue: '#223366', filter: 'brightness(0.6)', audio: nightTrackId },
        ],
        atmosphereAudio: { assetId: ambientTrackId, volume: 0.3, loop: false },
      },
    },
  });
});

afterAll(async () => {
  await prisma.asset.deleteMany({ where: { uploadedById: userId } });
  await prisma.campaign.deleteMany({ where: { ownerId: userId } });
  await cleanupUsers([userId]);
  await prisma.$disconnect();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

describe('a campaign exported with audio', () => {
  it('carries its period and ambient tracks, and says so', async () => {
    const manifest = await readManifest(await exportSource(true));
    expect(manifest).toMatchObject({ includesAudio: true, assetCount: 2 });
  });

  it('remaps the period tracks and prepares the imported music and layers at rest', async () => {
    const result = await importCampaign(await exportSource(true), userId);

    const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: result.campaignId }, include: { assets: true } });
    const tracks = campaign.assets.filter((a) => a.type === 'AUDIO');
    expect(tracks.map((a) => a.originalName).sort()).toEqual(['crickets.ogg', 'rain.ogg']);
    const byName = Object.fromEntries(tracks.map((a) => [a.originalName, a.id]));
    const layers = await prisma.campaignAmbientVoice.findMany({ where: { campaignId: result.campaignId } });
    expect(layers).toHaveLength(1);
    expect(layers[0]).toMatchObject({ slot: 2, assetId: byName['rain.ogg'], startedAt: null, positionMs: 0, volume: 0.4, fadeMs: 500 });
    expect(layers[0].grant).not.toBe('source-grant');
    const vibe = campaign.vibeSettings as unknown as Vibe;
    expect(vibe.periods.map((p) => [p.name, p.audio])).toEqual([['Day', null], ['Night', byName['crickets.ogg']]]);
    expect(vibe.atmosphereAudio).toMatchObject({ assetId: byName['rain.ogg'], volume: 0.3, loop: false, paused: true, startedAt: null });
    expect(result.warnings).toEqual([]);
  });
});

describe('a campaign exported without audio', () => {
  it('carries no tracks, and says so', async () => {
    const manifest = await readManifest(await exportSource(false));
    expect(manifest).toMatchObject({ includesAudio: false, assetCount: 0 });
  });

  it('imports with no tracks, since it has none to name, and says so', async () => {
    const result = await importCampaign(await exportSource(false), userId);

    const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: result.campaignId } });
    const vibe = campaign.vibeSettings as unknown as Vibe;
    expect(vibe.periods.map((p) => p.audio)).toEqual([null, null]);
    expect(vibe.atmosphereAudio ?? null).toBeNull();
    expect(result.warnings).toEqual([
      "The archive holds no track for the atmosphere's Night period, so it has none. Export with Include audio assets ticked to bring tracks across.",
      'The archive holds no file for the ambient track, so none is playing. Export with Include audio assets ticked to bring it across.',
    ]);
  });
});

it('transfers map sounds as private files with fresh grants and held playback', async () => {
  const map = await prisma.map.create({ data: { campaignId: sourceId, name: 'Chapel', width: 5, height: 4, imageUrl: '', baseLayerUrl: '', annotations: [], tokens: [] } });
  const sourceKey = randomUUID(), grant = randomUUID();
  const zonePoints = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 2 }];
  await prisma.mapSoundEmitter.create({ data: { mapId: map.id, sourceKey, assetId: ambientTrackId, name: 'Beyond the door', column: 2, row: 1,
    radiusFeet: 25, zonePoints, spirit: true, dampenWalls: false, volume: 0.4, loop: true, enabled: true, windowSeconds: 15,
    revision: randomUUID(), grant, startedAt: new Date() } });
  const cueKey = randomUUID();
  await prisma.campaignSoundCue.create({ data: { campaignId: sourceId, cueKey, assetId: ambientTrackId,
    name:'Bell', category:'Signals', tags:['dusk'], favorite:true, volume:0.4, windowSeconds:15,
    revision:randomUUID(), grant:randomUUID(), startedAt:new Date(), endsAt:new Date(Date.now()+15000) } });
  const sceneKey = randomUUID();
  await prisma.mapSoundscape.create({ data: { sceneKey,mapId:map.id,name:'Vespers',revision:randomUUID(),
    mix:{master:0.8,effect:'mist',music:{assetId:ambientTrackId,volume:0.5,playing:true,loop:true},layers:[],sources:[]} } });
  const file = await exportSource(true);
  const entry = (await readZip(file)).find(row => row.path === 'campaign.json')!;
  expect(entry.data.toString()).not.toContain(grant);
  const result = await importCampaign(file, userId);
  const copy = await prisma.mapSoundEmitter.findFirstOrThrow({ where: { map: { campaignId: result.campaignId } }, include: { asset: true } });
  expect(copy).toMatchObject({ sourceKey, name: 'Beyond the door', column: 2, row: 1, radiusFeet: 25, zonePoints, spirit: true, dampenWalls: false,
    startedAt: null, enabled: true, asset: { scope: 'USER', uploadedById: userId } });
  const cue = await prisma.campaignSoundCue.findFirstOrThrow({ where:{campaignId:result.campaignId,cueKey} });
  expect(cue).toMatchObject({assetId:copy.assetId,category:'Signals',tags:['dusk'],favorite:true,startedAt:null,endsAt:null,grant:null});
  const scene=await prisma.mapSoundscape.findFirstOrThrow({where:{mapId:copy.mapId,sceneKey}});
  expect(scene.mix).toMatchObject({effect:'mist',music:{assetId:copy.assetId,playing:true}});
  expect(copy.mapId).not.toBe(map.id); expect(copy.assetId).not.toBe(ambientTrackId); expect(copy.grant).not.toBe(grant);
  await prisma.asset.delete({ where: { id: ambientTrackId } });
  expect(await prisma.mapSoundEmitter.count({ where: { mapId: map.id } })).toBe(0);
});
