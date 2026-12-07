import { randomUUID } from 'node:crypto';
import { playbackDeadline } from '../utils/audioDuration';
import { stat } from 'node:fs/promises';
import logger from '../utils/logger';
import type { Response } from 'express';
import { z } from 'zod';
import type { Asset, Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { readMaster } from '../services/ambientMaster';
import { storedFilePath } from '../utils/storedPath';
import { streamAudioFile } from '../utils/streamAudioFile';
import { broadcastToCampaign } from '../websocket/utils';

const edit = z.discriminatedUnion('action', [
  z.object({ action: z.literal('play'), assetId: z.string().uuid(), revision: z.string().uuid().nullable() }).strict(),
  z.object({ action: z.enum(['pause', 'resume', 'stop', 'remove']), revision: z.string().uuid() }).strict(),
  z.object({ action: z.literal('settings'), revision: z.string().uuid(), volume: z.number().min(0).max(1).optional(),
    loop: z.boolean().optional(), fadeMs: z.number().int().min(0).max(5000).optional() }).strict(),
]);

import { availableAudio, maySelect } from '../services/campaignAudioAccess';

export async function getAmbientMix(req: AuthenticatedRequest, res: Response) {
  const { campaignId } = req.params;
  const gm = req.campaignMembership!.role === 'GM';
  const rows = await prisma.campaignAmbientVoice.findMany({ where: { campaignId }, orderBy: { slot: 'asc' },
    include: { asset: { select: { type: true, scope: true, campaignId: true, uploadedById: true, uploadedBy: {
      select: { campaignMemberships: { where: { campaignId, role: 'GM' }, select: { id: true } } },
    } } } } });
  const voices = rows.flatMap(row => {
    const available = row.asset.type === 'AUDIO' && (row.asset.scope === 'GLOBAL' || (row.asset.scope === 'CAMPAIGN'
      ? row.asset.campaignId === campaignId : !!row.asset.uploadedBy?.campaignMemberships.length));
    const playing = available && !!row.startedAt && (!row.endsAt || row.endsAt.getTime() > Date.now());
    if (!gm && !playing) return [];
    return [{ slot: row.slot, revision: row.revision, volume: row.volume, loop: row.loop, fadeMs: row.fadeMs,
      startedAt: playing ? row.startedAt!.getTime() : null, positionMs: row.positionMs,
      ...(gm ? { assetId: available && maySelect(row.asset, campaignId, req.session.userId!) ? row.assetId : null } : {}),
      mediaUrl: playing ? `/api/campaigns/${campaignId}/ambience/${row.slot}/media/${row.grant}` : null }];
  });
  const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId }, select: { vibeSettings: true } });
  const master = readMaster(campaign.vibeSettings);
  return res.set('Cache-Control','private, no-store').json({ voices, master: master.volume, masterRevision: master.revision, serverTime: Date.now() });
}

export async function serveAmbientTrack(req: AuthenticatedRequest, res: Response) {
  const { campaignId, slot, grant } = req.params;
  if (!/^[1-4]$/.test(slot)) return res.sendStatus(404);
  const row = await prisma.campaignAmbientVoice.findFirst({ where: { campaignId, slot: Number(slot), grant,
    OR: [{ endsAt:null }, { endsAt:{ gt:new Date() } }], startedAt: { not: null }, campaign: { memberships: { some: { userId: req.session.userId! } } },
    asset: availableAudio(campaignId) }, select: { asset: { select: { id: true, filePath: true } } } });
  res.set('Cache-Control', 'private, no-store');
  return row ? streamAudioFile(req, res, row.asset) : res.sendStatus(404);
}



function notify(campaignId: string) {
  try { broadcastToCampaign(campaignId, 'atmosphere.layers.changed', { campaignId }); }
  catch (error) { logger.warn('Audio saved; listeners will catch up on reconnect', { campaignId, error }); }
}

