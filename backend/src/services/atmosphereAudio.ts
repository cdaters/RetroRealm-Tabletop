// ============================================
// The campaign's ambient track, set from one place
// ============================================
//
// Setting a track is what opens it to the campaign: the read rule lets a
// member fetch whatever their campaign is playing, because the sound is not
// relayed through the server, each player's browser fetches the file itself.
// So every setter has to ask the same question the serving route asks, of the
// acting GM. Both the Atmosphere panel's handler and the vibe switch go
// through here, so that question is asked once, the persisted state has one
// shape, and the broadcast is the same event however the track was chosen.

import { Server } from 'socket.io';
import { prisma } from '../config/database';
import logger from '../utils/logger';
import { readJsonObject } from '../utils/prisma-json';
import { playbackDeadline } from '../utils/audioDuration';
import { randomUUID } from 'node:crypto';
import type { Asset, Prisma } from '@prisma/client';
import { setVibeSettingsLiveKey } from './vibeSettingsColumn';

export interface SetAmbientAudioResult {
  ok: boolean;
  /** On refusal: what to tell the GM. */
  message?: string;
}

/**
 * Set or stop the campaign's ambient track, persist it, and tell the room.
 *
 * `assetId: null` stops the audio. A track the acting GM cannot read answers
 * the same as one that does not exist, so the reply cannot be used to
 * discover which ids are real. The admin exemption stays off: an admin may
 * read any file, but setting one here is not reading it, it opens the file
 * to everyone at the table.
 */
export async function setCampaignAmbientAudio(
  io: Server,
  campaignId: string,
  actingUserId: string,
  assetId: string | null,
  opts: { volume?: number; loop?: boolean; transport?: 'pause' | 'resume'; revision?: string } = {},
): Promise<SetAmbientAudioResult> {
  if (assetId !== null && typeof assetId !== 'string') return { ok: false, message: 'Invalid music track.' };
  const result = await prisma.$transaction(async tx => {
    const [campaign] = await tx.$queryRaw<{ vibeSettings: Prisma.JsonValue }[]>`SELECT "vibeSettings"
      FROM "Campaign" WHERE id=${campaignId} FOR UPDATE`;
    const [seat] = await tx.$queryRaw<{ role: string }[]>`SELECT role FROM "CampaignMembership"
      WHERE "campaignId"=${campaignId} AND "userId"=${actingUserId} FOR SHARE`;
    if (!campaign || seat?.role !== 'GM') return { message: 'Only the current GM can change the music.' };
    const settings = readJsonObject(campaign.vibeSettings);
    const prior = readJsonObject(settings?.atmosphereAudio as Prisma.JsonValue | undefined);
    if (opts.revision !== undefined && opts.revision !== prior?.revision) return { message: 'The music has changed.' };
    if (opts.transport && (!assetId || assetId !== prior?.assetId)) return { message: 'That track is no longer selected.' };
    let filePath: string | undefined;
    if (assetId) {
      const [asset] = await tx.$queryRaw<Asset[]>`SELECT * FROM "Asset" WHERE id=${assetId} FOR SHARE`;
      if (!asset || asset.type !== 'AUDIO') return { message: 'Audio asset not found' };
      if (asset.scope === 'CAMPAIGN' && asset.campaignId !== campaignId) return { message: 'Asset does not belong to this campaign' };
      filePath = asset.filePath;
      if (asset.scope === 'USER' && asset.uploadedById !== actingUserId) return { message: 'Audio asset not found' };
    }
    const now = Date.now(), same = !!assetId && assetId === prior?.assetId;
    const oldStart = same && typeof prior?.startedAt === 'number' ? prior.startedAt : now;
    let positionMs = same && typeof prior?.positionMs === 'number' ? prior.positionMs : 0;
    const wasPaused = same && prior?.paused === true;
    const paused = opts.transport === 'pause' || (wasPaused && opts.transport !== 'resume');
    if (paused && !wasPaused) positionMs += Math.max(0, now - oldStart);
    const startedAt = paused ? null : wasPaused ? now : oldStart;
    const volume = Number.isFinite(opts.volume) ? Math.min(1, Math.max(0, opts.volume!)) : 0.5;
    const track = { assetId, volume, loop: opts.loop !== false, paused, startedAt, positionMs, revision: randomUUID() };
    const deadline = filePath ? await playbackDeadline(filePath, track.loop, startedAt === null ? null : new Date(startedAt), positionMs) : null;
    await tx.$executeRaw`UPDATE "Campaign" SET "musicEndsAt"=${deadline},"vibeSettings" = jsonb_set(
      CASE WHEN jsonb_typeof("vibeSettings")='object' THEN "vibeSettings" ELSE '{}'::jsonb END,
      '{atmosphereAudio}', ${JSON.stringify(assetId ? track : null)}::jsonb), "updatedAt"=NOW() WHERE id=${campaignId}`;
    return { track };
  });
  if (!result.track) return { ok: false, message: result.message };
  io.to(campaignId).emit('atmosphere.audio.updated', { ...result.track, audioUrl: assetId ? '/api/assets/audio/' + assetId : null,
    setBy: actingUserId, timestamp: new Date().toISOString() });

  logger.info('atmosphere audio set', { assetId: assetId ?? 'none', userId: actingUserId, campaignId });
  return { ok: true };
}

/**
 * The volume the table last used for ambience, for a setter that has no
 * volume of its own (the vibe switch). Falls back to the player default.
 */
export async function lastAmbientVolume(campaignId: string): Promise<number> {
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    select: { vibeSettings: true },
  });
  const settings = readJsonObject(campaign?.vibeSettings) ?? {};
  const audio = settings.atmosphereAudio;
  if (audio && typeof audio === 'object' && !Array.isArray(audio)) {
    const volume = (audio as Record<string, unknown>).volume;
    if (typeof volume === 'number') return Math.min(1, Math.max(0, volume));
  }
  return 0.5;
}

/** Store the campaign's weather effect (null for none), leaving the rest of its vibe settings alone. */
export async function setCampaignAtmosphereEffect(campaignId: string, effect: string | null): Promise<void> {
  await setVibeSettingsLiveKey(campaignId, 'atmosphereEffect', effect);
}
