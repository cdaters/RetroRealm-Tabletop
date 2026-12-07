import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import type { Response } from 'express';
import { Prisma, type Asset } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/database';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { availableAudio, maySelect } from '../services/campaignAudioAccess';
import { cueCommand, maxSoundCues } from '../validators/soundboard';
import { streamAudioFile } from '../utils/streamAudioFile';
import { storedFilePath } from '../utils/storedPath';
import { recordingDuration } from '../utils/audioDuration';
import logger from '../utils/logger';
import { broadcastToCampaign } from '../websocket/utils';

const stopped = { grant: null, startedAt: null, endsAt: null };

export async function soundboard(req: AuthenticatedRequest, res: Response) {
  const { campaignId } = req.params, userId = req.session.userId!;
  const result = await prisma.$transaction(async tx => {
    const seat = await tx.campaignMembership.findUnique({ where: { userId_campaignId: { campaignId, userId } }, select: { role: true } });
    if (!seat) return null;
    const gm = seat.role === 'GM', now = new Date();
    const rows = await tx.campaignSoundCue.findMany({
      where: { campaignId, ...(!gm && { endsAt: { gt: now }, asset: availableAudio(campaignId) }) },
      include: { asset: { select: { type: true, scope: true, uploadedById: true, campaignId: true } } },
      orderBy: [{ favorite: 'desc' }, { category: 'asc' }, { name: 'asc' }], take: maxSoundCues,
    });
    const playing = rows.find(cue => cue.endsAt && cue.endsAt > now && (!gm || maySelect(cue.asset, campaignId, userId)));
    const voice = playing?.startedAt && playing.grant ? { mediaUrl: '/api/campaigns/'+campaignId+'/soundboard/media/'+playing.grant,
      startedAt: playing.startedAt.getTime(), endsAt: playing.endsAt!.getTime(), positionMs: 0, volume: playing.volume, loop: false, fadeMs: 0 } : null;
    const cues = gm ? rows.map(({ asset, assetId, category, cueKey, name, tags, volume, windowSeconds, revision, favorite }) =>
      ({ assetId: maySelect(asset, campaignId, userId) ? assetId : null, category, cueKey, name, tags, volume,
        windowSeconds, revision, favorite, playing: cueKey === playing?.cueKey })) : undefined;
    return { cues, voice, serverTime: Date.now() };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  return result ? res.set('Cache-Control','private, no-store').json(result) : res.sendStatus(403);
}

export async function soundboardMedia(req: AuthenticatedRequest, res: Response) {
  const { campaignId, grant } = req.params;
  res.set('Cache-Control','private, no-store');
  if (!z.uuid().safeParse(grant).success) return res.sendStatus(404);
  const row = await prisma.campaignSoundCue.findFirst({ where: { campaignId, grant, endsAt: { gt: new Date() },
    campaign: { memberships: { some: { userId: req.session.userId! } } }, asset: availableAudio(campaignId) },
    select: { asset: { select: { id: true, filePath: true } } } });
  return row ? streamAudioFile(req, res, row.asset) : res.sendStatus(404);
}

export async function editSoundboard(req: AuthenticatedRequest, res: Response) {
  const parsed = cueCommand.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Check the effect name, sound file, level and playback window.' });
  const command = parsed.data, { campaignId } = req.params, actor = req.session.userId!;
  const result = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Campaign" WHERE id=${campaignId} FOR UPDATE`;
    const [seat] = await tx.$queryRaw<{role:string}[]>`SELECT role FROM "CampaignMembership" WHERE "campaignId"=${campaignId} AND "userId"=${actor} FOR SHARE`;
    if (seat?.role !== 'GM') return 403;
    const cueKey = command.action === 'save' ? command.definition.cueKey : command.cueKey;
    const where = { campaignId_cueKey: { campaignId, cueKey } };
    const old = await tx.campaignSoundCue.findUnique({ where });
    if ((old?.revision ?? null) !== command.revision) return 409;
    if (command.action === 'remove') { await tx.campaignSoundCue.delete({ where }); return 204; }
    const revision = randomUUID();
    if (command.action === 'stop') { await tx.campaignSoundCue.update({ where, data: { ...stopped, revision } }); return 204; }
    const assetId = command.action === 'save' ? command.definition.assetId : old!.assetId;
    const [asset] = await tx.$queryRaw<Asset[]>`SELECT * FROM "Asset" WHERE id=${assetId} FOR SHARE`;
    if (!asset || !maySelect(asset, campaignId, actor)) return 404;
    const path = storedFilePath(asset.filePath);
    if (!(await stat(path).catch(() => null))?.isFile()) return 404;
    if (command.action === 'save') {
      if (!old && await tx.campaignSoundCue.count({ where: { campaignId } }) >= maxSoundCues) return 422;
      // Preparing a cue never starts it. Editing an active cue leaves current playback alone until stopped.
      if (old?.endsAt && old.endsAt.getTime() > Date.now()) return 409;
      const data = { ...command.definition, ...stopped, revision };
      await tx.campaignSoundCue.upsert({ where, create: { ...data, campaignId }, update: data });
    } else {
      const limit = old!.windowSeconds * 1000;
      const duration = Math.min(limit, await recordingDuration(asset.filePath) ?? limit);
      await tx.campaignSoundCue.updateMany({ where: { campaignId, startedAt: { not: null } }, data: { ...stopped, revision: randomUUID() } });
      const startedAt = new Date();
      await tx.campaignSoundCue.update({ where, data: { startedAt, endsAt: new Date(startedAt.getTime()+duration), revision, grant: randomUUID() } });
    }
    return 204;
  });
  if (result === 204) {
    try { broadcastToCampaign(campaignId, 'atmosphere.soundboard.changed', {}); }
    catch { logger.warn('Soundboard saved while realtime delivery was unavailable', { campaignId }); }
    return res.sendStatus(204);
  }
  const message = {403:'Only the current GM can prepare effects.',404:'That recording is unavailable.',
    409:'The cue changed or is still playing. Refresh the board or stop it before editing.',422:'The soundboard holds up to 32 effects.'};
  return res.status(result).json({ message: message[result] });
}