export async function setMusicMaster(req: AuthenticatedRequest, res: Response) {
  const parsed = z.object({ volume: z.number().min(0).max(1), revision: z.string().uuid().nullable() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid master level.' });
  const { campaignId } = req.params;
  const status = await prisma.$transaction(async tx => {
    const [row] = await tx.$queryRaw<{vibeSettings: Prisma.JsonValue}[]>`SELECT "vibeSettings" FROM "Campaign" WHERE id=${campaignId} FOR UPDATE`;
    const seats = await tx.$queryRaw<{role: string}[]>`SELECT role FROM "CampaignMembership" WHERE "campaignId"=${campaignId} AND "userId"=${req.session.userId!} FOR SHARE`;
    if (seats[0]?.role !== 'GM') return 403;
    if (!row || readMaster(row.vibeSettings).revision !== parsed.data.revision) return 409;
    const value = JSON.stringify({ volume: parsed.data.volume, revision: randomUUID() });
    await tx.$executeRaw`UPDATE "Campaign" SET "vibeSettings" = jsonb_set(
      CASE WHEN jsonb_typeof("vibeSettings")='object' THEN "vibeSettings" ELSE '{}'::jsonb END,
      '{atmosphereMaster}', ${value}::jsonb), "updatedAt"=NOW() WHERE id=${campaignId}`;
    return 204;
  });
  if (status === 204) notify(campaignId);
  return res.sendStatus(status);
}

export async function changeAmbientLayer(req: AuthenticatedRequest, res: Response) {
  const { campaignId, slot } = req.params;
  const parsed = edit.safeParse(req.body);
  if (!/^[1-4]$/.test(slot) || !parsed.success) return res.status(400).json({ message: 'Invalid ambient track change.' });
  const command = parsed.data, userId = req.session.userId!, key = { campaignId, slot: Number(slot) };
  const result = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Campaign" WHERE id=${campaignId} FOR UPDATE`;
    const seats = await tx.$queryRaw<{role: string}[]>`SELECT role FROM "CampaignMembership"
      WHERE "campaignId"=${campaignId} AND "userId"=${userId} FOR SHARE`;
    if (seats[0]?.role !== 'GM') return 403;
    const where = { campaignId_slot: key };
    const prior = await tx.campaignAmbientVoice.findUnique({ where });
    if ((prior?.revision ?? null) !== command.revision) return 409;
    const revision = randomUUID(), now = new Date();
    if (command.action === 'play' || command.action === 'resume') {
      const id = command.action === 'play' ? command.assetId : prior?.assetId;
      if (!id) return 409;
      const assets = await tx.$queryRaw<Asset[]>`SELECT * FROM "Asset" WHERE id=${id} FOR SHARE`;
      const asset = assets[0];
      if (!asset || !maySelect(asset, campaignId, userId) || !(await stat(storedFilePath(asset.filePath)).catch(() => null))?.isFile()) return 404;
      const playback = { assetId: id, grant: randomUUID(), revision, startedAt: now,
        positionMs: command.action === 'resume' ? prior!.positionMs : 0 };
      if (command.action === 'resume' && prior?.startedAt) return 409;
      const endsAt = await playbackDeadline(asset.filePath, prior?.loop ?? true, now, playback.positionMs);
      await tx.campaignAmbientVoice.upsert({ where, create: { ...key, ...playback, endsAt, volume: 0.5, loop: true, fadeMs: 500 }, update: { ...playback, endsAt } });
    } else if (!prior) return 409;
    else if (command.action === 'remove') await tx.campaignAmbientVoice.delete({ where });
    else if (command.action === 'settings') {
      let endsAt = prior.endsAt;
      if (command.loop !== undefined && command.loop !== prior.loop) {
        const asset = await tx.asset.findUniqueOrThrow({ where: { id:prior.assetId }, select:{filePath:true} });
        endsAt = await playbackDeadline(asset.filePath, command.loop, prior.startedAt, prior.positionMs);
      }
      await tx.campaignAmbientVoice.update({ where, data: { revision, endsAt, volume: command.volume, loop: command.loop, fadeMs: command.fadeMs } });
    } else {
      const elapsed = prior.startedAt ? Math.max(0, now.getTime() - prior.startedAt.getTime()) : 0;
      await tx.campaignAmbientVoice.update({ where, data: { revision, grant: randomUUID(), startedAt: null, endsAt:null,
        positionMs: command.action === 'stop' ? 0 : prior.positionMs + elapsed } });
    }
    return 204;
  });
  if (result !== 204) return res.status(result).json({ message: result === 409 ? 'This layer changed. Check its current settings.' :
    result === 404 ? 'This audio is unavailable.' : 'Only the current GM can change the mix.' });
  notify(campaignId);
  return res.sendStatus(204);
}
