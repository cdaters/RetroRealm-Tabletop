import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { type Asset, type Prisma } from '@prisma/client';
import type { Server } from 'socket.io';
import { prisma } from '../config/database';
import { inBackground } from '../utils/backgroundWork';
import { readJsonObject } from '../utils/prisma-json';
import { storedFilePath } from '../utils/storedPath';
import { vibePeriodAudioAssetId } from '../utils/vibeAudio';
import { findVibePeriod, normalizeVibeSettings } from '../utils/vibe-presets';
import { maySelect } from './campaignAudioAccess';

async function finishMusic(campaignId: string, now: Date) {
  return prisma.$transaction(async tx => {
    const [campaign] = await tx.$queryRaw<{currentVibe: string | null; vibeSettings: Prisma.JsonValue}[]>`SELECT "currentVibe", "vibeSettings"
      FROM "Campaign" WHERE id=${campaignId} AND "musicEndsAt" <= ${now} FOR UPDATE`;
    if (!campaign) return;
    const settings = readJsonObject(campaign.vibeSettings);
    const prior = readJsonObject(settings?.atmosphereAudio as Prisma.JsonValue);
    const period = campaign.currentVibe && findVibePeriod(normalizeVibeSettings(campaign.vibeSettings), campaign.currentVibe);
    const id = period ? vibePeriodAudioAssetId(period.audio) : null;
    let assetId: string | null = null;
    if (id) {
      const [gm] = await tx.$queryRaw<{userId: string}[]>`SELECT "userId" FROM "CampaignMembership"
        WHERE "campaignId"=${campaignId} AND role='GM' ORDER BY "userId" LIMIT 1 FOR SHARE`;
      const [asset] = await tx.$queryRaw<Asset[]>`SELECT * FROM "Asset" WHERE id=${id} FOR SHARE`;
      if (gm && asset && maySelect(asset, campaignId, gm.userId) &&
          (await stat(storedFilePath(asset.filePath)).catch(() => null))?.isFile()) assetId = id;
    }
    const track = { assetId, volume: typeof prior?.volume === 'number' ? prior.volume : 0.5, loop: true,
      paused: false, startedAt: now.getTime(), positionMs: 0, revision: randomUUID() };
    await tx.campaign.update({where: {id: campaignId}, data: { musicEndsAt: null,
      vibeSettings: {...settings, atmosphereAudio: assetId ? track : null} as Prisma.InputJsonObject }});
    return {...track, audioUrl: assetId ? '/api/assets/audio/' + assetId : null, timestamp: now.toISOString()};
  });
}

export async function finishElapsedAudio(io: Server, now = new Date()) {
  const [music, layers] = await Promise.all([
    prisma.campaign.findMany({where: {musicEndsAt: {lte: now}}, select: {id: true}, orderBy: {musicEndsAt: 'asc'}, take: 64}),
    prisma.campaignAmbientVoice.findMany({where: {endsAt: {lte: now}}, select: {campaignId: true, slot: true, revision: true},
      orderBy: {endsAt: 'asc'}, take: 64}),
  ]);
  for (const {id} of music) {
    const track = await finishMusic(id, now);
    if (track) io.to(id).emit('atmosphere.audio.updated', track);
  }
  const changed = new Set<string>();
  for (const layer of layers) {
    const result = await prisma.campaignAmbientVoice.updateMany({where: {...layer, endsAt: {lte: now}},
      data: {endsAt: null, startedAt: null, positionMs: 0, revision: randomUUID(), grant: randomUUID()}});
    if (result.count) changed.add(layer.campaignId);
  }
  for (const campaignId of changed) io.to(campaignId).emit('atmosphere.layers.changed', {campaignId});
}

export function startAudioSweep(io: Server) {
  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    inBackground('finish elapsed audio', async () => {
      try { await finishElapsedAudio(io); } finally { busy = false; }
    });
  };
  tick();
  const timer = setInterval(tick, 1000);
  timer.unref();
  return () => clearInterval(timer);
}
